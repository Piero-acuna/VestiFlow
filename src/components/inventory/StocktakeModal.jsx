// ─────────────────────────────────────────────────────────────────────────────
// src/components/inventory/StocktakeModal.jsx
// Conteo físico: la persona cuenta las prendas en el piso y escribe lo que
// contó; al aplicar, el stock se corrige en una sola operación atómica y las
// diferencias quedan en el historial como "Ajuste +/-" con nota "Conteo físico".
// Si una prenda cambió mientras se contaba (una venta, una compra), NO se pisa:
// vuelve como "conflicto" para recontarla (ver supabase/migrations/0037_stocktake.sql).
// ─────────────────────────────────────────────────────────────────────────────
import {validStock} from "../../utils/stockQuantity";
import { useState, useMemo, useRef } from "react";
import { X, ClipboardCheck, Search, Loader2, AlertTriangle, CheckCircle } from "lucide-react";
import { recordStocktake } from "../../services/firestoreService";
import { matchesGarmentSearch, variantLabel } from "../../utils/apparel";
import { logAndGetErrorMessage } from "../../utils/errors";

const MAX_ITEMS = 1000;
const MAX_VISIBLE = 300;   // filas dibujadas a la vez (el resto se alcanza filtrando)

export default function StocktakeModal({ companyId, userName, products, onClose }) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const inFlight=useRef(false);
  const [expected,setExpected]=useState({});
  const [counts, setCounts] = useState({});     // { [productId]: "12" } — vacío = no contada
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);

  const categories = useMemo(
    () => [...new Set(products.map(p => p.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, "es")),
    [products]
  );
  const rows = useMemo(
    () => products
      .filter(p => (!category || p.category === category) && matchesGarmentSearch(p, search))
      .sort((a, b) => (a.baseName || a.name).localeCompare(b.baseName || b.name, "es") || String(a.name).localeCompare(String(b.name), "es")),
    [products, search, category]
  );

  // Solo cuentan las prendas donde la persona escribió algo (las vacías no se tocan).
  const touched = products.filter(p => counts[p.id] !== undefined && counts[p.id] !== "");
  const invalid = touched.filter(p => !validStock(counts[p.id],p.unitType) || Number(counts[p.id])>1000000);
  const diffOf = (p) => Number(counts[p.id]) - Number(expected[p.id] ?? p.stock);
  const withDiff = touched.filter(p => !invalid.includes(p) && diffOf(p) !== 0);
  const totalPlus = withDiff.reduce((s, p) => s + Math.max(0, diffOf(p)), 0);
  const totalMinus = withDiff.reduce((s, p) => s + Math.max(0, -diffOf(p)), 0);

  const apply = async () => {
    if(inFlight.current) return;
    setError("");
    if (!touched.length) return setError("Escribe la cantidad contada de al menos una prenda.");
    if (invalid.length) return setError("Hay cantidades inválidas. Usa entre 0 y 1000000 unidades enteras o hasta tres decimales para peso.");
    if (touched.length > MAX_ITEMS) return setError(`Máximo ${MAX_ITEMS} prendas por conteo; filtra por categoría y cuenta por secciones.`);
    inFlight.current=true;
    setSaving(true);
    try {
      const res = await recordStocktake(companyId, {
        items: touched.map(p => ({ productId: p.id, expected: Number(expected[p.id] ?? p.stock), counted: Number(counts[p.id]) })),
        userName, note,
      });
      setResult(res);
      // Las aplicadas salen del conteo; las que dieron conflicto se quedan para recontar.
      const conflictIds = new Set((res.conflicts || []).map(c => c.productId));
      setExpected(Object.fromEntries((res.conflicts || []).map(c=>[c.productId,c.current])));
      setCounts(prev => Object.fromEntries(Object.entries(prev).filter(([id]) => conflictIds.has(id))));
    } catch (err) {
      setError(logAndGetErrorMessage(err, "Error al aplicar el conteo:", "No se pudo aplicar el conteo."));
    } finally {
      inFlight.current=false;
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={saving ? undefined : onClose} />
      <div className="relative z-10 w-full max-w-2xl bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl overflow-hidden" role="dialog" aria-label="Conteo físico">
        <div className="flex items-center justify-between p-5 border-b border-slate-700">
          <h3 className="font-bold text-white flex items-center gap-2"><ClipboardCheck size={16} className="text-amber-400" />Conteo físico de inventario</h3>
          <button onClick={onClose} disabled={saving} aria-label="Cerrar" className="p-2 hover:bg-slate-800 rounded-lg text-slate-400"><X size={18} /></button>
        </div>

        <div className="p-5 space-y-3 overflow-y-auto max-h-[72vh]">
          <p className="text-xs text-slate-400">Escribe cuántas prendas <strong>contaste</strong> de cada una. Las que dejes vacías no se tocan. Al aplicar, el stock queda igual a lo contado y la diferencia se registra como ajuste.</p>

          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
              <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Nombre, talla, color o SKU…"
                className="w-full pl-9 pr-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500" />
            </div>
            {categories.length > 0 && (
              <select value={category} onChange={e => setCategory(e.target.value)} aria-label="Categoría"
                className="px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 focus:outline-none focus:border-amber-500">
                <option value="">Todas las categorías</option>
                {categories.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            )}
          </div>

          <div className="border border-slate-700/60 rounded-xl overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-slate-800/70 text-slate-400">
                <tr>
                  <th className="text-left py-2 px-3 font-medium">Prenda</th>
                  <th className="text-right py-2 px-3 font-medium w-16">Sistema</th>
                  <th className="text-right py-2 px-3 font-medium w-24">Contado</th>
                  <th className="text-right py-2 px-3 font-medium w-16">Dif.</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && <tr><td colSpan={4} className="py-8 text-center text-slate-500">No hay prendas con ese filtro.</td></tr>}
                {rows.slice(0, MAX_VISIBLE).map(p => {
                  const raw = counts[p.id] ?? "";
                  const bad = invalid.includes(p);
                  const d = raw !== "" && !bad ? diffOf(p) : null;
                  return (
                    <tr key={p.id} className="border-t border-slate-800">
                      <td className="py-1.5 px-3">
                        <span className="text-slate-200">{p.baseName || p.name}</span>
                        {variantLabel(p) && <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded-md bg-slate-700/70 text-slate-300">{variantLabel(p)}</span>}
                        <span className="block text-[10px] font-mono text-slate-600">{p.sku}</span>
                      </td>
                      <td className="py-1.5 px-3 text-right font-mono text-slate-400">{Number(p.stock)}</td>
                      <td className="py-1.5 px-3 text-right">
                        <input type="number" min="0" step={p.unitType==="peso"?"0.001":"1"} inputMode={p.unitType==="peso"?"decimal":"numeric"} disabled={saving} value={raw} aria-label={`Contado ${p.name}`}
                          onChange={e => {
                            const value=e.target.value;
                            setExpected(prev=>({...prev,[p.id]:value==="" ? undefined : prev[p.id] ?? p.stock}));
                            setCounts(c => ({ ...c, [p.id]: value }));
                          }}
                          className={`w-20 px-2 py-1 bg-slate-800 border rounded text-right font-mono text-slate-200 focus:outline-none focus:border-amber-500 ${bad ? "border-red-500" : "border-slate-700"}`} />
                      </td>
                      <td className={`py-1.5 px-3 text-right font-mono font-bold ${d === null || d === 0 ? "text-slate-600" : d > 0 ? "text-emerald-400" : "text-red-400"}`}>
                        {d === null ? "—" : d > 0 ? `+${d}` : d}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {rows.length > MAX_VISIBLE && (
            <p className="text-[11px] text-amber-300/90">Mostrando {MAX_VISIBLE} de {rows.length} prendas: filtra por categoría o texto para contar por secciones. Lo que ya escribiste se conserva.</p>
          )}

          <input value={note} onChange={e => setNote(e.target.value)} maxLength={80} placeholder="Nota (opcional): ej. conteo de la sección polos"
            className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500" />

          <p className="text-xs text-slate-400">
            Contadas: <span className="font-mono text-slate-200">{touched.length}</span> ·
            con diferencia: <span className="font-mono text-slate-200">{withDiff.length}</span> ·
            sobran <span className="font-mono text-emerald-400">+{totalPlus}</span> · faltan <span className="font-mono text-red-400">-{totalMinus}</span>
          </p>

          {error && (
            <div role="alert" className="flex items-start gap-2 p-3 bg-red-500/10 border border-red-500/30 rounded-lg text-xs text-red-400">
              <AlertTriangle size={13} className="flex-shrink-0 mt-0.5" />{error}
            </div>
          )}
          {result && (
            <div role="status" className={`p-3 rounded-lg text-xs border ${result.conflicts?.length ? "bg-amber-500/10 border-amber-500/30 text-amber-300" : "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"}`}>
              <p className="flex items-center gap-2 font-semibold"><CheckCircle size={13} />Conteo aplicado: {result.adjusted} ajustada{result.adjusted === 1 ? "" : "s"}, {result.unchanged} sin diferencia (+{Number(result.units_plus)} / -{Number(result.units_minus)} unidades).</p>
              {result.conflicts?.length > 0 && (
                <p className="mt-1.5">Estas prendas <strong>cambiaron mientras contabas</strong> (ventas o compras) y no se tocaron; vuelve a contarlas: {result.conflicts.map(c => `${c.name} (viste ${c.expected}, ahora ${Number(c.current)})`).join("; ")}.</p>
              )}
            </div>
          )}
        </div>

        <div className="flex gap-3 p-5 border-t border-slate-700">
          <button onClick={onClose} disabled={saving} className="flex-1 py-2.5 border border-slate-600 text-slate-300 hover:bg-slate-800 rounded-xl text-sm font-semibold disabled:opacity-40">{result ? "Cerrar" : "Cancelar"}</button>
          <button onClick={apply} disabled={saving || touched.length === 0}
            className="flex-1 py-2.5 bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 disabled:text-slate-500 text-slate-900 rounded-xl text-sm font-bold flex items-center justify-center gap-2">
            {saving && <Loader2 size={15} className="animate-spin" />}Aplicar conteo
          </button>
        </div>
      </div>
    </div>
  );
}
