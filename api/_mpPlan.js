// Configuración exclusiva del servidor. Sin tarifa explícita no se crea un cobro.
export function mpPlanCents() {
  const raw = process.env.MP_PLAN_AMOUNT_USD?.trim() ?? "";
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(raw)) return null;
  const cents = Math.round(Number(raw) * 100);
  return cents > 0 ? cents : null;
}
