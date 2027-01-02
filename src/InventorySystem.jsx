import {useRef} from "react";
import HistoryReminder from "./components/HistoryReminder";
import { temporarySession } from "./lib/cashSession";
import {PlanContext} from "./components/planContext";
import {Upgrade} from "./components/PlanDetails";
import {planAt,restockWarning} from "./config/pricing";
// ─────────────────────────────────────────────────────────────────────────────
// src/InventorySystem.jsx  –  Vestiflow v4.1
//
// Punto de entrada del sistema una vez autenticado: header, pestañas visibles
// según permisos, panel de equipo/facturación (RolePanel) y el módulo activo.
//
// Los 4 módulos de contenido (Inventario, Movimientos, Almacén, Proveedores)
// y las piezas compartidas (código de barras, historial, hook de colección)
// viven en archivos separados bajo src/modules/, src/components/ y
// src/hooks/ — este archivo se mantuvo como un monolito de ~2900 líneas
// hasta la refactorización; dividirlo hizo mucho más fácil navegar el
// proyecto y reduce el riesgo de conflictos de merge entre módulos.
// ─────────────────────────────────────────────────────────────────────────────
import ModuleNav from "./components/ModuleNav";
import {useOperations} from "./ops/core";
import {Tags,CalendarClock,ShieldCheck} from "lucide-react";
import "./ops/style.css";
import { LegalFooter } from "./components/legal/LegalLayout";
import { useState, useEffect, useMemo, lazy, Suspense } from "react";
import {
  AlertTriangle, LogOut, Loader2,
} from "lucide-react";
import { useAuth } from "./contexts/AuthContext";
import {
  subscribeToEmployees, updateUserPermissions, setEmployeeActive,
  subscribeToSubscription, subscribeToCompany, updateCompanyBilling,
} from "./services/firestoreService";
import PanelPage, { PanelButton, RoleBadge } from "./components/RolePanel";
import { hasPermission, canSeeTab, TAB_DEFS } from "./config/permissions";
import { useCollection } from "./hooks/useCollection";
import { useWarehouseData } from "./hooks/useWarehouseData";
import AlertsMenu from "./components/shared/AlertsMenu";
import BrandLogo from "./components/shared/BrandLogo";
import { buildSmartAlerts } from "./utils/smartAlerts";
import PaywallScreen from "./components/PaywallScreen";
import TrialBanner   from "./components/TrialBanner";
import { logError } from "./utils/logger";

// Cada módulo (y sus dependencias pesadas como jsPDF/html2canvas, que solo
// usan Movimientos y Proveedores para las facturas) se carga bajo demanda,
// solo cuando el usuario abre esa pestaña — en vez de venir todos juntos en
// el bundle inicial. Esto es lo que reduce el aviso de Vite de "bloque de
// más de 500 kB": antes TODO el código de los 5 módulos se descargaba antes
// de poder ver siquiera el login.
const Business = lazy(()=>import("./ops/Business"));
const DashboardModule = lazy(() => import("./modules/DashboardModule"));
const InventoryModule  = lazy(() => import("./modules/InventoryModule"));
const MovementsModule  = lazy(() => import("./modules/MovementsModule"));
const SuppliersModule  = lazy(() => import("./modules/SuppliersModule"));
const WarehouseModule  = lazy(() => import("./WarehouseModule"));

// ══════════════════════════════════════════════════════════════════════════════
// ROOT — Vestiflow
// ══════════════════════════════════════════════════════════════════════════════
// Loader liviano mientras se descarga el chunk del módulo elegido.
function ModuleLoader() {
  return (
    <div role="status" className="flex items-center gap-3 justify-center py-24"><span className="text-sm text-slate-300">Cargando…</span>
      <Loader2 size={24} className="animate-spin text-amber-400" />
    </div>
  );
}

export default function InventoryApp() {
  const { currentUser, userProfile: rawProfile, companyName, logout, registerEmployee, updatePhone } = useAuth();
  const companyId = rawProfile?.companyId;
  const [subscription, setSubscription] = useState(undefined);
  useEffect(() => {
    if (!companyId) return;
    return subscribeToSubscription(companyId, setSubscription);
  }, [companyId]);

  const subLoading = !!companyId && subscription === undefined;
  // El linter del proyecto marca Date.now() como "función impura" en el
  // cuerpo del componente (react-hooks/purity) — new Date().getTime() es
  // equivalente y es el patrón que ya usa el resto de la app (ver
  // DashboardModule.jsx), así que seguimos esa misma convención acá.
  const now = new Date().getTime();
  const trialEndsAt = subscription?.trialEndsAt ? new Date(subscription.trialEndsAt).getTime() : null;
  const paidUntil   = subscription?.paidUntil   ? new Date(subscription.paidUntil).getTime()   : null;

  const isBlocked = !subLoading && (
    !subscription ||
    (subscription.status === "trial"  && (!trialEndsAt || trialEndsAt <= now)) ||
    (subscription.status === "active" && (!paidUntil   || paidUntil   <= now)) ||
    (subscription.status !== "trial" && subscription.status !== "active")
  );
  const blockReason = subscription?.status === "active" ? "expired" : "trial";
  const trialDaysLeft = (subscription?.status === "trial" && trialEndsAt && trialEndsAt > now)
    ? Math.ceil((trialEndsAt - now) / 86400000)
    : null;

  const plan=planAt(subscription,now);
  const [,refreshTime]=useState(0);
  const boundary=plan.pending[0]?.at;
  useEffect(()=>{
    const next=Date.parse(boundary)|| (subscription?.status==="trial"?trialEndsAt:paidUntil);
    if(!next || next<=now) return;
    const tick=()=>refreshTime(t=>t+1);
    const timer=setTimeout(tick,Math.min(next-now+100,86400000));
    window.addEventListener("focus",tick);
    return ()=>{ clearTimeout(timer);window.removeEventListener("focus",tick); };
  },[boundary,paidUntil,trialEndsAt,subscription,now]);
  const userProfile=useMemo(()=>plan.advanced || rawProfile?.role==="owner"?rawProfile:{...rawProfile,permissions:{
    ver_inventario:rawProfile?.permissions?.ver_inventario===true,registrar_ventas:rawProfile?.permissions?.registrar_ventas===true}},[plan.advanced,rawProfile]);

  const userName  = userProfile?.name || currentUser?.email || "Usuario";
  const isOwner   = userProfile?.role === "owner";
  const canManage = isOwner; // solo el Dueño registra/gestiona empleados

  // ── Permisos del usuario actual: definen qué pestañas y botones ve ────────
  const visibleTabs = ["dashboard", "inventory", "movements", "warehouse", "suppliers"]
    .filter(id => canSeeTab(userProfile, id))
    .map(id => ({ id, ...TAB_DEFS[id] }));

  const perms = useMemo(() => {
  const values = {
    verInventario:        hasPermission(userProfile, "ver_inventario"),
    crearProductos:       hasPermission(userProfile, "crear_productos"),
    editarProductos:      hasPermission(userProfile, "editar_productos"),
    registrarVentas:      hasPermission(userProfile, "registrar_ventas"),
    registrarCompras:     hasPermission(userProfile, "registrar_compras"),
    verAlmacen:           hasPermission(userProfile, "ver_almacen"),
    gestionarAlmacen:     hasPermission(userProfile, "gestionar_almacen"),
    verProveedores:       hasPermission(userProfile, "ver_proveedores"),
    gestionarProveedores: hasPermission(userProfile, "gestionar_proveedores"),
    verMetricas:          hasPermission(userProfile, "ver_metricas_financieras"),
    eliminarRegistros:    hasPermission(userProfile, "eliminar_registros"),
  };


  if(!plan.advanced) Object.assign(values,{verAlmacen:false,gestionarAlmacen:false,verProveedores:false,gestionarProveedores:false});
  return values;
  }, [userProfile,plan.advanced]);
  const ctx=useOperations(companyId);
  const extra=[
    ["promo","Promociones",<Tags size={16}/>,isOwner],
    ["holds","Reservas",<CalendarClock size={16}/>,perms.registrarVentas],
    ["admin","Administración SaaS",<ShieldCheck size={16}/>,ctx.admin],
  ].filter(x=>x[3]).map(([id,label,icon])=>({id,label,icon}));
  visibleTabs.push(...extra);
  const [requestedTab, setRequestedTab] = useState(visibleTabs[0]?.id || "inventory");
  const [reservation, setReservation] = useState(null);
  function setActiveTab(tab) {
    setReservation(null);
    setRequestedTab(tab);
  }
  function navigateFromBusiness(tab, holdId) {
    setReservation(holdId ? { companyId, holdId } : null);
    setRequestedTab(tab);
  }
  // "app" = módulos (Inicio, Inventario…) · "panel" = página Panel (Mis Datos, Equipo…)
  const [view, setView] = useState("app");
  // Si cambian los permisos (o el usuario) y la pestaña activa ya no está
  // permitida, saltamos a la primera pestaña que sí puede ver.
  const activeTab = visibleTabs.some(t => t.id === requestedTab) ? requestedTab : visibleTabs[0]?.id;

  const refreshOperations = ctx.reload;
  const loadedOperations = useRef(null);
  useEffect(() => {
    // Una sola carga al iniciar. También consulta al entrar en módulos que usan operaciones.
    const key = JSON.stringify([companyId,plan.tier]);
    if (loadedOperations.current === key && !["holds","inventory","movements","promo","admin"].includes(activeTab)) return;
    const timer = setTimeout(() => {
      loadedOperations.current = key;
      void refreshOperations();
    }, 0);
    return () => clearTimeout(timer);
  }, [companyId, activeTab, refreshOperations, plan.tier]);

  async function handleRegisterEmployee({ name, email, password, permissions }) {
    try {
      await registerEmployee(email, password, name, permissions);
    } catch (err) {
      logError("Error al registrar empleado:", err);
      throw err;
    }
  }
  async function handleChangePermissions(uid, permissions) {
    try {
      await updateUserPermissions(companyId, uid, permissions);
    } catch (err) {
      logError("Error al cambiar permisos del empleado:", err);
      throw err;
    }
  }
  async function handleToggleActive(uid, active) {
    try {
      await setEmployeeActive(companyId, uid, active);
    } catch (err) {
      logError("Error al activar/desactivar empleado:", err);
      throw err;
    }
  }

  // ── Estado de prueba gratis / pago ──────────────────────────────────────
  // `subscription === undefined` = todavía cargando. `null` = no existe el
  // documento (no debería pasar en una empresa creada normalmente, pero si
  // pasa, se trata como bloqueado — mejor fallar cerrado que dejar pasar).
  const [billingState,setBillingState]=useState(null);
  useEffect(()=>{
    if(!companyId)return;
    return subscribeToCompany(companyId,company=>setBillingState({id:companyId,billing:company?.billing??null}));
  },[companyId]);
  const billingReady=!!companyId && billingState?.id===companyId;
  const billing=billingReady?billingState.billing:null;
  // "products" y "suppliers" se cargan UNA sola vez acá (InventorySystem
  // ya los necesitaba para el indicador de stock bajo del header) y se
  // pasan como prop a Dashboard e Inventario en vez de que cada uno abra su
  // propia suscripción — antes "products" se descargaba y suscribía 4
  // veces por separado (acá, en Dashboard, en Inventario y en Movimientos)
  // para exactamente los mismos datos.
  const advancedId = plan.advanced && !isBlocked ? companyId : null;
  const accessScope = plan.tier + ":" + perms.verMetricas;
  const [products, loadingProducts]   = useCollection(isBlocked ? null : companyId, "products", "name", null, accessScope);
  const [suppliers, loadingSuppliers] = useCollection(advancedId, "suppliers", "name", null, accessScope);
  // "supplierSales" compartido entre MovementsModule (Historial) y
  // SuppliersModule (Ventas a Proveedores) — misma tabla, mismo orden, sin
  // límite en ambos casos, así que una sola copia sirve para los dos.
  const [supplierSales, loadingSupplierSales] = useCollection(advancedId, "supplierSales", "createdAt", null, accessScope);
  const { locations, stock, warehouseProducts, loading: loadingWarehouse } = useWarehouseData(advancedId, accessScope);
  // Lotes surtidos (compras a granel por clasificar). Una sola suscripción,
  // compartida por Proveedores (clasificar) y Inicio (alerta). Sin permiso,
  // RLS devuelve vacío.
  const [assortedLots] = useCollection(advancedId, "assortedLots", "createdAt", null, accessScope);
  // Alertas inteligentes (stock del piso, almacén, lotes por clasificar, ventas a proveedor
  // pendientes): misma fuente que la tarjeta "Alertas" del Inicio.
  const restockBlock=useMemo(()=>loadingProducts || (plan.advanced && loadingWarehouse) ? "" :
    restockWarning(plan.variants,plan.advanced,products,warehouseProducts),
    [plan.variants,plan.advanced,products,warehouseProducts,loadingProducts,loadingWarehouse]);
  const smartAlerts = useMemo(() => buildSmartAlerts({ perms, products, warehouseProducts, warehouseStock: stock, supplierSales, assortedLots }), [perms, products, warehouseProducts, stock, supplierSales, assortedLots]);

  return (
    <PlanContext.Provider value={{...plan,restockBlock}}><div key={companyId+accessScope+plan.sunat} className={`vf-shell min-h-screen bg-slate-950 text-slate-100 ${view === "panel" ? "vf-account-view" : ""}`} style={{ fontFamily: "'IBM Plex Sans','DM Sans',system-ui,sans-serif" }}>
      <header className="border-b border-slate-800 bg-slate-900/80 backdrop-blur-sm sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-3 sm:px-4 md:px-6">
          <div className="flex items-center justify-between h-[52px] sm:h-14 gap-2">
            {/* LEFT: logo + insignia + panel */}
            <div className="flex items-center gap-2 min-w-0">
              <div className="flex items-center gap-1.5 flex-shrink-0">
                <BrandLogo className="w-7 h-7 sm:w-8 sm:h-8" />
                <div className="vf-brand hidden sm:block">
                  <span className="font-extrabold text-white text-sm sm:text-base tracking-tight">Vesti</span>
                  <span className="font-extrabold text-amber-400 text-sm sm:text-base tracking-tight">flow</span>
                  <span className="hidden sm:inline text-xs text-slate-400 ml-1 font-mono">v{import.meta.env.VITE_APP_VERSION}</span>
                </div>
              </div>
              <div className="hidden sm:block"><RoleBadge role={userProfile?.role} /></div>
              {/*
                Bloqueo estricto de capa 1 (UI): si la suscripción está
                inactiva (isBlocked), el panel NO se oculta con CSS ni se
                deja "disabled" — se deja de renderizar por completo, así
                que React lo desmonta del DOM. Esto elimina el "Registrar
                Empleado" (EquipoTab) como vector: no existe ningún nodo
                del árbol que un usuario pueda reabrir con devtools/estado
                de React para volver a mostrarlo mientras isBlocked siga
                en true. El pago (PaywallScreen) tiene su propio flujo de
                cobro independiente del Panel, así que no se pierde ninguna
                función necesaria durante el bloqueo.
              */}
              {!isBlocked && (
                <PanelButton active={view === "panel"} onClick={() => setView(v => (v === "panel" ? "app" : "panel"))} />
              )}
            </div>

            {/* RIGHT: alertas + usuario + cerrar sesión */}
            <div className="flex items-center gap-1.5 sm:gap-3 flex-shrink-0">
              <AlertsMenu alerts={smartAlerts} onNavigate={(tab) => { setView("app"); setActiveTab(tab); }} />
              <div className="flex items-center gap-1.5">
                <div className="w-7 h-7 rounded-full bg-gradient-to-br from-amber-400 to-amber-600 flex items-center justify-center text-xs font-bold text-slate-900 flex-shrink-0">
                  {userName[0]?.toUpperCase()}
                </div>
                <span className="text-xs text-slate-400 hidden sm:block truncate max-w-24">{userName}</span>
              </div>
              <button onClick={logout} title={temporarySession ? "Cambiar operador" : "Cerrar sesión"} aria-label={temporarySession ? "Cambiar operador" : "Cerrar sesión"}
                className="p-1.5 sm:p-2 text-slate-500 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors flex-shrink-0">
                {temporarySession && <span className="vf-operator text-xs text-amber-400">Cambiar operador</span>}<LogOut size={14} className="inline ml-1" />
              </button>
            </div>
          </div>
        </div>
      </header>

      {trialDaysLeft != null && !isBlocked && (
        <TrialBanner daysLeft={trialDaysLeft} isOwner={userProfile?.role === "owner"} />
      )}

      <div className="max-w-[1500px] mx-auto px-3 sm:px-4 md:px-6 py-4 sm:py-6">
        {subLoading ? (
          <div role="status" className="flex items-center gap-3 justify-center py-24"><span className="text-sm text-slate-300">Cargando…</span><Loader2 size={28} className="animate-spin text-amber-400" /></div>
        ) : isBlocked ? (
          <PaywallScreen
            isOwner={userProfile?.role === "owner"}
            companyId={companyId}
            companyName={companyName}
            getIdToken={() => currentUser.getIdToken()}
            reason={blockReason} initial={subscription?.periods?.at(-1)}
          />
        ) : view === "panel" ? (
          <PanelPage billing={billing} billingReady={billingReady} onSaveBilling={data=>updateCompanyBilling(companyId,data)}
            userProfile={userProfile}
            companyName={companyName}
            canManage={canManage}
            subscribeTeam={subscribeToEmployees}
            onRegisterEmployee={handleRegisterEmployee}
            onChangePermissions={handleChangePermissions}
            onToggleActive={handleToggleActive}
            onUpdatePhone={updatePhone}
            subscription={subscription}
            isBlocked={isBlocked}
            trialDaysLeft={trialDaysLeft}
            companyId={companyId}
            getIdToken={() => currentUser.getIdToken()}
          />
        ) : visibleTabs.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-24 text-slate-500 gap-2">
            <AlertTriangle size={28} className="text-amber-400" />
            <p className="text-sm">Tu cuenta no tiene permisos asignados todavía.</p>
            <p className="text-xs text-slate-600">Pídele al Dueño que te asigne acceso desde el Panel.</p>
          </div>
        ) : (
          <div className="vf-layout">
            <ModuleNav tabs={visibleTabs} active={activeTab} onSelect={setActiveTab}/>
            <main id="vf-content" tabIndex={-1} aria-label={visibleTabs.find(t=>t.id===activeTab)?.label} className="min-w-0 outline-none">
              {restockBlock && <p role="status" className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">{restockBlock}</p>}
            {companyId && isOwner && !temporarySession && activeTab==="dashboard" &&
              <HistoryReminder key={companyId} company={companyId} advanced={plan.advanced} />}
            {ctx.error && <p role="alert" className="text-amber-300 text-sm mb-3">{ctx.error}</p>}
            {!companyId ? (
              <div className="flex items-center justify-center py-20"><Loader2 size={28} className="animate-spin text-amber-400" /></div>
            ) : (
              !plan.advanced && (["warehouse","suppliers","promo"].includes(activeTab) || (activeTab==="holds" && !(ctx.closeOnly && ctx.list("hold").some(h=>h.state==="active")))) ?
              <Upgrade>{visibleTabs.find(t=>t.id===activeTab)?.label} está disponible en Pro y Max. El dueño puede cambiar el plan en Panel → Mis Datos.</Upgrade> :
              <Suspense fallback={<ModuleLoader />}>
                {activeTab === "dashboard" && (
                  <DashboardModule companyId={companyId} userName={userName} companyName={companyName}
                    perms={perms} onNavigate={setActiveTab}
                    products={products} loadingProducts={loadingProducts}
                    suppliers={suppliers} loadingSuppliers={loadingSuppliers}
                    supplierSales={supplierSales} loadingSupplierSales={loadingSupplierSales}
                    locations={locations} warehouseStock={stock} warehouseProducts={warehouseProducts}
                    loadingWarehouse={loadingWarehouse} assortedLots={assortedLots} />
                )}
                {activeTab === "inventory" && (
                  <InventoryModule canPurchase={perms.registrarCompras} held={ctx.held} companyId={companyId} userName={userName}
                    canCreate={perms.crearProductos} canEdit={perms.editarProductos}
                    canDelete={perms.eliminarRegistros} canViewFinance={perms.verMetricas}
                    canManageWarehouse={perms.gestionarAlmacen}
                    products={products} loadingProducts={loadingProducts}
                    locations={locations} warehouseProducts={warehouseProducts}
                    />
                )}
                {activeTab === "movements" && (
                  <MovementsModule key={companyId+":"+currentUser?.uid} initialHoldId={reservation?.companyId === companyId ? reservation.holdId : null} billing={billing} ctx={ctx} companyId={companyId} userName={userName}
                    canPurchase={perms.registrarCompras} canSell={perms.registrarVentas}
                    canViewFinance={perms.verMetricas} canRefund={perms.eliminarRegistros}
                    products={products} loadingProducts={loadingProducts}
                    canWarehouse={perms.verAlmacen || perms.gestionarAlmacen} supplierSales={supplierSales}
                    />
                )}
                {activeTab === "warehouse" && (
                  <WarehouseModule canCreate={perms.crearProductos && perms.verInventario && !loadingProducts} canViewFinance={perms.verMetricas} companyId={companyId} userName={userName}
                    canManage={perms.gestionarAlmacen}
                    storeProducts={products}
                    locations={locations} stock={stock}
                    warehouseProducts={warehouseProducts} loading={loadingWarehouse}
                    />
                )}
                {activeTab === "suppliers" && (
                  <SuppliersModule canPurchase={perms.registrarCompras} billing={billing} companyId={companyId} userName={userName}
                    canManageSuppliers={perms.gestionarProveedores} canDelete={perms.eliminarRegistros}
                    canViewFinance={perms.verMetricas}
                    suppliers={suppliers} loadingSuppliers={loadingSuppliers}
                    supplierSales={supplierSales} loadingSupplierSales={loadingSupplierSales}
                    warehouseProducts={warehouseProducts} warehouseStock={stock} warehouseLocations={locations}
                    products={products} assortedLots={assortedLots} />
                )}
                {extra.some(x=>x.id===activeTab)&&<Business key={companyId+activeTab} page={activeTab} ctx={ctx} products={products} go={navigateFromBusiness}/>}
              </Suspense>
            )}
            </main>
          </div>
        )}
      </div>
      <LegalFooter className="py-5 px-4 border-t border-slate-800/60" />
    </div></PlanContext.Provider>
  );
}
