// ─────────────────────────────────────────────────────────────────────────────
// src/components/PaywallScreen.jsx
// Pantalla de bloqueo TOTAL cuando la prueba gratis terminó o el plan pagado
// venció. Reemplaza el contenido de la app (el header con "Cerrar sesión"
// sigue visible, así nadie queda atrapado sin poder salir).
//
// Solo el Dueño ve el botón de pago — un empleado ve un aviso pidiéndole que
// contacte al Dueño, porque la tarjeta y la decisión de pagar son de él.
//
// Pasarela: Culqi Checkout (tarjeta o Yape, en soles). El componente NUNCA marca
// el pago como confirmado por su cuenta — solo recibe el token de Culqi y el cobro
// real + el "ya pagó" ocurre siempre en el backend (api/culqi-charge.js).
// ─────────────────────────────────────────────────────────────────────────────
import { useState, useEffect, useRef } from "react";
import { Lock, CreditCard, Loader2, AlertCircle, CheckCircle2 } from "lucide-react";
import { logAndGetErrorMessage, parseJsonResponse } from "../utils/errors";

import { PlanDetails,PlanLink } from "./PlanDetails";
import {usePlan} from "./planContext";
import { quotePlan } from "../config/pricing";

const CULQI_SCRIPT_URL = "https://checkout.culqi.com/js/v4";

function loadCulqiScript() {
  return new Promise((resolve, reject) => {
    if (window.Culqi) return resolve();
    const existing = document.querySelector(`script[src="${CULQI_SCRIPT_URL}"]`);
    if (existing) { existing.addEventListener("load", resolve); return; }
    const script = document.createElement("script");
    script.src = CULQI_SCRIPT_URL;
    script.onload = resolve;
    script.onerror = () => reject(new Error("No se pudo cargar Culqi. Revisa tu conexión."));
    document.body.appendChild(script);
  });
}

export default function PaywallScreen({ isOwner, companyId, companyName, getIdToken, reason, embedded = false, initial }) {
  const [tier,choose]=useState(initial?.tier || "pro");
  const [addon,setAddon]=useState(initial?.addon || false);
  const active=usePlan();
  const plan=quotePlan(tier,addon,active.legacy);
  const [status, setStatus] = useState("idle"); // idle | loading-widget | charging | review | error | success
  const [errorMsg, setErrorMsg] = useState("");
  const callbackRef = useRef(null);

  // Culqi Checkout llama a una función global window.culqi() cuando el
  // usuario termina de llenar el formulario de tarjeta — la registramos acá
  // y la limpiamos al desmontar para no dejar basura en `window`.
  useEffect(() => {
    window.culqi = () => {
      if (window.Culqi.token) {
        callbackRef.current?.(window.Culqi.token.id);
      } else if (window.Culqi.order) {
        callbackRef.current?.(null, "El pago no se completó. Intenta de nuevo.");
      } else {
        callbackRef.current?.(null, window.Culqi?.error?.user_message || "El pago fue rechazado. Intenta con otra tarjeta.");
      }
    };
    return () => { delete window.culqi; };
  }, []);

  async function handlePay() {
    setErrorMsg("");
    setStatus("loading-widget");
    try {
      const publicKey = import.meta.env.VITE_CULQI_PUBLIC_KEY;
      if (!publicKey) {
        setStatus("error");
        setErrorMsg("El pago en línea no está disponible en este momento. Contacta con soporte.");
        return;
      }
      await loadCulqiScript();
      window.Culqi.publicKey = publicKey;
      window.Culqi.settings({
        title: companyName || "Vestiflow",
        currency: "PEN",
        amount: plan.cents,
      });
      window.Culqi.options({
        lang: "auto",
        installments: false,
        paymentMethods: { tarjeta: true, yape: true, billetera: false, bancaMovil: false, agente: false, cuotealo: false },
      });

      callbackRef.current = async (token, err) => {
        if (err || !token) {
          setStatus("error");
          setErrorMsg(err || "No se recibió el token de pago.");
          return;
        }
        callbackRef.current = null;
        setStatus("charging");
        try {
          const idToken = await getIdToken();
          const res = await fetch("/api/culqi-charge", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
            body: JSON.stringify({ token, companyId,tier,addon,expectedCents:plan.cents }),
          });
          const data = await parseJsonResponse(res);
          if (res.status === 502 && data.reference) {
            setStatus("review");
            setErrorMsg(`Pago pendiente de verificación. No vuelvas a pagar. Contacta a soporte con la referencia ${data.reference}.`);
            return;
          }
          if (!res.ok || !data.ok) throw new Error(data.error || "El cobro no se pudo confirmar.");
          setStatus("success");
          // No hace falta recargar nada: el listener de suscripción en
          // InventorySystem.jsx detecta el cambio en Supabase (escrito por
          // el backend) y esta pantalla desaparece sola en cuanto llegue.
        } catch (e) {
          setStatus("error");
          setErrorMsg(logAndGetErrorMessage(e, "Error al procesar el cobro:", "No se pudo confirmar el pago. Si tu tarjeta fue cargada, contáctanos."));
        }
      };

      setStatus("idle");
      window.Culqi.open();
    } catch (e) {
      setStatus("error");
      setErrorMsg(logAndGetErrorMessage(e, "Error al abrir ventana de pago:", "No se pudo abrir la ventana de pago."));
    }
  }

  // ── Versión "embebida" (compacta) ────────────────────────────────────────
  // Se usa dentro de RolePanel → Mis Datos → Suscripción, para pagar/renovar
  // SIN estar bloqueado todavía (ej. pagar por adelantado, o revisar el
  // estado). Reutiliza exactamente la misma lógica de arriba (handlePay y los mismos estados) — solo cambia el envoltorio
  // visual: sin el candado grande ni el mensaje de "tu prueba terminó", que
  // no tendrían sentido si la cuenta todavía tiene acceso.
  const selector=!["success","charging"].includes(status)&&<fieldset disabled={status==="review"||status==="loading-widget"} className="min-w-0 w-full max-w-5xl mb-4 space-y-3 text-sm">
    <legend className="font-semibold mb-3 text-white">Elige tu próximo periodo de 30 días</legend>
    <PlanDetails selected={tier} onSelect={value=>{choose(value);setAddon(false);}}/>
    {tier!=="max"&&<label className="flex items-center gap-2 text-amber-200"><input type="checkbox" checked={addon} onChange={e=>setAddon(e.target.checked)}/>Agregar facturación electrónica SUNAT por S/ {plan.extra.toFixed(2)} al mes</label>}
    <p className="text-slate-300">Plan {plan.name}{plan.sunat?" con SUNAT":""} · S/ {plan.amount.toFixed(2)} por 30 días. El cambio se activa al terminar los días vigentes, sin prorrateo.</p>
    {plan.legacy && <p className="text-sm text-emerald-300">Conservas tu tarifa anterior al renovar o cambiar de plan.</p>}
    {tier!=="max"&&<p className="text-xs text-slate-400">Se conservan tus datos. Si hay más usuarios que cupos, conservan acceso el dueño y los empleados activos más antiguos. {tier==="start"&&"Antes del cambio, resuelve las reservas y los turnos pendientes. Almacén, proveedores, promociones y reservas quedarán bloqueados. "}Si superas las {plan.variants} variantes, podrás vender y registrar devoluciones. Para reponer stock, reduce el catálogo a {plan.variants} variantes o mejora tu plan. Las prendas agotadas también cuentan. {!plan.sunat && "Sin el adicional SUNAT no podrás emitir comprobantes electrónicos."}</p>}
  </fieldset>;
  if (embedded) {
    if (!isOwner) {
      return <p className="text-[11px] text-slate-500">Solo el Dueño puede pagar la suscripción.</p>;
    }
    return (
      <div className="w-full">{selector}
        {status === "success" || status === "charging" ? (
          <div className="flex items-center gap-2 text-emerald-400 text-xs font-semibold py-1.5">
            {status === "charging" ? <Loader2 size={14} className="animate-spin flex-shrink-0" /> : <CheckCircle2 size={14} className="flex-shrink-0" />}
            <span>{status === "charging" ? "Confirmando pago…" : "¡Pago confirmado! Actualizando acceso…"}</span>
          </div>
        ) : (
          <button
            onClick={handlePay}
            disabled={status === "loading-widget" || status === "review"}
            className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-60 disabled:cursor-wait text-slate-900 font-bold text-xs rounded-lg transition-colors"
          >
            {status === "loading-widget"
              ? <Loader2 size={14} className="animate-spin flex-shrink-0" />
              : <CreditCard size={14} className="flex-shrink-0" />}
            <span className="truncate">
              Pagar S/ {plan.amount.toFixed(2)} / mes
            </span>
          </button>
        )}
        {errorMsg && (
          <div className="flex items-start gap-1.5 text-xs text-red-400 mt-2">
            <AlertCircle size={13} className="flex-shrink-0 mt-0.5" />
            <span className="min-w-0 break-words">{errorMsg}</span>
          </div>
        )}
        <p className="text-[10px] text-slate-600 mt-2 text-center">
          Pago seguro procesado por Culqi · tarjeta o Yape
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center justify-center py-16 sm:py-24 px-4 text-center">
      <div className="w-14 h-14 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center mb-4">
        <Lock size={24} className="text-amber-400" />
      </div>
      <h2 className="text-lg sm:text-xl font-bold text-white mb-1.5">
        {reason === "trial" ? "Tu prueba gratis terminó" : "Tu suscripción venció"}
      </h2>
      <p className="text-sm text-slate-400 max-w-sm mb-6">
        {isOwner
          ? "Para seguir usando Vestiflow, activa tu plan mensual. Tus datos siguen guardados y seguros — no se pierde nada."
          : "Pídele al Dueño de tu empresa que renueve la suscripción para poder seguir trabajando aquí."}
      </p>

      {isOwner && <div className="mb-4 text-amber-300 text-sm"><PlanLink/></div>}
      {isOwner && selector}
      {isOwner && (
        <>
          {status === "success" || status === "charging" ? (
            <div className="flex items-center gap-2 text-emerald-400 text-sm font-semibold">
              {status === "charging" ? <Loader2 size={18} className="animate-spin" /> : <CheckCircle2 size={18} />}
              {status === "charging" ? "Confirmando pago…" : "¡Pago confirmado! Actualizando acceso…"}
            </div>
          ) : (
            <button
              onClick={handlePay}
              disabled={status === "loading-widget" || status === "review"}
              className="flex items-center gap-2 px-6 py-3 bg-amber-500 hover:bg-amber-400 disabled:opacity-60 disabled:cursor-wait text-slate-900 font-bold text-sm rounded-xl transition-colors shadow-lg shadow-amber-500/20"
            >
              {status === "loading-widget"
                ? <Loader2 size={16} className="animate-spin" />
                : <CreditCard size={16} />}
              Pagar S/ {plan.amount.toFixed(2)} / mes
            </button>
          )}
          {errorMsg && (
            <div className="flex items-center gap-1.5 text-xs text-red-400 mt-3 max-w-sm">
              <AlertCircle size={13} className="flex-shrink-0" />{errorMsg}
            </div>
          )}
          <p className="text-[11px] text-slate-600 mt-4">
            Pago seguro procesado por Culqi · tarjeta o Yape
          </p>
        </>
      )}
    </div>
  );
}
