// ─────────────────────────────────────────────────────────────────────────────
// api/_lib/subscription.js
// Lógica compartida por los endpoints de pago (Culqi / Mercado Pago).
// ─────────────────────────────────────────────────────────────────────────────
export const PLAN_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Nueva fecha de vencimiento al pagar. Si el plan todavía está vigente, los
 * 30 días se SUMAN al vencimiento actual (antes se calculaba "ahora + 30" y
 * quien pagaba por adelantado perdía los días que le quedaban).
 */
export function nextPaidUntil(existing, days = PLAN_DAYS) {
  const now = Date.now();
  const current = existing?.status === "active" && existing?.paid_until
    ? new Date(existing.paid_until).getTime()
    : 0;
  return new Date(Math.max(now, current) + days * DAY_MS);
}

/** ¿Trial vigente o plan pagado vigente? (equivale a is_subscription_active() en SQL) */
export function isSubscriptionActive(sub) {
  if (!sub) return false;
  const now = Date.now();
  if (sub.status === "trial")  return !!sub.trial_ends_at && new Date(sub.trial_ends_at).getTime() > now;
  if (sub.status === "active") return !!sub.paid_until    && new Date(sub.paid_until).getTime()    > now;
  return false;
}
