// ─────────────────────────────────────────────────────────────────────────────
// src/components/shared/StatusUI.jsx
// ─────────────────────────────────────────────────────────────────────────────
import { CheckCircle, AlertTriangle, X, Clock, Loader2 } from "lucide-react";

// constante compartida entre pestañas de Almacén, no un componente; no
// aplica dividir en otro archivo solo por esto.
// eslint-disable-next-line react-refresh/only-export-components
export const STOCK_STATUS = ["En Stock", "Stock Bajo", "Agotado"];

const StatusBadge = ({ status }) => {
  const cfg = {
    "En Stock":   { bg: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30", icon: <CheckCircle size={11} /> },
    "Stock Bajo": { bg: "bg-amber-500/15 text-amber-400 border-amber-500/30",       icon: <AlertTriangle size={11} /> },
    "Agotado":    { bg: "bg-red-500/15 text-red-400 border-red-500/30",             icon: <X size={11} /> },
    "Entregado":  { bg: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30", icon: <CheckCircle size={11} /> },
    "Pendiente":  { bg: "bg-amber-500/15 text-amber-400 border-amber-500/30",       icon: <Clock size={11} /> },
    "Cancelado":  { bg: "bg-red-500/15 text-red-400 border-red-500/30",             icon: <X size={11} /> },
  }[status] || { bg: "bg-slate-500/15 text-slate-400 border-slate-500/30", icon: null };
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs border font-medium ${cfg.bg}`}>
      {cfg.icon}{status}
    </span>
  );
};

const Spinner = () => (
  <div className="flex items-center justify-center py-20">
    <Loader2 size={28} className="animate-spin text-amber-400" />
  </div>
);

// Estado vacío genérico (ícono + mensaje + sub-mensaje opcional). Antes vivía
// solo dentro de WarehouseModule.jsx; se movió acá porque es igual de útil
// para cualquier otro módulo con listas que pueden estar vacías.
const EmptyState = ({ icon, msg, sub }) => (
  <div className="flex flex-col items-center justify-center py-16 text-slate-600 gap-2">
    <span className="opacity-30">{icon}</span>
    <p className="text-sm">{msg}</p>
    {sub && <p className="text-xs text-slate-700">{sub}</p>}
  </div>
);

export { StatusBadge, Spinner, EmptyState };
