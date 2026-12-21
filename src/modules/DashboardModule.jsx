// ─────────────────────────────────────────────────────────────────────────────
// src/modules/DashboardModule.jsx
// Módulo 0 — Inicio: resumen de un vistazo de los 4 módulos (Inventario,
// Movimientos, Almacén, Proveedores). No tiene datos propios: solo agrega y
// muestra en un solo lugar lo que ya vive en cada módulo, para que el Dueño
// (o un empleado con varios permisos) no tenga que entrar a cada pestaña por
// separado para saber "¿cómo está el negocio hoy?".
//
// Cada sección respeta los MISMOS permisos que su módulo original — un
// empleado que no puede ver Almacén tampoco ve la sección de Almacén aquí,
// y los montos en soles (S/) solo se muestran si tiene "ver_metricas_financieras".
// ─────────────────────────────────────────────────────────────────────────────
import { useMemo } from "react";
import {
  LayoutDashboard, Package, Warehouse, Truck, BarChart2, AlertTriangle,
  CheckCircle2, TrendingUp, TrendingDown, Clock, ArrowRight, Wallet,
  Boxes, ShoppingCart, PackageX, Loader2, Trophy, ArrowDownCircle,
} from "lucide-react";
import { useDashboardTransactionsSummary } from "../hooks/useDashboardSummary";
import { useAuth } from "../contexts/AuthContext";
import { formatMoney } from "../utils/currency";
import { calcInventoryValue, warehouseSummary } from "../utils/finance";
import { buildSmartAlerts } from "../utils/smartAlerts";

export default function DashboardModule({
  companyId, userName, companyName, perms, onNavigate,
  products, loadingProducts: loadingProd, suppliers, loadingSuppliers: loadingSup,
  supplierSales, loadingSupplierSales: loadingSS,
  locations = [], warehouseStock = [], warehouseProducts = [], loadingWarehouse: loadingWh,
  assortedLots = [],
}) {
  // Símbolo de moneda de la empresa (S/ para Perú, $ para el resto — ver
  // countryConfig.js). `money` reemplaza al viejo `S/ ${...}` fijo.
  const { companyCurrency } = useAuth();
  const money = (n) => formatMoney(n, companyCurrency.currencySymbol);
  // ── Datos de Inventario (tienda) y Movimientos ─────────────────────────────
  // "products", "suppliers" y "supplierSales" YA NO se suscriben acá —
  // llegan como prop desde InventorySystem.jsx, que los carga una sola vez
  // y los comparte con Inventario/Movimientos/Proveedores también (antes
  // cada módulo abría su propia suscripción independiente a los mismos
  // datos).
  // "transactions" ya NO se descarga completa acá — antes esto bajaba la
  // tabla ENTERA de la empresa (creciente sin límite) solo para sacar 3
  // cositas chicas: ventas/compras de hoy, los últimos 5 movimientos, y un
  // ranking agregado por producto. Ahora esas 3 cosas las calcula la base
  // de datos directamente (ver dashboard_transactions_summary() en
  // 0014_dashboard_summary_and_indexes.sql) y acá solo llega el resultado
  // ya resumido — mucho menos que bajar el historial completo, y no crece
  // con el tiempo aunque la empresa acumule miles de ventas. (Compárese
  // con MovementsModule.jsx / SuppliersModule.jsx, que sí necesitan las
  // FILAS individuales de transactions para sus propias pantallas, y por
  // eso siguen usando useCollection normal.)
  const [txSummary, loadingTx, txError, retrySummary] = useDashboardTransactionsSummary(companyId);

  // "locations", "warehouseStock" y "warehouseProducts" YA NO se suscriben
  // acá — llegan como prop desde InventorySystem.jsx (useWarehouseData),
  // que ya las carga UNA sola vez y las comparte con WarehouseModule/
  // SuppliersModule/MovementsModule. Antes el Dashboard abría su PROPIA
  // suscripción independiente a esas 3 mismas tablas (subscribeToWarehouse-
  // Products/Stock/Locations) — es decir, mientras el Dashboard estaba
  // abierto había DOS juegos de canales de Realtime + dos descargas
  // duplicadas de los mismos datos al mismo tiempo. Esto era la fuga de
  // conexiones más concreta que encontramos en la auditoría: en el plan
  // Free de Supabase el límite de conexiones de Realtime simultáneas es
  // justo el tipo de recurso que este duplicado quemaba de más por cada
  // pestaña con el Dashboard abierto.

  const stockByProduct = useMemo(() => {
    const map = {};
    warehouseStock.forEach(s => {
      if (!map[s.productId]) map[s.productId] = [];
      map[s.productId].push(s);
    });
    return map;
  }, [warehouseStock]);

  // ── Inventario (tienda) ─────────────────────────────────────────────────────
  const inv = useMemo(() => {
    const lowStock  = products.filter(p => p.status === "Stock Bajo").length;
    const outStock  = products.filter(p => p.status === "Agotado").length;
    const value     = calcInventoryValue(products);
    return { missing: products.filter(p => p.stock > 0 && !(p.cost > 0)).length, total: products.length, lowStock, outStock, value };
  }, [products]);

  // ── Almacén ─────────────────────────────────────────────────────────────────
  const wh = useMemo(() => warehouseSummary(warehouseProducts, stockByProduct, locations),
    [warehouseProducts, stockByProduct, locations]);

  // ── Ranking de productos más y menos vendidos (histórico, todas las ventas) ─
  // Se agrupa por SKU (no por nombre) por si dos productos comparten nombre.
  // El ranking de "menos vendidos" solo toma productos que SÍ tuvieron
  // alguna venta, y nunca repite un producto que ya salió en "más vendidos"
  // (importante en catálogos chicos, donde ambos rankings podrían pisarse).
  const topProducts = useMemo(() => {
    // Antes: transactions.forEach(...) sobre TODAS las filas del historial.
    // Ahora: txSummary.topProductsAgg ya viene UN renglón por producto (con
    // el qty ya sumado) desde dashboard_transactions_summary() — la misma
    // lógica de ranking de siempre, solo que ordenando muchas menos filas.
    const ranked = [...(txSummary.topProductsAgg || [])].filter(p => p.qty > 0).sort((a, b) => b.qty - a.qty);
    const n = ranked.length;
    const mostList = ranked.slice(0, Math.min(7, n));
    const leastCount = Math.min(7, Math.max(0, n - mostList.length));
    // .reverse() para que el #1 de "menos vendidos" sea el que tiene menos unidades.
    const leastList = leastCount > 0 ? ranked.slice(n - leastCount).reverse() : [];
    return { mostList, leastList };
  }, [txSummary.topProductsAgg]);

  // ── Movimientos (ventas / compras de hoy) ───────────────────────────────────
  const mv = useMemo(() => ({
    salesCount:     txSummary.salesToday.count,
    salesTotal:     txSummary.salesToday.total,
    purchasesCount: txSummary.purchasesToday.count,
    purchasesTotal: txSummary.purchasesToday.total,
    recent: txSummary.recent,
  }), [txSummary]);

  // ── Proveedores ──────────────────────────────────────────────────────────────
  const sup = useMemo(() => ({
    total:    suppliers.length,
    active:   suppliers.filter(s => s.status === "Activo").length,
    pending:  supplierSales.filter(s => s.status === "Pendiente").length,
  }), [suppliers, supplierSales]);


  const loading =
    (perms.verInventario || perms.registrarVentas || perms.registrarCompras) && (loadingProd || loadingTx) ||
    perms.verAlmacen && loadingWh ||
    perms.verProveedores && (loadingSup || loadingSS);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 size={24} className="animate-spin text-amber-400" />
      </div>
    );
  }

  // ── Alertas inteligentes (tienda / almacén / proveedores): misma fuente que el
  // aviso del encabezado (utils/smartAlerts.js).
  const alerts = buildSmartAlerts({ perms, products, warehouseProducts, warehouseStock, supplierSales, assortedLots });
  const ALERT_ICONS = { lots: Boxes, out: PackageX, low: AlertTriangle, wh: Boxes, ss: Clock };

  const toneCls = {
    red:   "bg-red-500/10 border-red-500/30 text-red-400 hover:bg-red-500/20",
    amber: "bg-amber-500/10 border-amber-500/30 text-amber-400 hover:bg-amber-500/20",
    sky:   "bg-sky-500/10 border-sky-500/30 text-sky-400 hover:bg-sky-500/20",
  };

  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Buenos días" : hour < 19 ? "Buenas tardes" : "Buenas noches";

  return (
    <div className="space-y-5">
      {/* Saludo */}
      <div className="vf-panel rounded-2xl p-4 sm:p-5 flex items-center gap-3">
        <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center flex-shrink-0">
          <LayoutDashboard size={16} className="text-amber-400" />
        </div>
        <div className="min-w-0">
          <h2 className="text-base sm:text-lg font-bold text-white truncate">{greeting}, {userName.split(" ")[0]}</h2>
          <p className="text-xs text-slate-300">{companyName} · {new Date().toLocaleDateString("es-PE", { timeZone:"America/Lima", weekday: "long", day: "numeric", month: "long" })}</p>
        </div>
      </div>

      {txError && (perms.registrarVentas || perms.registrarCompras) && <div role="alert" className="vf-panel rounded-xl p-4 text-amber-300">
        No se pudo cargar el resumen de movimientos. <button className="underline" onClick={retrySummary}>Reintentar</button>
      </div>}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
        {!txError && (perms.registrarVentas) && (
          <KpiCard icon={<TrendingUp size={16} />} color="emerald" label="Ventas netas de hoy"
            value={perms.verMetricas ? money(mv.salesTotal) : String(mv.salesCount)}
            sub={perms.verMetricas ? `${mv.salesCount} venta${mv.salesCount === 1 ? "" : "s"}` : "registradas hoy"} />
        )}
        {!txError && (perms.registrarCompras) && (
          <KpiCard icon={<TrendingDown size={16} />} color="sky" label="Compras de hoy"
            value={perms.verMetricas ? money(mv.purchasesTotal) : String(mv.purchasesCount)}
            sub={perms.verMetricas ? `${mv.purchasesCount} compra${mv.purchasesCount === 1 ? "" : "s"}` : "registradas hoy"} />
        )}
        {perms.verInventario && perms.verMetricas && (
          <KpiCard icon={<Wallet size={16} />} color="amber" label="Valor de inventario" value={money(inv.value)} sub={inv.missing ? `Parcial · ${inv.missing} sin costo` : "Tienda · Al costo promedio"} />
        )}
        {perms.verAlmacen && perms.verMetricas && (
          <KpiCard icon={<Warehouse size={16} />} color="blue" label="Almacén al costo" value={money(wh.value)} sub={wh.missing ? `Parcial · ${wh.missing} sin costo` : "Al costo promedio"} />
        )}
      </div>

      {!txError && perms.registrarVentas && perms.verMetricas && txSummary.salesToday.gross != null && (
        <section className="vf-panel rounded-xl p-4">
          <h3 className="font-bold mb-3">Ventas de hoy · hora de Perú</h3>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <MiniStat label="Ventas tras descuentos" value={money(txSummary.salesToday.gross)} />
            <MiniStat label="Descuentos aplicados" value={money(txSummary.salesToday.discounts)} />
            <MiniStat label="Devoluciones" value={money(txSummary.salesToday.returns)} />
            <MiniStat label="Ganancia bruta estimada" value={txSummary.profit == null ? "Costos incompletos" : money(txSummary.profit)} />
          </div>
        </section>
      )}
      {perms.verInventario && perms.verAlmacen && perms.verMetricas && (
        <div className="vf-total">
          <div className="flex gap-3 items-center">
            <Boxes className="text-amber-400 shrink-0" size={23}/>
            <div><h3 className="text-sm font-semibold text-white">Total de inventario y almacén</h3>
              <p className="text-xs text-slate-300">{inv.missing + wh.missing
                ? `Valor parcial · ${inv.missing + wh.missing} registros sin costo`
                : "Existencias valorizadas al costo promedio"}</p></div>
          </div>
          <strong className="text-xl sm:text-2xl text-amber-300 tabular-nums break-all">{money(inv.value + wh.value)}</strong>
        </div>
      )}

      {/* ── Alertas ── */}
      <div className="bg-slate-800/60 border border-slate-700/50 rounded-xl p-4 sm:p-5">
        <h3 className="text-sm font-semibold text-white mb-3 flex items-center gap-2">
          <AlertTriangle size={14} className="text-amber-400" />Alertas
        </h3>
        {alerts.length === 0 ? (
          <div className="flex items-center gap-2 text-sm text-emerald-400">
            <CheckCircle2 size={16} />Todo en orden — sin alertas pendientes.
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {alerts.map((a) => { const AlertIcon = ALERT_ICONS[a.kind] || AlertTriangle; return (
              <button key={a.id} onClick={() => onNavigate(a.nav)}
                className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg border text-xs sm:text-sm font-medium transition-colors text-left ${toneCls[a.tone]}`}>
                <span className="flex items-center gap-2"><AlertIcon size={14} />{a.label}</span>
                <ArrowRight size={14} className="flex-shrink-0" />
              </button>
            ); })}
          </div>
        )}
      </div>

      {/* ── Resumen por módulo ── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
        {perms.verInventario && (
          <ModuleCard title="Inventario" icon={<Package size={16} />} onOpen={() => onNavigate("inventory")}>
            <MiniStat label="Productos" value={inv.total} />
            <MiniStat label="Stock bajo" value={inv.lowStock} color={inv.lowStock > 0 ? "text-amber-400" : undefined} />
            <MiniStat label="Agotados" value={inv.outStock} color={inv.outStock > 0 ? "text-red-400" : undefined} />
          </ModuleCard>
        )}
        {!txError && (perms.registrarVentas || perms.registrarCompras) && (
          <ModuleCard title="Movimientos" icon={<BarChart2 size={16} />} onOpen={() => onNavigate("movements")}>
            <MiniStat label="Ventas hoy" value={mv.salesCount} />
            <MiniStat label="Compras hoy" value={mv.purchasesCount} />
            {perms.verMetricas && <MiniStat label="Ingresos hoy" value={money(mv.salesTotal)} small />}
          </ModuleCard>
        )}
        {perms.verAlmacen && (
          <ModuleCard title="Almacén" icon={<Warehouse size={16} />} onOpen={() => onNavigate("warehouse")}>
            <MiniStat label="Ubicaciones" value={wh.locations} />
            <MiniStat label="Productos" value={wh.total} />
            <MiniStat label="Sin stock" value={wh.outCount} color={wh.outCount > 0 ? "text-amber-400" : undefined} />
          </ModuleCard>
        )}
        {perms.verProveedores && (
          <ModuleCard title="Proveedores" icon={<Truck size={16} />} onOpen={() => onNavigate("suppliers")}>
            <MiniStat label="Activos" value={sup.active} />
            <MiniStat label="Total" value={sup.total} />
            <MiniStat label="Pendientes" value={sup.pending} color={sup.pending > 0 ? "text-sky-400" : undefined} />
          </ModuleCard>
        )}
      </div>

      {/* ── Ranking de productos más y menos vendidos ── */}
      {perms.registrarVentas && topProducts.mostList.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 sm:gap-4">
          <RankList
            title="Más vendidos" icon={<Trophy size={14} />} tone="emerald"
            items={topProducts.mostList} maxQty={topProducts.mostList[0]?.qty || 1}
          />
          {topProducts.leastList.length > 0 && (
            <RankList
              title="Menos vendidos" icon={<ArrowDownCircle size={14} />} tone="slate"
              items={topProducts.leastList} maxQty={topProducts.mostList[0]?.qty || 1}
            />
          )}
        </div>
      )}

      {/* ── Últimos movimientos ── */}
      {!txError && (perms.registrarVentas || perms.registrarCompras) && mv.recent.length > 0 && (
        <div className="bg-slate-800/60 border border-slate-700/50 rounded-xl p-4 sm:p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2"><ShoppingCart size={14} className="text-amber-400" />Últimos movimientos</h3>
            <button onClick={() => onNavigate("movements")} className="text-xs text-amber-400 hover:text-amber-300 flex items-center gap-1">Ver todo<ArrowRight size={12} /></button>
          </div>
          <div className="space-y-1.5">
            {mv.recent.map((t, i) => {
              const isSale = t.type === "venta";
              const isReturn = t.type === "devolucion_cliente";
              if ((isSale || isReturn) && !perms.registrarVentas) return null;
              if (!isSale && !isReturn && !perms.registrarCompras) return null;
              const dot = isSale ? "bg-emerald-400" : isReturn ? "bg-orange-400" : "bg-sky-400";
              const tone = isSale ? "text-emerald-400" : isReturn ? "text-orange-300" : "text-sky-400";
              return (
                <div key={t.id || i} className="flex items-center justify-between gap-3 py-2 px-1 border-b border-slate-700/40 last:border-0 text-xs sm:text-sm">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${dot}`} />
                    <span className="text-slate-300 truncate">{t.product}</span>
                    <span className="text-slate-600 hidden sm:inline">·</span>
                    <span className="text-slate-500 hidden sm:inline">{isSale ? "Venta" : isReturn ? "Devolución" : "Compra"}</span>
                  </div>
                  <div className="flex items-center gap-3 flex-shrink-0">
                    {perms.verMetricas && <span className={`font-mono font-semibold ${tone}`}>{isReturn ? "- " : ""}{money(t.total)}</span>}
                    <span className="text-slate-600 font-mono text-[11px]">{t.date}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Piezas reutilizables ──────────────────────────────────────────────────────
const COLOR_CLS = {
  emerald: "text-emerald-400 bg-emerald-500/10",
  sky:     "text-sky-400 bg-sky-500/10",
  amber:   "text-amber-400 bg-amber-500/10",
  blue:    "text-blue-400 bg-blue-500/10",
};

function KpiCard({ icon, color, label, value, sub }) {
  return (
    <div className="vf-panel rounded-2xl p-3 sm:p-4">
      <div className={`inline-flex items-center justify-center w-7 h-7 sm:w-8 sm:h-8 rounded-lg mb-2 ${COLOR_CLS[color]}`}>{icon}</div>
      <div className="text-lg sm:text-xl font-bold text-white tabular-nums break-words">{value}</div>
      <div className="text-[11px] sm:text-xs text-slate-400">{label}</div>
      <div className="text-[11px] text-slate-400 mt-1">{sub}</div>
    </div>
  );
}

function ModuleCard({ title, icon, onOpen, children }) {
  return (
    <div className="bg-slate-800/60 border border-slate-700/50 rounded-xl p-4 flex flex-col">
      <div className="flex items-center justify-between mb-3">
        <h4 className="text-sm font-bold text-white flex items-center gap-2"><span className="text-amber-400">{icon}</span>{title}</h4>
      </div>
      <div className="flex-1 grid grid-cols-3 gap-2 mb-3">
        {children}
      </div>
      <button onClick={onOpen}
        className="flex items-center justify-center gap-1.5 py-2 text-xs font-semibold text-amber-400 border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 rounded-lg transition-colors">
        Ver módulo <ArrowRight size={12} />
      </button>
    </div>
  );
}

function MiniStat({ label, value, color, small }) {
  return (
    <div className="text-center">
      <div className={`font-bold font-mono ${small ? "text-xs" : "text-base"} ${color || "text-slate-200"}`}>{value}</div>
      <div className="text-[10px] text-slate-500 truncate">{label}</div>
    </div>
  );
}

const RANK_TONE = {
  emerald: { icon: "text-emerald-400", bar: "bg-emerald-500", badge: "bg-emerald-500/15 text-emerald-400" },
  slate:   { icon: "text-slate-400",   bar: "bg-slate-500",   badge: "bg-slate-700 text-slate-300" },
};

// Lista tipo "leaderboard": hasta 7 productos con una barra proporcional a
// sus unidades vendidas, todas escaladas contra la MISMA referencia
// (maxQty = el producto #1 de "más vendidos"), para que al comparar ambas
// listas lado a lado se note visualmente qué tan chica es la diferencia.
function RankList({ title, icon, tone, items, maxQty }) {
  const t = RANK_TONE[tone];
  return (
    <div className="bg-slate-800/60 border border-slate-700/50 rounded-xl p-4 sm:p-5">
      <h3 className="text-sm font-semibold text-white mb-3 flex items-center gap-2">
        <span className={t.icon}>{icon}</span>{title}
      </h3>
      <div className="space-y-2.5">
        {items.map((p, i) => (
          <div key={p.name + i} className="flex items-center gap-2.5">
            <span className={`w-5 h-5 rounded-md flex items-center justify-center text-[10px] font-bold flex-shrink-0 ${t.badge}`}>{i + 1}</span>
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="text-xs text-slate-300 truncate">{p.name}</span>
                <span className="text-xs font-mono font-semibold text-slate-200 flex-shrink-0">{p.qty}</span>
              </div>
              <div className="h-1.5 bg-slate-700/50 rounded-full overflow-hidden">
                <div className={`h-full rounded-full ${t.bar}`} style={{ width: `${Math.max(4, (p.qty / maxQty) * 100)}%` }} />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
