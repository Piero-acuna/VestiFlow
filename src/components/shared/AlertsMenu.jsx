// Aviso "N alertas" del encabezado + menú con TODAS las alertas inteligentes,
// agrupadas, con su detalle y un acceso directo a cada módulo.
import { useState, useEffect, useRef } from "react";
import { AlertTriangle, PackageX, Boxes, Clock, ArrowRight, CheckCircle2 } from "lucide-react";
import { countAlerts } from "../../utils/smartAlerts";

const ICONS = { lots: Boxes, out: PackageX, low: AlertTriangle, wh: Boxes, ss: Clock };
const TONES = {
  red:   { box: "bg-red-500/10 border-red-500/30 text-red-400",       dot: "text-red-400" },
  amber: { box: "bg-amber-500/10 border-amber-500/30 text-amber-400", dot: "text-amber-400" },
  sky:   { box: "bg-sky-500/10 border-sky-500/30 text-sky-400",       dot: "text-sky-400" },
};

export default function AlertsMenu({ alerts, onNavigate }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const total = countAlerts(alerts);

  useEffect(() => {
    if (!open) return;
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  if (total === 0) return null;

  return (
    <div className="relative" ref={ref}>
      <button type="button" onClick={() => setOpen(v => !v)} aria-expanded={open} aria-haspopup="true"
        aria-label={`Ver ${total} alerta${total === 1 ? "" : "s"} inteligente${total === 1 ? "" : "s"}`}
        className="flex items-center gap-1 sm:gap-1.5 text-xs text-amber-400 bg-amber-500/10 border border-amber-500/30 px-2 sm:px-3 py-1.5 rounded-lg hover:bg-amber-500/20 transition-colors">
        <AlertTriangle size={11} />
        <span className="hidden sm:inline">{total} alertas</span>
        <span className="sm:hidden">{total}</span>
      </button>

      {open && (
        <div role="menu" aria-label="Alertas inteligentes"
          className="absolute right-0 mt-2 w-[19rem] sm:w-96 max-h-[75vh] overflow-y-auto bg-slate-800 border border-slate-700 rounded-xl shadow-2xl z-50 p-3 space-y-3">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-white">
            <AlertTriangle size={12} className="text-amber-400" /> Alertas inteligentes
            <span className="ml-auto text-[10px] font-normal text-slate-500">{alerts.length} tipo{alerts.length === 1 ? "" : "s"} · {total} aviso{total === 1 ? "" : "s"}</span>
          </p>
          {alerts.map(a => {
            const Icon = ICONS[a.kind] || AlertTriangle;
            const tone = TONES[a.tone] || TONES.amber;
            return (
              <div key={a.id} className="space-y-1.5">
                <button type="button" onClick={() => { setOpen(false); onNavigate(a.nav); }}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-xs font-medium text-left hover:brightness-125 transition ${tone.box}`}>
                  <span className="flex items-center gap-2 min-w-0"><Icon size={13} className="flex-shrink-0" /><span>{a.label}</span></span>
                  <ArrowRight size={13} className="flex-shrink-0" />
                </button>
                <ul className="space-y-1 pl-2">
                  {a.items.map(it => (
                    <li key={it.key} className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-slate-200 truncate">{it.name}</span>
                      <span className={`flex-shrink-0 text-[10px] font-semibold ${tone.dot}`}>{it.detail}</span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function AlertsEmpty() {
  return <div className="flex items-center gap-2 text-sm text-emerald-400"><CheckCircle2 size={16} />Todo en orden — sin alertas pendientes.</div>;
}
