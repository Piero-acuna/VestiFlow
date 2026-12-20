import { Sparkles } from "lucide-react";
import { PlanLink } from "./PlanDetails";

export default function TrialBanner({ daysLeft, isOwner }) {
  if (daysLeft == null) return null;
  const urgent = daysLeft <= 3;
  return (
    <div
      className={`flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs sm:text-sm font-medium py-2 px-3 border-b ${
        urgent
          ? "bg-amber-500/10 border-amber-500/30 text-amber-400"
          : "bg-slate-800/60 border-slate-700/50 text-slate-400"
      }`}
    >
      <Sparkles size={13} className="flex-shrink-0" />
      {daysLeft === 0
        ? "Tu prueba gratis termina hoy."
        : `Te ${daysLeft === 1 ? "queda" : "quedan"} ${daysLeft} día${daysLeft === 1 ? "" : "s"} de prueba gratis.`}
      {isOwner && <PlanLink />}
    </div>
  );
}
