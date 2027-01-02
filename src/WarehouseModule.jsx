import { useHistoryPages } from "./hooks/useHistoryPages";
import {requireAdvanced} from "./services/advanced";
import GarmentExcel from "./components/GarmentExcel";
import { catalogRows } from "./utils/importApparel";
import { exportToExcel } from "./utils/exportExcel";
import WarehouseValues from "./components/WarehouseValues";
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
import { FileSpreadsheet, Download, Map, ArrowLeftRight, History, RefreshCw, Warehouse, Boxes, MapPin, PackageX } from "lucide-react";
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
function WarehouseHistory({companyId}) {
  const [filters,setFilters]=useState({garment:"",from:"",to:""});
  const update=(key,value)=>setFilters(prev=>({...prev,[key]:value}));
  const invalid=filters.from && filters.to && filters.from>filters.to;
  const {warehouse_movements:rows,more,loading,error,loadMore}=useHistoryPages(
    companyId,{...filters,source:"Almacén",period:"Personalizado"},!invalid,false
  );
  return <>
    <div className="rounded-xl border border-slate-700 bg-slate-800/50 p-4 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-semibold text-slate-100">Historial de almacén</h3>
        <button type="button" className="text-sm text-amber-400" onClick={()=>setFilters({garment:"",from:"",to:""})}>Este mes</button>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <label className="text-xs text-slate-300 col-span-2">Nombre de la prenda
          <input type="search" maxLength={100} value={filters.garment} onChange={e=>update("garment",e.target.value)}
            placeholder="Buscar en todos los meses" className="mt-1 block w-full rounded-lg bg-slate-900 p-2 text-sm"/>
        </label>
        {["from","to"].map(k=><label key={k} className="text-xs text-slate-300">{k==="from"?"Desde":"Hasta"}
          <input type="date" value={filters[k]} onChange={e=>update(k,e.target.value)} className="mt-1 block w-full min-w-0 rounded-lg bg-slate-900 p-2 text-sm"/>
        </label>)}
      </div>
      {invalid?<p role="alert" className="text-sm text-rose-300">Revisa el orden de las fechas.</p>:
        <p className="text-xs text-slate-400">Sin filtros se muestra el mes actual. Una fecha busca un día y dos fechas delimitan un periodo.</p>}
    </div>
    {!invalid && <HistorialTab movements={rows} loading={loading || error}/>}
    {loading && <p role="status">Cargando movimientos…</p>}
    {error && <p role="alert">No pudimos cargar los movimientos.</p>}
    {more && !loading && <button className="w-full py-3 text-amber-400" onClick={loadMore}>{error ? "Reintentar" : "Cargar movimientos anteriores"}</button>}
  </>;
}

export default function WarehouseModule({
  companyId, userName, storeProducts = [], canManage, canCreate = false, canViewFinance = false,
  locations = [], stock = [], warehouseProducts = [], loading,
}) {
  const { companyCurrency } = useAuth();
  const currencySymbol = companyCurrency.currencySymbol;
  const [showImport,setShowImport] = useState(false);
  const [exportError,setExportError] = useState(false);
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

  async function exportWarehouse() {
    setExportError(false);
    try {
      const data = catalogRows(warehouseProducts,{destination:"almacen",canViewFinance,stockByProduct,locations});
      await requireAdvanced(companyId);
      await exportToExcel(data,"VestiFlow_Almacen","Almacén");
    } catch { setExportError(true); }
  }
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
      <div className="flex flex-wrap items-center justify-end gap-2">
        {canManage && <button type="button" onClick={()=>setShowImport(true)} className="flex items-center gap-2 px-4 py-2.5 rounded-lg bg-amber-500 text-slate-950 font-bold text-sm"><FileSpreadsheet size={16}/>Importar Excel</button>}
        <button type="button" onClick={exportWarehouse} disabled={!warehouseProducts.length} className="flex items-center gap-2 px-4 py-2.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-200 font-semibold text-sm disabled:opacity-50"><Download size={16}/>Exportar almacén</button>
      </div>
      {exportError && <p role="alert" className="text-amber-300">No se pudo exportar el almacén. Intenta de nuevo.</p>}
      {showImport && canManage && <GarmentExcel destination="almacen" canViewFinance={canViewFinance} companyId={companyId} userName={userName}
        products={storeProducts} warehouseProducts={warehouseProducts} locations={locations} onClose={()=>setShowImport(false)} />}
      {/* Resumen — visible en cualquier pestaña de Almacén */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-slate-800/60 border border-slate-700/50 rounded-xl p-3 flex items-center gap-2.5">
          <div className="p-2 rounded-lg bg-blue-500/10 text-blue-400"><Warehouse size={16} /></div>
          <div className="min-w-0">
            <p className="text-[10px] text-slate-400 uppercase tracking-wider">{canViewFinance ? "Almacén al costo" : "Existencias"}</p>
            <p className="text-sm font-bold text-white break-words">{canViewFinance ? formatMoney(summary.value, currencySymbol) : "Acceso operativo"}</p>{canViewFinance && summary.missing>0 && <small className="text-amber-300">Valor parcial</small>}
          </div>
        </div>
        <div className="bg-slate-800/60 border border-slate-700/50 rounded-xl p-3 flex items-center gap-2.5">
          <div className="p-2 rounded-lg bg-amber-500/10 text-amber-400"><Boxes size={16} /></div>
          <div className="min-w-0">
            <p className="text-[10px] text-slate-400 uppercase tracking-wider">Productos</p>
            <p className="text-sm font-bold text-white break-words">{summary.total}</p>
          </div>
        </div>
        <div className="bg-slate-800/60 border border-slate-700/50 rounded-xl p-3 flex items-center gap-2.5">
          <div className="p-2 rounded-lg bg-emerald-500/10 text-emerald-400"><MapPin size={16} /></div>
          <div className="min-w-0">
            <p className="text-[10px] text-slate-400 uppercase tracking-wider">Ubicaciones</p>
            <p className="text-sm font-bold text-white break-words">{summary.locations}</p>
          </div>
        </div>
        <div className="bg-slate-800/60 border border-slate-700/50 rounded-xl p-3 flex items-center gap-2.5">
          <div className="p-2 rounded-lg bg-red-500/10 text-red-400"><PackageX size={16} /></div>
          <div className="min-w-0">
            <p className="text-[10px] text-slate-400 uppercase tracking-wider">Sin stock</p>
            <p className="text-sm font-bold text-white break-words">{summary.outCount}</p>
          </div>
        </div>
      </div>
      {canViewFinance && <WarehouseValues summary={summary} symbol={currencySymbol}/>}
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
        <ProductosTab canViewFinance={canViewFinance}
          warehouseProducts={warehouseProducts} stockByProduct={stockByProduct} locations={locations}
          userName={userName} companyId={companyId}
        />
      )}
      {wTab === "movimiento" && canManage && (
        <MovimientoTab canCreate={canCreate} canViewFinance={canViewFinance}
          locations={locations} warehouseProducts={warehouseProducts} storeProducts={storeProducts}
          companyId={companyId} userName={userName} stockByProduct={stockByProduct}
        />
      )}
      {wTab === "historial" && <WarehouseHistory companyId={companyId} />}
    </div>
  );
}

