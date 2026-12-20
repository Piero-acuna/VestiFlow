const round = (x) => Math.round((x + Number.EPSILON) * 100) / 100;
export function metrics(lines, expenses = 0) {
  let net = 0,
    cost = 0,
    missing = 0,
    commission = 0,
    discount = 0,
    qty = 0,
    unknownRate = 0;
  for (const t of lines) {
    if (!["venta", "devolucion_cliente"].includes(t.type)) continue;
    const sign = t.type === "venta" ? 1 : -1;
    qty += sign * Number(t.qty);
    net += sign * Number(t.total);
    discount += Number(t.discount_amount || 0);
    if (t.unit_cost == null) missing++;
    else cost += sign * Number(t.qty) * Number(t.unit_cost);
    if (t.commission == null) unknownRate++;
    else commission += (sign * Number(t.total) * Number(t.commission)) / 100;
  }
  const profit = round(net - cost);
  return {
    net: round(net),
    qty: round(qty),
    cost: missing ? null : round(cost),
    discount: round(discount),
    missing,
    commission: unknownRate ? null : round(commission),
    gross: missing ? null : profit,
    operating:
      missing || unknownRate ? null : round(profit - expenses - commission),
    margin: missing || net <= 0 ? null : round((100 * profit) / net),
  };
}
