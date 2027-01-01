import BillingTab from "./panel/BillingTab";
// ─────────────────────────────────────────────────────────────────────────────
// src/components/RolePanel.jsx
//
// Página "Panel" (se abre con el botón "Panel" junto a la insignia de rol; el
// mismo botón pasa a "← Volver"). Pestañas:
//   • "Mis Datos"     → datos del usuario, celular y suscripción (todos; pagar: Dueño)
//   • "Equipo"        → registrar empleados y editar sus PERMISOS GRANULARES (Dueño)
//   • "Dispositivos"  → lector de código de barras e impresora de ESTE terminal
//   • "Soporte"       → contacto y enlaces de ayuda
// ─────────────────────────────────────────────────────────────────────────────
import { useEffect, useState } from "react";
import {
  Receipt, LayoutPanelLeft, UserPlus, Users, Mail, Lock, User as UserIcon,
  Crown, Shield, RefreshCw, AlertCircle, CheckCircle, CheckCircle2, CreditCard,
  Power, PowerOff, ChevronDown, Settings2, Save,
  Package, BarChart2, Warehouse, Truck, Sliders, Zap, Loader2,
  ScanBarcode, ArrowLeft, LifeBuoy, MessageCircle, Instagram, Copy, Check, ExternalLink,
} from "lucide-react";
import { PERMISSION_GROUPS, defaultPermissions, getEffectivePermissions } from "../config/permissions";
import {usePlan} from "./planContext";
import {PlanDetails,PlanLink,Upgrade} from "./PlanDetails";
import { planAt, quotePlan, PLAN_DAYS } from "../config/pricing";
import { SUPPORT_CHANNELS } from "../config/support";
import { logAndGetErrorMessage } from "../utils/errors";
import { validatePassword, generateTempPassword } from "../utils/passwordPolicy";
import PaywallScreen from "./PaywallScreen";
import DeviceSettingsView from "./DeviceSettingsView";

// Iconos por grupo de permisos (solo visual, permissions.js se queda sin JSX)
// Iconos por grupo de permisos (solo visual, permissions.js se queda sin JSX)
const GROUP_ICONS = {
  inventario:   <Package size={12} />,
  movimientos:  <BarChart2 size={12} />,
  almacen:      <Warehouse size={12} />,
  proveedores:  <Truck size={12} />,
  sistema:      <Sliders size={12} />,
};

// Plantillas rápidas de acceso — para no tener que marcar cada casilla a mano
// cada vez que se registra un empleado con un rol típico.
const ACCESS_PRESETS = [
  { id: "vendedor",   label: "🛒 Vendedor",    keys: ["ver_inventario", "registrar_ventas"] },
  { id: "almacenero", label: "🏬 Almacenero",  keys: ["ver_inventario", "ver_almacen", "gestionar_almacen"] },
  { id: "proveedores",label: "🚚 Proveedores", keys: ["ver_inventario", "ver_proveedores", "gestionar_proveedores"] },
  { id: "completo",   label: "👑 Acceso total",keys: null }, // null = todos los permisos
  { id: "basico",     label: "↺ Básico",       keys: [] },   // vacío = solo los default
];
function applyPreset(preset) {
  if (preset.keys === null) {
    const all = {};
    PERMISSION_GROUPS.forEach(g => g.permissions.forEach(p => { all[p.key] = true; }));
    return all;
  }
  if (preset.keys.length === 0) return defaultPermissions();
  const obj = {};
  PERMISSION_GROUPS.forEach(g => g.permissions.forEach(p => { obj[p.key] = preset.keys.includes(p.key); }));
  return obj;
}

// ── Insignia de rol reutilizable (solo distingue Dueño / Empleado) ───────────
export const RoleBadge = ({ role }) => {
  const isOwner = role === "owner";
  const Icon = isOwner ? Crown : Shield;
  return (
    <div className={`hidden sm:flex items-center gap-1.5 px-2.5 py-1 ${
      isOwner ? "bg-amber-500/10 border-amber-500/30 text-amber-400" : "bg-sky-500/10 border-sky-500/30 text-sky-400"
    } border rounded-lg`}>
      <Icon size={11} />
      <span className="text-xs font-medium">{isOwner ? "Dueño" : "Empleado"}</span>
    </div>
  );
};

// ── Editor de "Permisos de Acceso" reutilizable (alta y edición) ─────────────
function PermissionsEditor({ value, onChange, disabled, showPresets }) {
  const toggle = (key) => {
    if (disabled) return;
    onChange({ ...value, [key]: !value[key] });
  };
  const toggleGroup = (group, allOn) => {
    if (disabled) return;
    const next = { ...value };
    group.permissions.forEach(p => { next[p.key] = allOn; });
    onChange(next);
  };
  return (
    <div className="space-y-3">
      {showPresets && (
        <div>
          <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-1.5 flex items-center gap-1"><Zap size={10} />Plantillas rápidas</p>
          <div className="flex flex-wrap gap-1.5">
            {ACCESS_PRESETS.map(preset => (
              <button key={preset.id} type="button" disabled={disabled}
                onClick={() => onChange(applyPreset(preset))}
                className="text-[11px] px-2.5 py-1 rounded-full border border-slate-700 bg-slate-800 text-slate-300 hover:border-amber-500/50 hover:text-amber-400 transition-colors disabled:opacity-50">
                {preset.label}
              </button>
            ))}
          </div>
        </div>
      )}
      {PERMISSION_GROUPS.map(group => {
        const allOn = group.permissions.every(p => !!value[p.key]);
        return (
        <div key={group.id}>
          <div className="flex items-center justify-between mb-1.5">
            <p className="text-[10px] text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
              <span className="text-amber-400/70">{GROUP_ICONS[group.id]}</span>{group.label}
            </p>
            <button type="button" disabled={disabled} onClick={() => toggleGroup(group, !allOn)}
              className="text-[10px] text-slate-500 hover:text-amber-400 transition-colors disabled:opacity-50">
              {allOn ? "Quitar todo" : "Activar todo"}
            </button>
          </div>
          <div className="space-y-1.5">
            {group.permissions.map(perm => {
              const checked = !!value[perm.key];
              const danger  = perm.danger;
              return (
                <label
                  key={perm.key}
                  title={perm.help}
                  className={`flex items-start gap-2 p-2 rounded-lg border cursor-pointer transition-colors ${
                    danger && checked
                      ? "bg-red-500/10 border-red-500/40"
                      : checked
                      ? "bg-amber-500/5 border-amber-500/20"
                      : "bg-slate-800/40 border-slate-700/60 hover:border-slate-600"
                  } ${disabled ? "opacity-60 cursor-not-allowed" : ""}`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={disabled}
                    onChange={() => toggle(perm.key)}
                    className={`mt-0.5 accent-amber-500 ${danger ? "accent-red-500" : ""}`}
                  />
                  <div className="min-w-0">
                    <p className={`text-xs font-medium ${danger && checked ? "text-red-400" : "text-slate-200"}`}>
                      {perm.label}
                      {danger && checked && <span className="ml-1.5 text-[10px] font-bold uppercase">⚠ Riesgoso</span>}
                    </p>
                    {perm.help && <p className="text-[11px] text-slate-500 leading-snug">{perm.help}</p>}
                  </div>
                </label>
              );
            })}
          </div>
        </div>
        );
      })}
    </div>
  );
}


// ════════════════════════════════════════════════════════════════════════════
// Botón del header: "Panel" → al abrir la página pasa a "← Volver".
// ════════════════════════════════════════════════════════════════════════════
export function PanelButton({ active, onClick }) {
  if (active) {
    return (
      <button onClick={onClick}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-900 transition-colors">
        <ArrowLeft size={13} /> Volver
      </button>
    );
  }
  return (
    <button onClick={onClick}
      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border bg-slate-800 text-slate-300 border-slate-700 hover:border-slate-600 transition-colors">
      <LayoutPanelLeft size={13} /> Panel
    </button>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// Página Panel
// ════════════════════════════════════════════════════════════════════════════
export default function PanelPage({
  userProfile, companyName, canManage,
  subscribeTeam,
  onRegisterEmployee, onChangePermissions, onToggleActive,
  onUpdatePhone, billing, billingReady, onSaveBilling,
  subscription, isBlocked, trialDaysLeft, companyId, getIdToken,
}) {
  const [tab,      setTab]      = useState("perfil");
  const [showForm, setShowForm] = useState(false);

  const tabs = [
    { id: "perfil",       label: "Mis Datos",    icon: UserIcon,    show: true },
    { id: "equipo",       label: "Equipo",       icon: Users,       show: canManage },
    { id: "facturacion", label: "Facturación", icon: Receipt, show: userProfile?.role === "owner" },
    { id: "dispositivos", label: "Dispositivos", icon: ScanBarcode, show: true },
    { id: "soporte",      label: "Soporte",      icon: LifeBuoy,    show: true },
  ].filter(t => t.show);

  return (
    <section aria-label="Panel" className="max-w-5xl mx-auto">
      <h1 className="text-lg sm:text-xl font-bold text-white mb-4 flex items-center gap-2">
        <LayoutPanelLeft size={18} className="text-amber-400" /> Panel
      </h1>
      <div className="bg-slate-900 border border-slate-700 rounded-xl overflow-hidden">
        <div role="tablist" aria-label="Configuración de cuenta" className="vf-account-tabs flex border-b border-slate-800">
          {tabs.map(t => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button key={t.id} role="tab" id={`account-${t.id}`} aria-controls="account-content" aria-selected={active} tabIndex={active?0:-1}
                onKeyDown={e=>{
                  const index=tabs.indexOf(t);
                  const next={ArrowRight:(index+1)%tabs.length,ArrowLeft:(index+tabs.length-1)%tabs.length,Home:0,End:tabs.length-1}[e.key];
                  if(next===undefined) return;
                  e.preventDefault();
                  setTab(tabs[next].id);
                  document.getElementById("account-"+tabs[next].id)?.focus();
                }} onClick={() => setTab(t.id)}
                className={`flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors ${active ? "text-amber-400 border-b-2 border-amber-400" : "text-slate-400 hover:text-slate-300"}`}>
                <Icon size={13} /> {t.label}
              </button>
            );
          })}
        </div>

        <div id="account-content" role="tabpanel" aria-labelledby={"account-"+tab} className="p-4 sm:p-6">
          {tab === "perfil" && (
            <PerfilTab
              userProfile={userProfile} companyName={companyName} onUpdatePhone={onUpdatePhone}
              subscription={subscription} isBlocked={isBlocked} trialDaysLeft={trialDaysLeft}
              companyId={companyId} getIdToken={getIdToken}
            />
          )}
          {tab === "equipo" && canManage && (
            <EquipoTab
              key={companyId} companyId={companyId} subscribeTeam={subscribeTeam}
              showForm={showForm}
              setShowForm={setShowForm}
              onRegisterEmployee={onRegisterEmployee}
              onChangePermissions={onChangePermissions}
              onToggleActive={onToggleActive}
              currentUid={userProfile?.id}
            />
          )}
          {tab === "facturacion" && userProfile?.role==="owner" && (
            billingReady && companyId && userProfile.companyId===companyId ?
            <BillingTab key={companyId+":"+userProfile.id} companyName={companyName} companyId={companyId} billing={billing} onSave={onSaveBilling}/>
            : <p role="status">Esperando los datos de la empresa…</p>
          )}
          {tab === "dispositivos" && (companyId && userProfile?.id && companyId===userProfile.companyId
            ? <DeviceSettingsView key={companyId+":"+userProfile.id} companyId={companyId} userId={userProfile.id} />
            : <p role="status" className="text-sm text-slate-300">Esperando el perfil de tu empresa…</p>)}
          {tab === "soporte" && <SupportTab />}
        </div>
      </div>
    </section>
  );
}

// ── Fila "ETIQUETA ......... valor" ──────────────────────────────────────────
const InfoRow = ({ label, children }) => (

  <div className="flex items-center justify-between gap-3 text-xs">
    <span className="text-slate-400 uppercase tracking-wider">{label}</span>
    <span className="text-slate-200 font-medium text-right min-w-0 [overflow-wrap:anywhere]">{children}</span>
  </div>
);

// ── Pestaña: Mis Datos ────────────────────────────────────────────────────────
function PerfilTab({ userProfile, companyName, onUpdatePhone, subscription, isBlocked, trialDaysLeft, companyId, getIdToken }) {
  if (!userProfile) return null;
  const isOwner = userProfile.role === "owner";
  const perms = getEffectivePermissions(userProfile);
  const activeKeys = Object.entries(perms).filter(([, v]) => v).map(([k]) => k);
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 pb-3 border-b border-slate-800">
        <div className="shrink-0 w-11 h-11 rounded-full bg-gradient-to-br from-amber-400 to-amber-600 flex items-center justify-center text-sm font-bold text-slate-900">
          {(userProfile.name || userProfile.email || "?")[0]?.toUpperCase()}
        </div>
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <p className="text-sm font-semibold text-white">{userProfile.name || "Sin nombre"}</p>
          <p className="text-xs text-slate-400">{userProfile.email}</p>
        </div>
      </div>

      <InfoRow label="Rol">{isOwner ? "Dueño" : "Empleado"}</InfoRow>
      <InfoRow label="Empresa">{companyName}</InfoRow>
      <PhoneRow key={userProfile.id} phone={userProfile.phone} onSave={onUpdatePhone} />
      <InfoRow label="Estado">{userProfile.active === false ? "Desactivado" : "Activo"}</InfoRow>

      {isOwner && (
        <SubscriptionSection
          subscription={subscription} isBlocked={isBlocked} trialDaysLeft={trialDaysLeft}
          companyId={companyId} companyName={companyName} getIdToken={getIdToken}
        />
      )}

      {!isOwner && (
        <div className="pt-4 border-t border-slate-800">
          <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-2">Mis permisos activos</p>
          {activeKeys.length === 0 ? (
            <p className="text-xs text-slate-600">Sin permisos asignados todavía.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {activeKeys.map(k => (
                <span key={k} className="text-[11px] px-2 py-0.5 bg-slate-800 border border-slate-700 rounded-full text-slate-300">
                  {labelFor(k)}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Celular: "Sin registrar · Agregar" → edición en línea ────────────────────
function PhoneRow({ phone, onSave }) {
  const [editing, setEditing] = useState(false);
  const [value,   setValue]   = useState("");
  const [saving,  setSaving]  = useState(false);
  const [error,   setError]   = useState("");

  function start() { setValue(phone || ""); setError(""); setEditing(true); }

  async function save(e) {
    e?.preventDefault();
    setError(""); setSaving(true);
    try {
      await onSave(value.trim());
      setEditing(false);
    } catch (err) {
      setError(logAndGetErrorMessage(err, "Error al guardar el celular:", "No se pudo guardar el celular."));
    }
    setSaving(false);
  }

  if (!editing) {
    return (
      <InfoRow label="Celular">
        {phone
          ? <span>{phone} <button onClick={start} className="ml-2 text-amber-400 hover:text-amber-300 underline underline-offset-2 font-semibold">Cambiar</button></span>
          : <span><span className="text-slate-400 font-normal">Sin registrar</span> <button onClick={start} className="ml-2 text-amber-400 hover:text-amber-300 underline underline-offset-2 font-semibold">Agregar</button></span>}
      </InfoRow>
    );
  }

  return (
    <form onSubmit={save} className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label htmlFor="panel-phone" className="text-slate-500 uppercase tracking-wider text-xs">Celular</label>
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <input id="panel-phone" autoFocus inputMode="tel" maxLength={20} value={value} onChange={e => setValue(e.target.value)}
            placeholder="Ej: 987 654 321"
            className="w-full sm:w-40 px-3 py-1.5 bg-slate-800 border border-slate-700 focus:border-amber-500 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none" />
          <button type="submit" disabled={saving}
            className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-900 font-semibold text-xs rounded-lg">
            {saving ? <Loader2 size={13} className="animate-spin" /> : "Guardar"}
          </button>
          <button type="button" onClick={() => setEditing(false)} disabled={saving}
            className="px-2 py-1.5 text-xs text-slate-400 hover:text-slate-200">Cancelar</button>
        </div>
      </div>
      {error && <p className="text-xs text-red-400 text-right">{error}</p>}
    </form>
  );
}

// ── Sección: Suscripción (pagar / renovar / estado — solo Dueño) ────────────
// Vive siempre visible en "Mis Datos": el Dueño ve de un vistazo si está al día y
// puede pagar por adelantado sin esperar al bloqueo. Reutiliza PaywallScreen en
// modo `embedded` para no duplicar la lógica de cobro con Culqi.
function SubscriptionSection({ subscription, isBlocked, trialDaysLeft, companyId, companyName, getIdToken }) {
  const [showPay, setShowPay] = useState(false);

  const trialEnd = new Date(subscription?.trialEndsAt || NaN);
  const datePE = d => d.toLocaleDateString("es-PE", {timeZone:"America/Lima"});
  const paidUntilDate = subscription?.paidUntil ? new Date(subscription.paidUntil) : null;
  const now = new Date().getTime();
  const current=planAt(subscription,now);
  const isPaidActive = subscription?.status === "active" && paidUntilDate && paidUntilDate.getTime() > now;

  let statusLabel, tone;
  if (isBlocked) {
    tone = "red";
    statusLabel = "Vencida — renueva para seguir usando Vestiflow";
  } else if (isPaidActive) {
    tone = "emerald";
    statusLabel = `Pagado hasta el ${paidUntilDate.toLocaleDateString("es-PE", { day: "2-digit", month: "long", year: "numeric", timeZone:"America/Lima" })}`;
  } else if (subscription?.status === "trial" && trialDaysLeft != null) {
    tone = "amber";
    statusLabel = `Prueba gratis — ${trialDaysLeft === 1 ? "queda" : "quedan"} ${trialDaysLeft} día${trialDaysLeft === 1 ? "" : "s"}`;
  } else {
    tone = "slate";
    statusLabel = "Sin información de suscripción todavía";
  }

  const TONE_CLASSES = {
    emerald: "bg-emerald-500/10 border-emerald-500/30 text-emerald-400",
    amber:   "bg-amber-500/10 border-amber-500/30 text-amber-400",
    red:     "bg-red-500/10 border-red-500/30 text-red-400",
    slate:   "bg-slate-800/60 border-slate-700 text-slate-400",
  };

  return (
    <div className="pt-3 border-t border-slate-800">
      <p className="text-[10px] text-slate-400 uppercase tracking-wider mb-2 flex items-center gap-1.5">
        <CreditCard size={11} /> Suscripción
      </p>

      {/* flex-wrap: en pantallas angostas el ícono + texto pueden pasar a
          dos líneas sin romper el recuadro (ej. "Pagado hasta el 15 de
          septiembre de 2026" es largo). */}
      <div className={`flex flex-wrap items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium mb-2 ${TONE_CLASSES[tone]}`}>
        {tone === "emerald" && <CheckCircle2 size={13} className="flex-shrink-0" />}
        {tone === "red" && <AlertCircle size={13} className="flex-shrink-0" />}
        <span className="min-w-0 break-words">{statusLabel}</span>
      </div>
      <p className="text-[11px] text-slate-400 mb-2" data-testid="current-plan">
        {subscription?.status==="trial" || (current.pending.length && trialEnd.getTime()>now) ? "Prueba gratis · Acceso completo" :
          "Plan "+current.name+" · S/ "+current.amount.toFixed(2)+" / mes"+(current.sunat?" · SUNAT incluida":"")}
      </p>
      {current.pending.map(p=><p key={p.at} className="text-xs text-emerald-300 mb-2">Desde el {datePE(new Date(p.at))} · {quotePlan(p.tier,p.addon).name}{p.addon?" + SUNAT":""} · S/ {quotePlan(p.tier,p.addon,current.legacy).amount.toFixed(2)}</p>)}

      {subscription?.status==="trial" && trialDaysLeft>0 && <div className="rounded-lg bg-emerald-500/10 text-emerald-200 p-3 my-3 text-xs">
        <strong>Paga hoy y conserva tu prueba gratis</strong>
        <p className="mt-1">{Number.isFinite(trialEnd.getTime())
          ? `Tu prueba termina el ${datePE(trialEnd)}. Los ${PLAN_DAYS} días pagados se suman al final. Tendrás acceso hasta el ${datePE(new Date(trialEnd.getTime()+PLAN_DAYS*86400000))}.`
          : `Los ${PLAN_DAYS} días pagados se suman al final de tu prueba.`}</p>
      </div>}
      <div className="my-3 space-y-3 text-xs text-slate-300">
        {!showPay && <PlanDetails />}
        <PlanLink />
      </div>
      {!showPay ? (
        <button
          onClick={() => setShowPay(true)}
          className={`w-full text-xs font-semibold px-3 py-2.5 rounded-lg transition-colors ${
            isPaidActive
              ? "bg-transparent border border-slate-700 text-slate-300 hover:border-amber-500/50 hover:text-amber-400"
              : "bg-amber-500 hover:bg-amber-400 text-slate-900"
          }`}
        >
          {isBlocked ? "Renovar ahora" : isPaidActive ? "Pagar por adelantado" : "Pagar ahora"}
        </button>
      ) : (
        <div className="sm:p-3 bg-slate-800/50 border border-slate-700/60 rounded-lg">
          <PaywallScreen
            embedded isOwner initial={subscription?.periods?.at(-1)}
            companyId={companyId}
            companyName={companyName}
            getIdToken={getIdToken}
          />
        </div>
      )}
    </div>
  );
}

// ── Pestaña: Soporte ──────────────────────────────────────────────────────────
// Canales de contacto (editables en src/config/support.js): cada uno con botón
// para COPIAR el dato y para ABRIRLO (WhatsApp / correo / Instagram).
const SUPPORT_STYLE = {
  whatsapp:  { Icon: MessageCircle, box: "bg-emerald-500/10 border-emerald-500/30 text-emerald-400" },
  email:     { Icon: Mail,          box: "bg-sky-500/10 border-sky-500/30 text-sky-400" },
  instagram: { Icon: Instagram,     box: "bg-pink-500/10 border-pink-500/30 text-pink-400" },
};

function SupportTab() {
  const plan=usePlan();
  const [copied, setCopied] = useState(null);

  async function copy(ch) {
    try {
      await navigator.clipboard.writeText(ch.value);
      setCopied(ch.id);
      setTimeout(() => setCopied(c => (c === ch.id ? null : c)), 1800);
    } catch { /* sin permiso de portapapeles: el dato sigue visible para copiarlo a mano */ }
  }

  return (
    <div className="space-y-4">
      <div>
        <p className="flex items-center gap-2 text-[15px] font-bold text-white">
          <LifeBuoy size={16} className="text-amber-400" /> ¿Necesitas ayuda?
        </p>
        <p className="text-xs text-slate-400">Escríbenos por el canal que prefieras.</p>
        {plan.advanced && <a className="inline-flex my-3 px-4 py-2 rounded-lg text-sm bg-emerald-500/10 text-emerald-300 border border-emerald-500/30" target="_blank" rel="noopener noreferrer" href={SUPPORT_CHANNELS.find(ch=>ch.id==="whatsapp").href+"?text="+encodeURIComponent(plan.tier==="max"?"Hola, tengo VestiFlow Max y quisiera coordinar la carga inicial asistida en Excel.":"Hola, solicito soporte prioritario de VestiFlow Pro.")}>{plan.tier==="max"?"Coordinar carga inicial en Excel":"Solicitar soporte prioritario"}</a>}
        <p className="text-[13px] text-slate-300 mt-0.5">{plan.tier==="start"?"Soporte estándar":plan.tier==="pro"?"Soporte prioritario por WhatsApp":"Soporte prioritario directo por WhatsApp · Solicita tu carga inicial asistida en Excel."}</p>
      </div>

      <div className="space-y-2.5">
        {SUPPORT_CHANNELS.map(ch => {
          const st = SUPPORT_STYLE[ch.id] || SUPPORT_STYLE.email;
          const Icon = st.Icon;
          return (
            <div key={ch.id} className="flex items-center gap-3 px-3.5 py-3 bg-slate-800/60 border border-slate-700/60 rounded-lg">
              <span className={`w-9 h-9 rounded-lg border flex items-center justify-center flex-shrink-0 ${st.box}`}><Icon size={16} /></span>
              <div className="min-w-0 flex-1">
                <p className="text-[11px] text-slate-500 uppercase tracking-wider">{ch.label}</p>
                <p className="text-sm text-slate-100 truncate">{ch.value}</p>
              </div>
              <button type="button" onClick={() => copy(ch)} aria-label={`Copiar ${ch.label}`} title={copied === ch.id ? "¡Copiado!" : "Copiar"}
                className="p-2 rounded-lg text-slate-500 hover:text-amber-400 hover:bg-slate-700/60 transition-colors">
                {copied === ch.id ? <Check size={16} className="text-emerald-400" /> : <Copy size={16} />}
              </button>
              <a href={ch.href} target="_blank" rel="noopener noreferrer" aria-label={`Abrir ${ch.label}`} title="Abrir"
                className="p-2 rounded-lg text-slate-500 hover:text-amber-400 hover:bg-slate-700/60 transition-colors">
                <ExternalLink size={16} />
              </a>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function labelFor(key) {
  for (const g of PERMISSION_GROUPS) {
    const p = g.permissions.find(p => p.key === key);
    if (p) return p.label;
  }
  return key;
}

// ── Pestaña: Equipo (registrar empleados + lista con permisos editables) ────
function EquipoTab({
  companyId, subscribeTeam, showForm, setShowForm,
  onRegisterEmployee, onChangePermissions, onToggleActive, currentUid,
}) {
  const plan=usePlan();
  const [team, setTeam] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!companyId) return;
    return subscribeTeam(companyId, items => setTeam({ items }), () => setTeam({ failed: true }));
  }, [companyId, subscribeTeam, attempt]);
  const loading = !team;
  const employees = team?.items ?? [];

  return (
    <div className="space-y-3">
      {!plan.advanced&&<p className="text-sm text-slate-300">Start · Dueño y un vendedor básico. Los permisos personalizados requieren Pro o Max.</p>}
      {employees.filter(e=>e.active!==false && e.role!=="owner").length>=plan.users-1 ?
        <Upgrade>Alcanzaste el límite de {plan.users} usuarios. Desactiva un acceso{plan.tier!=="max"?" o mejora tu plan":""}.</Upgrade> : !showForm ? (
        <button onClick={() => setShowForm(true)}
          className="w-full flex items-center justify-center gap-2 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-900 font-semibold text-xs rounded-lg transition-colors">
          <UserPlus size={14} /> Registrar Empleado
        </button>
      ) : (
        <EmployeeForm
          onCancel={() => setShowForm(false)}
          onSubmit={async (data) => { await onRegisterEmployee(data); setShowForm(false); }}
        />
      )}

      <div className="pt-2 border-t border-slate-800">
        <p className="text-xs text-slate-500 uppercase tracking-wider mb-2">
          {team?.failed ? "Equipo" : loading ? "Cargando equipo…" : `Equipo (${employees.length})`}
        </p>

        {team?.failed ? (
          <p role="alert" className="text-amber-300">No se pudo cargar el equipo.{" "}
            <button className="underline" onClick={() => { setTeam(null); setAttempt(n => n+1); }}>Reintentar</button>
          </p>
        ) : loading ? (
          <div className="flex justify-center py-4"><RefreshCw size={16} className="animate-spin text-slate-500" /></div>
        ) : (
          // max-h + overflow-y-auto SOLO en la lista (no en todo el panel):
          // así, con muchos empleados, el botón "Registrar Empleado" de
          // arriba se queda siempre visible en vez de perderse al scrollear
          // buscando un empleado más abajo.
          <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
            {employees.map(emp => (
              <EmployeeRow
                key={emp.uid}
                emp={emp}
                isSelf={emp.uid === currentUid}
                onChangePermissions={onChangePermissions}
                onToggleActive={onToggleActive}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function EmployeeRow({ emp, isSelf, onChangePermissions, onToggleActive }) {
  const plan=usePlan();
  const isOwner  = emp.role === "owner";
  const isActive = emp.active !== false;
  const [editing, setEditing] = useState(false);
  const [draft,   setDraft]   = useState(() => getEffectivePermissions(emp));
  const [saving,  setSaving]  = useState(false);
  const [error,   setError]   = useState("");
  // HALLAZGO CORREGIDO: no existía estado de error en este componente, y
  // onToggleActive() se llamaba sin await ni try/catch (fire-and-forget) —
  // si onChangePermissions u onToggleActive fallaban (RLS, red, etc.), no
  // pasaba NADA visible: el spinner se apagaba (gracias al `finally`, que sí
  // existía) pero sin ningún mensaje, como si el permiso se hubiera
  // guardado cuando en realidad no se guardó nada.
  const [togglingActive, setTogglingActive] = useState(false);

  async function handleSave() {
    setSaving(true); setError("");
    try {
      await onChangePermissions(emp.uid, draft);
      setEditing(false);
    } catch (err) {
      setError(logAndGetErrorMessage(err, "Error al guardar permisos:", "No se pudieron guardar los permisos."));
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive() {
    if (isSelf || saving || togglingActive || editing) return;
    if (isActive && !window.confirm(`¿Desactivar el acceso de ${emp.name || emp.email}?`)) return;
    setTogglingActive(true); setError("");
    try {
      await onToggleActive(emp.uid, !isActive);
    } catch (err) {
      setError(logAndGetErrorMessage(err, "Error al cambiar el acceso del empleado:", "No se pudo cambiar el acceso."));
    } finally {
      setTogglingActive(false);
    }
  }

  return (
    <div className="bg-slate-800/60 border border-slate-700/60 rounded-lg overflow-hidden">
      <div className="flex items-center gap-2 p-2">
        <div className="w-7 h-7 rounded-full bg-slate-700 flex items-center justify-center text-[11px] font-bold text-slate-300 flex-shrink-0">
          {(emp.name || emp.email || "?")[0]?.toUpperCase()}
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-xs font-medium text-slate-200 truncate">
            {emp.name || emp.email} {isSelf && <span className="text-slate-500">(tú)</span>}
          </p>
          <p className="text-[11px] text-slate-500 truncate">{emp.email}</p>
        </div>

        {isOwner ? (
          <span className="text-[11px] text-amber-400 font-semibold flex items-center gap-1">
            <Crown size={11} /> Dueño
          </span>
        ) : (
          <>
            <button
              disabled={!plan.advanced || isSelf || saving || togglingActive}
              onClick={() => {
                setError("");
                setDraft(getEffectivePermissions(emp));
                setEditing(e => !e);
              }}
              title="Editar permisos"
              aria-label="Editar permisos"
              className={`p-1.5 rounded-lg transition-colors ${editing ? "bg-amber-500/20 text-amber-400" : "text-slate-400 hover:bg-slate-700 hover:text-slate-200"}`}
            >
              <Settings2 size={13} />
            </button>
            <button
              title={isActive ? "Desactivar acceso" : "Activar acceso"}
              aria-label={isActive ? "Desactivar acceso" : "Activar acceso"}
              disabled={isSelf || togglingActive || saving || editing}
              onClick={handleToggleActive}
              className={`p-1.5 rounded-lg transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${isActive ? "text-emerald-400 hover:bg-emerald-500/10" : "text-slate-600 hover:bg-slate-700"}`}
            >
              {togglingActive ? <RefreshCw size={13} className="animate-spin" /> : isActive ? <Power size={13} /> : <PowerOff size={13} />}
            </button>
            <ChevronDown size={13} className={`text-slate-600 transition-transform ${editing ? "rotate-180" : ""}`} />
          </>
        )}
      </div>

      {error && (
        <div className="flex items-start gap-1.5 mx-2 mb-2 p-2 bg-red-500/10 border border-red-500/30 rounded-lg text-[11px] text-red-400">
          <AlertCircle size={12} className="flex-shrink-0 mt-0.5" />{error}
        </div>
      )}

      {!isOwner && editing && (
        <div className="p-3 pt-1 border-t border-slate-700/60 bg-slate-900/40">
          <PermissionsEditor value={draft} onChange={setDraft} showPresets />
          <button
            onClick={handleSave}
            disabled={saving}
            className="w-full mt-3 flex items-center justify-center gap-1.5 py-2 bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 text-slate-900 disabled:text-slate-500 font-semibold text-xs rounded-lg transition-colors"
          >
            {saving ? <RefreshCw size={13} className="animate-spin" /> : <Save size={13} />} Guardar permisos
          </button>
        </div>
      )}
    </div>
  );
}

// ── Mini formulario de alta de empleado ───────────────────────────────────────
export function EmployeeForm({ onSubmit, onCancel }) {
  const plan=usePlan();
  const [name,        setName]        = useState("");
  const [email,       setEmail]       = useState("");
  const [password,    setPassword]    = useState("");
  const [permissions, setPermissions] = useState(() => defaultPermissions());
  const [loading,     setLoading]     = useState(false);
  const [error,       setError]       = useState("");
  const [success,     setSuccess]     = useState(false);
  const [showPw,      setShowPw]      = useState(false);

  async function handleSubmit() {
    setError("");
    if (!name || !email) { setError("Completa nombre y correo."); return; }
    // Misma política que valida el servidor (api/create-employee.js): ahí es obligatoria.
    const pw = validatePassword(password, { email, name });
    if (!pw.ok) { setError(pw.message); return; }
    setLoading(true);
    try {
      await onSubmit({ name, email, password, permissions });
      setSuccess(true);
    } catch (err) {
      setError(logAndGetErrorMessage(err, "Error al registrar empleado:", "No se pudo registrar al empleado."));
    }
    setLoading(false);
  }

  if (success) {
    return (
      <div className="flex items-center gap-2 p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-lg text-xs text-emerald-400">
        <CheckCircle size={14} className="flex-shrink-0" />
        <span>
          ¡Empleado registrado! Ya puede iniciar sesión. Contraseña temporal:{" "}
          <code className="px-1 py-0.5 bg-slate-900 rounded text-emerald-300 select-all">{password}</code>
          {" "}— deberá cambiarla en su primer ingreso.
        </span>
      </div>
    );
  }

  return (
    <div className="p-3 bg-slate-800/60 border border-slate-700 rounded-lg space-y-3">
      {error && (
        <div className="flex items-start gap-2 p-2 bg-red-500/10 border border-red-500/30 rounded-lg text-[11px] text-red-400">
          <AlertCircle size={12} className="flex-shrink-0 mt-0.5" />{error}
        </div>
      )}
      <InputMini icon={<UserIcon size={12} />} placeholder="Nombre del empleado" value={name} onChange={setName} />
      <InputMini icon={<Mail size={12} />} placeholder="correo@empresa.com" value={email} onChange={setEmail} type="email" />
      <div className="flex gap-2">
        <div className="flex-1">
          <InputMini icon={<Lock size={12} />} placeholder="Contraseña temporal (mín. 10)" value={password} onChange={setPassword} type={showPw ? "text" : "password"} />
        </div>
        <button type="button" onClick={() => { setPassword(generateTempPassword()); setShowPw(true); }}
          className="px-2.5 text-[11px] text-amber-400 hover:text-amber-300 border border-slate-700 rounded-lg transition-colors whitespace-nowrap">
          Generar
        </button>
        <button type="button" onClick={() => setShowPw(!showPw)} aria-label={showPw ? "Ocultar contraseña" : "Mostrar contraseña"}
          className="px-2.5 text-[11px] text-slate-400 hover:text-slate-200 border border-slate-700 rounded-lg transition-colors">
          {showPw ? "Ocultar" : "Ver"}
        </button>
      </div>
      <p className="text-[10px] text-slate-500 -mt-1.5">El empleado deberá cambiarla en su primer inicio de sesión.</p>

      <div>
        <p className="text-[10px] text-slate-500 uppercase tracking-wider mb-1.5">Permisos de Acceso</p>
        {plan.advanced ? <PermissionsEditor value={permissions} onChange={setPermissions} showPresets /> : <p>Vendedor básico · Ver inventario y registrar ventas</p>}
      </div>

      <div className="flex gap-2 pt-1">
        <button onClick={onCancel} className="flex-1 py-2 text-xs text-slate-400 hover:text-slate-200 border border-slate-700 rounded-lg transition-colors">
          Cancelar
        </button>
        <button
          onClick={handleSubmit}
          disabled={loading}
          aria-label="Crear cuenta"
          className="flex-1 flex items-center justify-center gap-1.5 py-2 bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 text-slate-900 disabled:text-slate-500 font-semibold text-xs rounded-lg transition-colors"
        >
          {loading ? <RefreshCw size={13} className="animate-spin" /> : "Crear cuenta"}
        </button>
      </div>
    </div>
  );
}

const InputMini = ({ icon, value, onChange, ...props }) => (
  <div className="relative">
    <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500">{icon}</span>
    <input
      {...props}
      value={value}
      onChange={e => onChange(e.target.value)}
      autoComplete="off"
      className="w-full pl-7 pr-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-slate-200 placeholder-slate-600 focus:outline-none focus:border-amber-500 transition-colors"
    />
  </div>
);
