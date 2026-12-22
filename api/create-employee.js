import {planAt} from "../src/config/pricing.js";
// ─────────────────────────────────────────────────────────────────────────────
// api/create-employee.js  —  NUEVO endpoint, no existía en la versión Firebase
// POST /api/create-employee
//
// Reemplaza al truco de "app secundaria de Firebase" que registerEmployee()
// usaba en AuthContext.jsx. Supabase Auth no permite crear la cuenta de OTRO
// usuario desde el navegador — solo con la service_role key, que por
// definición solo puede vivir en el servidor. Este endpoint:
//
//   1. Verifica el JWT del que llama (debe ser el Dueño de una empresa).
//   2. Crea la cuenta de Auth del empleado (Admin API, con confirmación de
//      email automática — igual de conveniente que createUserWithEmailAndPassword
//      de Firebase, que tampoco pedía confirmar correo).
//   3. Inserta el perfil con los permisos definitivos y elimina el alta de Auth si falla.
import { ALL_PERMISSION_KEYS, getEffectivePermissions } from "../src/config/permissions.js";
import { supabaseAdmin, verifyBearerToken } from "./_supabaseAdmin.js";
import { rateLimited } from "./_rateLimit.js";
import { log } from "./_log.js";
import { validatePassword, PASSWORD_HINT } from "../src/utils/passwordPolicy.js";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Método no permitido." });
  }

  if (await rateLimited(req, res, { maxHits: 20, windowMs: 60_000, keyPrefix: "create-employee:ip", failOpen: false })) return;

  try {
    const caller = await verifyBearerToken(req);
    const admin = supabaseAdmin();
    // Por usuario: crear cuentas es una operación costosa y abusable; no se evade rotando de IP.
    if (await rateLimited(req, res, { maxHits: 10, windowMs: 60_000, keyPrefix: "create-employee:user", identity: caller.id, failOpen: false })) return;

    const { email, password, name, permissions, companyId } = req.body || {};
    if (!email || !password || !name || !companyId) {
      return res.status(400).json({ ok: false, error: "Faltan datos (email, password, name, companyId)." });
    }
    if (!permissions || typeof permissions !== "object" || Array.isArray(permissions) ||
        Object.entries(permissions).some(([key, value]) => !ALL_PERMISSION_KEYS.includes(key) || typeof value !== "boolean")) {
      return res.status(400).json({ ok: false, error: "Revisa los permisos del empleado." });
    }
    // SEC-04: Validar longitudes y formato para evitar inyección de datos
    // masivos o malformados. bcrypt trunca a 72 bytes, así que contraseñas
    // más largas dan falsa sensación de seguridad.
    if (typeof name !== "string" || name.length > 100) {
      return res.status(400).json({ ok: false, error: "El nombre no puede superar los 100 caracteres." });
    }
    if (typeof email !== "string" || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ ok: false, error: "El correo electrónico no es válido." });
    }
    // Política única (src/utils/passwordPolicy.js): longitud mínima, no comunes, no derivadas del
    // correo/nombre, máx. 72 bytes. Esta es la validación OBLIGATORIA: la del navegador es solo UX.
    const pwCheck = typeof password === "string" ? validatePassword(password, { email, name }) : { ok: false, message: "La contraseña no es válida." };
    if (!pwCheck.ok) {
      return res.status(400).json({ ok: false, error: pwCheck.message });
    }
    if (typeof companyId !== "string" || companyId.length > 100) {
      return res.status(400).json({ ok: false, error: "El companyId no es válido." });
    }

    // El que llama debe ser el Dueño ACTIVO de esa misma empresa.
    const { data: callerProfile, error: profileErr } = await admin
      .from("users")
      .select("role, company_id, active")
      .eq("id", caller.id)
      .maybeSingle();
    if (profileErr) throw profileErr;
    if (!callerProfile || !callerProfile.active || callerProfile.role !== "owner" || callerProfile.company_id !== companyId) {
      return res.status(403).json({ ok: false, error: "Solo el Dueño de la empresa puede registrar empleados." });
    }

    // ── Bloqueo estricto de capa 2 (servidor) ──────────────────────────────
    // Este endpoint corre con la service_role key, que bypasea RLS por
    // completo — ninguna policy de 0002_rls.sql se evalúa acá. Por eso el
    // estado de la suscripción se valida A MANO, igual que el rol del que
    // llama, ANTES de crear cualquier cuenta de Auth o fila en public.users.
    // No importa si quien llama es el Dueño: si la empresa no tiene una
    // suscripción activa (ni trial vigente ni plan pagado vigente), se
    // rechaza con 403 sin excepciones — el frontend puede fallar o mostrar
    // un botón que no debería existir, pero el servidor es la autoridad
    // final de este control.
    const { data: subscription, error: subErr } = await admin
      .from("subscriptions")
      .select("status, trial_ends_at, paid_until, periods")
      .eq("company_id", companyId)
      .maybeSingle();
    if (subErr) throw subErr;

    const now = Date.now();
    const trialActive = subscription?.status === "trial" && subscription.trial_ends_at && new Date(subscription.trial_ends_at).getTime() > now;
    const planActive = subscription?.status === "active" && subscription.paid_until && new Date(subscription.paid_until).getTime() > now;
    if (!trialActive && !planActive) {
      return res.status(403).json({ ok: false, error: "No puedes registrar empleados hasta renovar tu suscripción." });
    }

    const plan=planAt(subscription);
    if(!plan.advanced && Object.entries(permissions).some(([key,on])=>on && !["ver_inventario","registrar_ventas"].includes(key)))
      return res.status(403).json({ok:false,error:"El plan Start permite un vendedor básico. Mejora a Pro para usar permisos avanzados."});
    const seats=await admin.from("users").select("id",{count:"exact",head:true}).eq("company_id",companyId).eq("active",true);
    if(seats.error) throw seats.error;
    if(seats.count>=plan.users) return res.status(409).json({ok:false,error:"Alcanzaste el límite de usuarios. Desactiva una cuenta o mejora tu plan."});
    // 1. Cuenta de Auth del empleado.
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true, // no exigimos verificación de correo, como en Firebase
      // El Dueño eligió/generó esta contraseña: el empleado debe cambiarla en su primer
      // inicio de sesión (la app lo fuerza con ChangePasswordScreen).
      user_metadata: { name, must_change_password: true },
    });
    if (createErr) {
      // Mensajes controlados: no se devuelve el texto interno del proveedor de Auth.
      const code = createErr.code || "";
      log.error("create-employee: createUser falló", { code, err: createErr.message });
      if (code === "email_exists" || code === "user_already_exists" || /already (been )?registered/i.test(createErr.message || "")) {
        return res.status(409).json({ ok: false, error: "Ese correo ya está registrado." });
      }
      if (code === "weak_password") {
        return res.status(400).json({ ok: false, error: `La contraseña es demasiado débil. ${PASSWORD_HINT}` });
      }
      return res.status(400).json({ ok: false, error: "No se pudo crear la cuenta." });
    }
    const uid = created.user.id;

    try {
      // 2. Perfil con permisos definitivos.
      const { error: insertErr } = await admin.from("users").insert({
        id: uid,
        company_id: companyId,
        name,
        email,
        role: "empleado",
        active: true,
        permissions: getEffectivePermissions({ role: "empleado", permissions }),
      });
      if (insertErr) throw insertErr;
    } catch (innerErr) {
      // Rollback: no dejar una cuenta de Auth sin perfil.
      await admin.auth.admin.deleteUser(uid).catch(() => {});
      throw innerErr;
    }

    return res.status(200).json({ ok: true, uid });
  } catch (err) {
    const status = err.status || 500;
    log.error("create-employee error", { err });
    return res.status(status).json({ ok: false, error: err.message || "Error interno al registrar al empleado." });
  }
}
