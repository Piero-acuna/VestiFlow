// ─────────────────────────────────────────────────────────────────────────────
// src/WarehouseModule.jsx
// Módulo completo de Almacén: orquesta las 4 pestañas (Mapa, Mis Productos,
// Registrar Movimiento, Historial), cada una en su propio archivo bajo
// src/components/warehouse/. Este archivo solo se encarga de: cargar los
// datos en tiempo real (useWarehouseData), agrupar el stock por ubicación y
// por producto, y decidir qué pestaña mostrar — nada de lógica de formularios
// vive acá.
// ─────────────────────────────────────────────────────────────────────────────
import { useState, useMemo } from "react";
import { warehouseSummary } from "./utils/finance";
import { Map, ArrowLeftRight, History, RefreshCw, Warehouse, Boxes, MapPin, PackageX } from "lucide-react";
import MapaTab       from "./components/warehouse/MapaTab";
import ProductosTab  from "./components/warehouse/ProductosTab";
import MovimientoTab from "./components/warehouse/MovimientoTab";
import HistorialTab  from "./components/warehouse/HistorialTab";
import { useAuth } from "./contexts/AuthContext";
import { formatMoney } from "./utils/currency";

// `storeProducts` = catálogo de la TIENDA (colección "products"). El almacén
// solo lo usa como lista de destino posible en "Enviar a Tienda" — nunca para
// elegir qué hay en el almacén. El almacén tiene su propio catálogo
// (`warehouseProducts`) que se gestiona en la pestaña "Mis Productos".
//
// `locations`, `stock`, `movements`, `warehouseProducts` YA NO se cargan acá
// con useWarehouseData() — llegan como prop desde InventorySystem.jsx, que
// las carga una sola vez y las comparte con SuppliersModule.jsx y
// MovementsModule.jsx también (antes cada uno abría su propia suscripción
// independiente a exactamente los mismos datos de almacén).
export default function WarehouseModule({
  companyId, userName, storeProducts = [], canManage, canViewFinance = false,
  locations, stock, movements, warehouseProducts, loading,
}) {
  const { companyCurrency } = useAuth();
  const currencySymbol = companyCurrency.currencySymbol;
  const [wTab, setWTab] = useState("mapa"); // "mapa" | "productos" | "movimiento" | "historial"

  // Stock agrupado por ubicación
  const stockByLocation = useMemo(() => {
    const map = {};
    stock.forEach(s => {
      if (!map[s.locationId]) map[s.locationId] = [];
      map[s.locationId].push(s);
    });
    return map;
  }, [stock]);

  // Stock agrupado por producto (de almacén)
  const stockByProduct = useMemo(() => {
    const map = {};
    stock.forEach(s => {
      if (!map[s.productId]) map[s.productId] = [];
      map[s.productId].push(s);
    });
    return map;
  }, [stock]);

  const summary = useMemo(() => warehouseSummary(warehouseProducts, stockByProduct, locations),
    [warehouseProducts, stockByProduct, locations]);
  const INNER_TABS = [
    { id: "mapa", label: "Mapa del almacén", icon: <Map size={15}/> },
    { id: "productos", label: "Mis productos", icon: <Boxes size={15}/>, hide: !canManage },
    { id: "movimiento", label: "Registrar movimiento", icon: <ArrowLeftRight size={15}/>, hide: !canManage },
    { id: "historial", label: "Historial", icon: <History size={15}/> },
  ].filter(t => !t.hide);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <RefreshCw size={24} className="animate-spin text-amber-400" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <header className="vf-panel rounded-2xl p-4 flex gap-3 items-center">
        <Warehouse size={21} className="text-amber-400"/>
        <div><h2 className="font-bold text-lg">Almacén</h2>
          <p className="text-xs text-slate-300">Existencias y distribución por ubicación</p></div>
      </header>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          [canViewFinance ? "Almacén al costo" : "Con stock", canViewFinance ? formatMoney(summary.value,currencySymbol) : summary.total - summary.outCount,
            <Warehouse size={17} className="text-blue-400"/>, canViewFinance ? (summary.missing ? `Parcial · ${summary.missing} sin costo` : "Costo promedio") : "Productos disponibles"],
          ["Productos",summary.total,<Boxes size={17} className="text-amber-400"/>,"Catálogo de almacén"],
          ["Ubicaciones",summary.locations,<MapPin size={17} className="text-emerald-400"/>,`${summary.occupied} con existencias`],
          ["Sin stock",summary.outCount,<PackageX size={17} className="text-rose-400"/>,"Productos agotados"],
        ].map(([title,value,icon,caption]) =>
          <article key={title} className="vf-panel rounded-2xl p-3 sm:p-4">
            <div className="flex items-center justify-between gap-1 text-slate-300 text-xs font-medium">{title}{icon}</div>
            <p className="text-lg sm:text-xl font-bold tabular-nums my-1 break-words">{value}</p>
            <p className="text-xs text-slate-400">{caption}</p>
          </article>)}
      </div>
      {canViewFinance && <div className="vf-total">
        <div><h3 className="text-sm font-bold">Valor a precio de referencia</h3>
          <p className="text-xs text-slate-300">{summary.unpriced ? `Parcial · ${summary.unpriced} sin precio` : "Según los precios registrados en almacén"}</p></div>
        <strong className="text-amber-300 text-lg tabular-nums">{formatMoney(summary.reference,currencySymbol)}</strong>
      </div>}

      {/* Inner tabs */}
      <div className="vf-wh-tabs flex w-full max-w-full sm:w-fit gap-1 bg-slate-800/60 p-1 rounded-xl border border-slate-700/50 overflow-x-auto">
        {INNER_TABS.map(t => (
          <button key={t.id} aria-pressed={wTab === t.id} onClick={() => setWTab(t.id)}
            className={`flex items-center justify-center gap-2 flex-1 sm:flex-none px-3 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-medium whitespace-nowrap transition-all ${wTab === t.id ? "bg-amber-500 text-slate-900" : "text-slate-400 hover:text-slate-200"}`}>
            {t.icon}{t.label}
          </button>
        ))}
      </div>

      {wTab === "mapa" && (
        <MapaTab canViewFinance={canViewFinance}
          locations={locations} stockByLocation={stockByLocation} stockByProduct={stockByProduct}
          warehouseProducts={warehouseProducts} canManage={canManage} companyId={companyId}
        />
      )}
      {wTab === "productos" && canManage && (
        <ProductosTab
          warehouseProducts={warehouseProducts} stockByProduct={stockByProduct} locations={locations}
          userName={userName} companyId={companyId}
        />
      )}
      {wTab === "movimiento" && canManage && (
        <MovimientoTab
          locations={locations} warehouseProducts={warehouseProducts} storeProducts={storeProducts}
          companyId={companyId} userName={userName} stockByProduct={stockByProduct}
        />
      )}
      {wTab === "historial" && <HistorialTab movements={movements} />}
    </div>
  );
}

