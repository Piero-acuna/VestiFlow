import { formatMoney } from "../utils/currency";
export default function WarehouseValues({ summary: s, symbol }) {
  const money = (v) => (v == null ? "—" : formatMoney(v, symbol));
  return (
    <section className="rounded-xl bg-slate-800/50 border border-slate-700 p-3">
      <h3 className="font-semibold text-sm text-slate-200">
        Almacén · estimación con precios registrados
      </h3>
      <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3 my-2">
        {[
          [
            s.unpriced ? "Venta potencial parcial" : "Venta potencial",
            money(s.reference),
          ],
          ["Ganancia potencial", money(s.profit)],
          [
            "Margen potencial",
            s.margin == null ? "—" : s.margin.toFixed(2) + " %",
          ],
        ].map(([k, v]) => (
          <div key={k}>
            <dt className="text-xs text-slate-400">{k}</dt>
            <dd className="font-mono text-slate-100">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-slate-400">
        {s.missing || s.unpriced
          ? `Variantes con stock sin costo: ${s.missing} · sin precio: ${s.unpriced}. Estimación incompleta.`
          : "Se usa el precio por unidad o kg. La estimación no se suma al valor al costo."}
      </p>
    </section>
  );
}
