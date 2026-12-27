import { temporarySession, watchOperator } from "../lib/cashSession";
import {clearTemporaryDevices} from "../lib/deviceSettings";
// ─────────────────────────────────────────────────────────────────────────────
// src/contexts/AuthContext.jsx — versión Supabase
//
// Mismo contrato público que la versión Firebase original (mismos nombres
// de campos y funciones en el value del Provider), así que InventorySystem.jsx,
// App.jsx, etc. no necesitan cambios.
//
// SEGURIDAD: ya NO existe "unirse a una empresa" desde el cliente. Los
// empleados solo se crean vía /api/create-employee (ver supabase/migrations/
// 0026_close_open_join_company.sql).
//
// CAMBIO DE ARQUITECTURA IMPORTANTE — alta de empleados:
// En Firebase, registerEmployee() podía crear la cuenta de Auth del empleado
// directamente desde el navegador del Dueño (usando una "app secundaria" de
// Firebase). Supabase Auth NO tiene equivalente: crear la cuenta de OTRO
// usuario (supabase.auth.admin.createUser) requiere la service_role key, que
// nunca puede vivir en el navegador. Por eso registerEmployee() ahora llama
// a un endpoint propio (api/create-employee.js) que corre en el servidor,
// verifica que quien llama es el Dueño, y ahí sí usa el Admin SDK de
// Supabase. Es, de hecho, más seguro que el truco anterior.
// ─────────────────────────────────────────────────────────────────────────────
import { createContext, useContext, useEffect, useState, useCallback } from "react";
import { supabase } from "../lib/supabaseClient";
import {
  createCompany,
  getUserProfile,
  getCompanyProfile,
  setMyPhone,
} from "../services/firestoreService";
import { getCountryConfig, LEGACY_DEFAULT_CONFIG } from "../config/countryConfig";
import { parseJsonResponse } from "../utils/errors";
import { logError } from "../utils/logger";
import { validatePassword, PASSWORD_HINT } from "../utils/passwordPolicy";
import { setTelemetryToken } from "../utils/telemetry";

// Marca "estoy en un flujo de recuperación de contraseña". Vive en sessionStorage para sobrevivir a un
// refresco de la página mientras el usuario aún no eligió su nueva contraseña (solo es una bandera de
// interfaz, no un secreto). try/catch: sessionStorage puede no estar disponible (modo privado, etc.).
const RECOVERY_KEY = "invenxio.recovery";
const readRecoveryFlag  = () => { if (temporarySession) return false; try { return sessionStorage.getItem(RECOVERY_KEY) === "1"; } catch { return false; } };
const writeRecoveryFlag = (on) => { if (temporarySession) return; try { on ? sessionStorage.setItem(RECOVERY_KEY, "1") : sessionStorage.removeItem(RECOVERY_KEY); } catch { /* sin storage */ } };

const AuthContext = createContext(null);
let closing = false;
async function endOperator() {
  if (closing) return;
  closing = true;
  document.documentElement.style.visibility = "hidden";
  clearTemporaryDevices();
  setTelemetryToken(null);
  let timeout;
  try {
    await Promise.race([
      supabase.auth.signOut({scope:"local"}),
      new Promise(resolve => { timeout = setTimeout(resolve, 1800); }),
    ]);
  } catch { /* El cambio de documento descarta la sesión en memoria incluso sin red. */ }
  finally {
    clearTimeout(timeout);
    window.location.replace("/?caja=1");
  }
}

export function AuthProvider({ children }) {
  const [currentUser, setCurrentUser] = useState(null); // { uid, email, displayName, providerData... } normalizado desde session.user
  const [userProfile, setUserProfile] = useState(null);
  const [companyId, setCompanyId] = useState(null);
  const [companyName, setCompanyName] = useState("");
  const [companyCurrency, setCompanyCurrency] = useState(LEGACY_DEFAULT_CONFIG);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState("");
  const [recoveryMode, setRecoveryMode] = useState(readRecoveryFlag);

  function normalizeUser(sessionUser) {
    if (!sessionUser) return null;
    const meta = sessionUser.user_metadata || {};
    return {
      uid: sessionUser.id,
      email: sessionUser.email,
      displayName: meta.name || meta.full_name || "",
      // Datos "pendientes" guardados en user_metadata al momento de
      // signUp() — sobreviven aunque el correo se confirme en otro
      // dispositivo/navegador (a diferencia de localStorage), porque viven
      // en el propio usuario de Supabase Auth, no en el navegador.
      pendingCompanyName: meta.pendingCompanyName || null,
      pendingCountry: meta.pendingCountry || null,
      // El Dueño asignó una contraseña temporal (create-employee): hay que cambiarla al entrar.
      mustChangePassword: meta.must_change_password === true,
      providerData: (sessionUser.identities || []).map((i) => ({ providerId: i.provider === "google" ? "google.com" : i.provider })),
      getIdToken: async () => (await supabase.auth.getSession()).data.session?.access_token,
    };
  }

  function isGoogleUser(user) {
    return !!user.providerData?.some((p) => p.providerId === "google.com");
  }

  /** Crea la empresa tolerando una segunda llamada concurrente (dos pestañas,
   *  reintentos, StrictMode) — si ya existe (unique_violation), no falla. */
  async function safeCreateCompany(params) {
    try {
      await createCompany(params);
    } catch (err) {
      const msg = String(err?.message || "");
      if (!/duplicate key|already exists|23505/i.test(msg)) throw err;
    }
  }

  /** Limpia los campos "pending*" de user_metadata — best-effort, si falla
   *  no es grave (en el peor caso se reintenta la próxima vez, y
   *  safeCreateCompany ya tolera ese reintento). */
  async function clearPendingMetadata(fields) {
    const data = {};
    fields.forEach((f) => { data[f] = null; });
    await supabase.auth.updateUser({ data }).catch(() => {});
  }

  const loadProfile = useCallback(async function loadProfile(user, isCurrent, attempt = 0) {
    try {
      let profile = await getUserProfile(user.uid);
      if (!isCurrent()) return;

      if (!profile) {
        if (isGoogleUser(user) && attempt === 0) {
          // Primera vez con Google: creamos la empresa automáticamente.
          await safeCreateCompany({
            companyName: user.displayName ? `Empresa de ${user.displayName.split(" ")[0]}` : "Mi Empresa",
            ownerUid: user.uid,
            ownerName: user.displayName || "Propietario",
            ownerEmail: user.email,
          });
          if (!isCurrent()) return;
          profile = await getUserProfile(user.uid);
        } else if (user.pendingCompanyName && attempt === 0) {
          // register() con confirmación de correo ACTIVADA: en el momento del
          // signUp() no había sesión todavía, así que la empresa no se pudo
          // crear ahí. Ahora que el usuario confirmó su correo y ya tiene
          // sesión real, terminamos de crearla con los datos que quedaron
          // guardados en user_metadata desde register().
          await safeCreateCompany({
            companyName: user.pendingCompanyName,
            ownerUid: user.uid,
            ownerName: user.displayName || "Propietario",
            ownerEmail: user.email,
            country: user.pendingCountry || "PE",
          });
          if (!isCurrent()) return;
          await clearPendingMetadata(["pendingCompanyName", "pendingCountry"]);
          if (!isCurrent()) return;
          profile = await getUserProfile(user.uid);
        } else if (attempt < 4) {
          // Posible condición de carrera con register() todavía escribiendo
          // el perfil (create_company() es una sola RPC atómica, pero puede
          // no haber terminado de resolver cuando llega este listener).
          // ARCH-04: Exponential backoff en vez de delay fijo — reduce la
          // probabilidad de race conditions sin esperar de más en el caso
          // feliz (intento 1: 500ms, intento 2: 1s, intento 3: 2s).
          const delay = Math.min(500 * Math.pow(2, attempt), 4000);
          await new Promise((r) => setTimeout(r, delay));
          if (isCurrent()) return loadProfile(user, isCurrent, attempt + 1);
          return;
        } else {
          setAuthError("Esta cuenta no tiene una empresa asociada. Si eras empleado, pide al Dueño que te registre de nuevo.");
          await supabase.auth.signOut();
          return;
        }
      }

      if (!isCurrent()) return;
      if (!profile || profile.id !== user.uid) throw new Error("Perfil de cuenta no disponible");
      if (profile.active === false) {
        setAuthError("Tu cuenta fue desactivada. Contacta al dueño de la empresa.");
        await supabase.auth.signOut();
        return;
      }

      if (profile) {
        const company = await getCompanyProfile(profile.companyId);
        if (!isCurrent()) return;
        setUserProfile(profile);
        setCompanyId(profile.companyId);
        setCompanyName(company?.name || "Mi Empresa");
        setCompanyCurrency(
          company?.paymentGateway
            ? {
                country: company.country,
                paymentGateway: company.paymentGateway,
                currencyCode: company.currencyCode,
                currencySymbol: company.currencySymbol,
              }
            : LEGACY_DEFAULT_CONFIG
        );
      }
    } catch (err) {
      if (!isCurrent()) return;
      logError("Error cargando perfil:", err);
      // Postgrest/RLS deniega con un mensaje distinto al de Firestore, pero
      // el mismo espíritu aplica: si esto pasa con reglas bien configuradas,
      // es casi seguro un desajuste entre las políticas RLS publicadas y lo
      // que la app necesita leer (tabla users/companies).
      setAuthError("Error al leer tu perfil: revisa que las políticas RLS publicadas coincidan con el esquema de la app.");
      await supabase.auth.signOut().catch(() => {});
    }
  }, []);

  useEffect(() => {
    let generation = 0, activeUid = null, mounted = true, timer;
    function applySession(event, session) {
      if (!mounted || (event === "INITIAL_SESSION" && generation)) return;
      const request = ++generation;
      const current = () => mounted && generation === request;
      clearTimeout(timer);
      setTelemetryToken(session?.access_token);
      if (event === "PASSWORD_RECOVERY") { setRecoveryMode(true); writeRecoveryFlag(true); }
      const user = normalizeUser(session?.user);
      const nextUid = user?.uid ?? null;
      const changed = activeUid !== nextUid;
      if (changed || !user || user.mustChangePassword) {
        if (activeUid || !user) clearTemporaryDevices();
        setUserProfile(null);
        setCompanyId(null);
        setCompanyName("");
        setCompanyCurrency(LEGACY_DEFAULT_CONFIG);
      }
      activeUid = nextUid;
      setCurrentUser(user);
      if (!user || user.mustChangePassword) {
        setLoading(false);
        return;
      }
      if (changed) setLoading(true);
      // Salir del callback de autenticación antes de consultar Supabase.
      timer = setTimeout(async () => {
        if (!current()) return;
        await loadProfile(user, current);
        if (current()) setLoading(false);
      }, 0);
    }
    const { data: { subscription } } = supabase.auth.onAuthStateChange(applySession);
    supabase.auth.getSession().then(({ data }) => {
      if (!generation) applySession("INITIAL_SESSION", data.session);
    }).catch(err => {
      if (!mounted || generation) return;
      logError("Error al iniciar sesión", err);
      setAuthError("No se pudo recuperar la sesión. Vuelve a iniciar sesión.");
      setLoading(false);
    });
    return () => {
      mounted = false;
      clearTimeout(timer);
      subscription.unsubscribe();
    };
  }, [loadProfile]);

  useEffect(() => {
    const uid = currentUser?.uid;
    if (!uid || !companyId || userProfile?.role !== "empleado" || userProfile.id !== uid) return;
    let stopped = false, checking = false, queued = false;
    async function refreshEmployee() {
      if (stopped || document.visibilityState === "hidden") return;
      if (checking) { queued = true; return; }
      checking = true;
      try {
        const next = await getUserProfile(uid);
        if (stopped) return;
        if (!next || next.active !== true || next.companyId !== companyId || next.role !== "empleado") {
          clearTemporaryDevices();
          setUserProfile(null);
          setCompanyId(null);
          setCurrentUser(null);
          setAuthError("Tu acceso cambió. Comunícate con el dueño de la empresa.");
          await supabase.auth.signOut({ scope: "local" });
        } else {
          setUserProfile(old => old?.id === uid && JSON.stringify(old) !== JSON.stringify(next) ? next : old);
        }
      } catch (err) {
        logError("No se pudo actualizar el acceso del equipo", err);
      } finally {
        checking = false;
        if (queued && !stopped) { queued = false; void refreshEmployee(); }
      }
    }
    // El evento solo indica que hay que volver a validar el perfil.
    const channel = supabase.channel("profile:" + uid)
      .on("postgres_changes", {event:"UPDATE", schema:"public", table:"users", filter:"id=eq."+uid}, refreshEmployee)
      .subscribe();
    const timer = setInterval(refreshEmployee, 30000);
    window.addEventListener("focus", refreshEmployee);
    document.addEventListener("visibilitychange", refreshEmployee);
    return () => {
      stopped = true;
      supabase.removeChannel(channel);
      clearInterval(timer);
      window.removeEventListener("focus", refreshEmployee);
      document.removeEventListener("visibilitychange", refreshEmployee);
    };
  }, [currentUser?.uid, companyId, userProfile?.id, userProfile?.role]);

  async function login(email, password) {
    setAuthError("");
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      setAuthError(friendlyError(error));
      throw error;
    }
  }

  async function loginWithGoogle() {
    setAuthError("");
    // A diferencia de signInWithPopup de Firebase, Supabase redirige la
    // pestaña completa a Google y vuelve a `redirectTo` — no hay popup.
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: window.location.origin },
    });
    if (error) {
      setAuthError(friendlyError(error));
      throw error;
    }
    // El resto (crear perfil/empresa la primera vez) ocurre en loadProfile()
    // cuando el listener onAuthStateChange dispare tras volver del redirect.
  }

  async function register(email, password, name, companyNameInput, country = "PE") {
    setAuthError("");
    // Se valida ANTES del try: friendlyError() convertiría este mensaje en el genérico "Ocurrió un error".
    const pw = validatePassword(password, { email, name });
    if (!pw.ok) { setAuthError(pw.message); throw new Error(pw.message); }
    try {
      // pendingCompanyName/pendingCountry quedan en user_metadata (server-side,
      // en Supabase Auth) para que, si la confirmación de correo está
      // ACTIVADA y todavía no hay sesión, loadProfile() pueda terminar de
      // crear la empresa apenas el usuario confirme el correo e inicie
      // sesión — sin importar en qué dispositivo/navegador confirme.
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: { data: { name, pendingCompanyName: companyNameInput, pendingCountry: country } },
      });
      if (error) throw error;
      if (data.session) {
        // Confirmación de correo DESACTIVADA: ya hay sesión, creamos la
        // empresa de inmediato y limpiamos el "pendiente" que acabamos de
        // guardar (ya no hace falta, se usó al toque).
        await createCompany({ companyName: companyNameInput, ownerUid: data.user.id, ownerName: name, ownerEmail: email, country });
        await clearPendingMetadata(["pendingCompanyName", "pendingCountry"]);
        setUserProfile({ id: data.user.id, name, email, companyId: data.user.id, role: "owner", active: true });
        setCompanyId(data.user.id);
        setCompanyName(companyNameInput);
        setCompanyCurrency(getCountryConfig(country));
      } else {
        setAuthError("Te enviamos un correo de confirmación. Confírmalo y vuelve a iniciar sesión — terminaremos de crear tu empresa automáticamente.");
      }
    } catch (err) {
      setAuthError(friendlyError(err));
      throw err;
    }
  }

  /**
   * El Dueño registra a un nuevo empleado. Llama a un endpoint del servidor
   * (service_role) porque el cliente no puede crear la cuenta de otro
   * usuario — ver nota de arquitectura al inicio del archivo.
   */
  async function registerEmployee(email, password, name, permissions) {
    setAuthError("");
    if (!companyId) {
      const err = new Error("No hay una empresa activa para registrar empleados.");
      setAuthError(err.message);
      throw err;
    }
    const { data: { session } } = await supabase.auth.getSession();
    const res = await fetch("/api/create-employee", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token}` },
      body: JSON.stringify({ email, password, name, permissions, companyId }),
    });
    const json = await parseJsonResponse(res);
    if (!res.ok || !json.ok) {
      const message = json?.error || "No se pudo registrar al empleado.";
      setAuthError(message);
      throw new Error(message);
    }
    return json.uid;
  }

  /** Guarda el celular del usuario actual y lo refleja en el perfil en pantalla. */
  async function updatePhone(phone) {
    const saved = await setMyPhone(phone);
    setUserProfile((p) => (p ? { ...p, phone: saved } : p));
    return saved;
  }

  useEffect(() => {
    if (!temporarySession || !currentUser?.uid) return;
    // El navegador puede restaurar una página completa desde su caché de navegación.
    const hide = () => { document.documentElement.style.visibility = "hidden"; };
    const restore = event => { if (event.persisted) window.location.replace("/?caja=1"); };
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", restore);
    const stop = watchOperator(endOperator);
    return () => {
      stop();
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", restore);
    };
  }, [currentUser?.uid]);

  async function logout() {
    if (temporarySession) return endOperator();
    setRecoveryMode(false);
    writeRecoveryFlag(false);
    await supabase.auth.signOut();
  }

  /**
   * Cambia la contraseña de la sesión actual (cambio obligatorio de empleados con contraseña temporal
   * y recuperación de cuenta). Valida con la política única y, en la MISMA llamada, apaga la bandera
   * must_change_password: no puede quedar "cambiada" la bandera sin haber cambiado la contraseña.
   */
  async function changePassword(newPassword) {
    setAuthError("");
    const check = validatePassword(newPassword, { email: currentUser?.email, name: userProfile?.name || currentUser?.displayName });
    if (!check.ok) {
      setAuthError(check.message);
      throw new Error(check.message);
    }
    const { error } = await supabase.auth.updateUser({ password: newPassword, data: { must_change_password: false } });
    if (error) {
      const message = friendlyError(error);
      setAuthError(message);
      throw new Error(message);
    }
    setRecoveryMode(false);
    writeRecoveryFlag(false);
    setCurrentUser((u) => (u ? { ...u, mustChangePassword: false } : u));
  }

  async function resetPassword(email) {
    setAuthError("");
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: window.location.origin,
    });
    if (error) {
      setAuthError(friendlyError(error));
      throw error;
    }
  }

  const friendlyError = useCallback((err) => {
    const code = err?.code || err?.message || "";
    const map = {
      "invalid_credentials": "Correo o contraseña incorrectos.",
      "user_already_exists": "Ese correo ya está registrado.",
      "weak_password": `La contraseña es demasiado débil. ${PASSWORD_HINT}`,
      "same_password": "La nueva contraseña debe ser distinta de la actual.",
      "email_not_confirmed": "Confirma tu correo antes de iniciar sesión.",
      "over_request_rate_limit": "Demasiados intentos. Intenta más tarde.",
    };
    if (map[code]) return map[code];
    if (/invalid login credentials/i.test(code)) return "Correo o contraseña incorrectos.";
    if (/already registered/i.test(code)) return "Ese correo ya está registrado.";
    if (/network/i.test(code)) return "Error de red. Verifica tu conexión.";
    return "Ocurrió un error. Inténtalo de nuevo.";
  }, []);

  return (
    <AuthContext.Provider
      value={{
        currentUser, userProfile, companyId, companyName, companyCurrency,
        loading, authError, setAuthError, recoveryMode,
        login, loginWithGoogle, register, registerEmployee, logout, resetPassword, changePassword, updatePhone,
        setCompanyCurrency,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

// useAuth vive junto a AuthProvider intencionalmente (patrón estándar de
// Context + hook); separarlo en otro archivo solo para Fast Refresh
// tocaría los 14 archivos que lo importan sin cambiar ningún comportamiento.
// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth debe usarse dentro de <AuthProvider>");
  return ctx;
}
