import "./setup.mjs";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import PanelPage from "../../src/components/RolePanel.jsx";

afterEach(cleanup);

const owner = { id: "u1", name: "Jesus", email: "jesus@tienda.pe", role: "owner", active: true, phone: null };
const future = new Date(Date.now() + 40 * 86400000).toISOString();
const base = (over = {}) => ({
  userProfile: owner, companyName: "Maya", canManage: true, subscribeTeam: (_, receive) => { receive([]); return () => {}; },
  onRegisterEmployee: async () => {}, onChangePermissions: async () => {}, onToggleActive: async () => {},
  billing: null, onSaveBilling: async () => {}, onUpdatePhone: async () => "",
  subscription: { status: "active", paidUntil: future }, isBlocked: false, trialDaysLeft: null,
  companyId: "c1", getIdToken: async () => "t", ...over,
});

test("Dueño: título, 5 pestañas y datos de Mis Datos", () => {
  render(<PanelPage {...base()} />);
  assert.ok(screen.getByRole("heading", { name: /Panel/ }));
  for (const n of ["Mis Datos", "Equipo", "Facturación", "Dispositivos", "Soporte"]) assert.ok(screen.getByRole("tab", { name: new RegExp(n) }), n);

  assert.ok(screen.getByText("Dueño")); assert.ok(screen.getByText("Maya")); assert.ok(screen.getByText("Activo"));
  assert.ok(screen.getByText(/Pagado hasta el/));
  assert.ok(screen.getByText(/S\/ 189.90 \/ mes/));
  assert.ok(screen.getByRole("button", { name: "Pagar por adelantado" }));
});

test("sin Mercado Pago ni selector de moneda/país", () => {
  const { container } = render(<PanelPage {...base()} />);
  assert.ok(!/mercado ?pago|dólares|\$ ?\d/i.test(container.textContent));
  assert.equal(screen.queryByText(/Moneda y pasarela/i), null);
});

test("Celular: 'Sin registrar' + Agregar guarda el número", async () => {
  const saved = [];
  render(<PanelPage {...base({ onUpdatePhone: async (v) => { saved.push(v); } })} />);
  assert.ok(screen.getByText("Sin registrar"));
  fireEvent.click(screen.getByRole("button", { name: "Agregar" }));
  fireEvent.change(screen.getByPlaceholderText(/987 654 321/), { target: { value: "987654321" } });
  fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
  await waitFor(() => assert.deepEqual(saved, ["987654321"]));
});

test("Empleado: solo Mis Datos, Dispositivos y Soporte; sin suscripción", () => {
  render(<PanelPage {...base({ userProfile: { ...owner, role: "empleado" }, canManage: false })} />);
  assert.equal(screen.queryByRole("tab", { name: /Equipo/ }), null);
  assert.equal(screen.queryByRole("tab", { name: /Facturación/ }), null);
  assert.ok(screen.getByRole("tab", { name: /Soporte/ }));
  assert.equal(screen.queryByText(/Suscripción/), null);
});

test("Soporte: WhatsApp, correo e Instagram con copiar y abrir", async () => {
  const copied = [];
  Object.defineProperty(globalThis.navigator, "clipboard", { value: { writeText: async (t) => { copied.push(t); } }, configurable: true });
  render(<PanelPage {...base()} />);
  fireEvent.click(screen.getByRole("tab", { name: /Soporte/ }));
  assert.ok(screen.getByText("¿Necesitas ayuda?")); assert.ok(screen.getByText("Escríbenos por el canal que prefieras."));
  for (const n of ["WhatsApp", "Correo", "Instagram"]) assert.ok(screen.getByText(n), n);
  assert.ok(screen.getByText("+51 938431397")); assert.ok(screen.getByText("@pio_cu18"));
  assert.equal(screen.getByRole("link", { name: "Abrir WhatsApp" }).getAttribute("href"), "https://wa.me/51938431397");
  assert.equal(screen.getByRole("link", { name: "Abrir Instagram" }).getAttribute("href"), "https://instagram.com/pio_cu18");
  assert.match(screen.getByRole("link", { name: "Abrir Correo" }).getAttribute("href"), /^mailto:/);
  fireEvent.click(screen.getByRole("button", { name: "Copiar Instagram" }));
  await waitFor(() => assert.deepEqual(copied, ["@pio_cu18"]));
});

test("Panel del titular con un día de prueba y navegación de teclado",()=>{
 render(<PanelPage {...base({subscription:{status:"trial"},trialDaysLeft:1})}/>);
 assert.ok(screen.getByText("Prueba gratis — queda 1 día"));
 assert.ok(screen.getByRole("button",{name:"Pagar ahora"}));
 fireEvent.keyDown(screen.getByRole("tab",{name:"Mis Datos"}),{key:"End"});
 assert.ok(screen.getByRole("tabpanel",{name:"Soporte"}));
 fireEvent.keyDown(screen.getByRole("tab",{name:"Soporte"}),{key:"Home"});
 assert.ok(screen.getByRole("tabpanel",{name:"Mis Datos"}));
});

test("Fecha de prueba en Lima y plan de VestiFlow",()=>{
 render(<PanelPage {...base({subscription:{status:"trial",trialEndsAt:"2026-12-26T03:00:00Z"},trialDaysLeft:6})}/>);
 assert.ok(screen.getByText(/25\/12\/2026.*24\/1\/2027/));
 assert.ok(screen.getByRole("button",{name:"Ver planes y restricciones"}));
 assert.equal(screen.queryByText(/sucursal/i),null);
});

test("El permiso de ventas no se hereda del formulario de alta en cuentas existentes", async () => {
  const {hasPermission, defaultPermissions} = await import("../../src/config/permissions.js");
  const canSell = p => hasPermission(p,"registrar_ventas");
  assert.equal(canSell(owner),true);
  assert.equal(canSell({role:"empleado",permissions:{}}),false);
  assert.equal(canSell({role:"empleado",permissions:{registrar_ventas:false}}),false);
  assert.equal(canSell({role:"empleado",permissions:defaultPermissions()}),true);
});

test("Equipo consulta al abrir, permite reintentar y deja de escuchar al salir", () => {
  let started=0, stopped=0;
  render(<PanelPage {...base({subscribeTeam:(company, receive, fail)=>{
    assert.equal(company,"c1");
    if (++started===1) fail();
    else receive([{uid:"e1",name:"María",role:"empleado",active:true}]);
    return ()=>{stopped++;};
  }})}/>);
  assert.equal(started,0);
  fireEvent.click(screen.getByRole("tab",{name:"Equipo"}));
  assert.ok(screen.getByRole("alert"));
  fireEvent.click(screen.getByText("Reintentar"));
  assert.ok(screen.getByText("María"));
  assert.equal(started,2);
  fireEvent.click(screen.getByRole("tab",{name:"Mis Datos"}));
  assert.equal(stopped,2);
});

test("Start conserva los comprobantes internos y restringe equipo, impresora y SUNAT",async()=>{
 globalThis.__auth={currentUser:{uid:owner.id}};
 const {PlanContext}=await import("../../src/components/planContext.js");
 const {quotePlan}=await import("../../src/config/pricing.js");
 render(<PlanContext.Provider value={quotePlan("start")}><PanelPage {...base({billingReady:true,userProfile:{...owner,companyId:"c1"},subscription:{status:"active",paidUntil:future,periods:[{tier:"start",addon:false,at:"2020-01-01"}]}})}/></PlanContext.Provider>);
 assert.match(screen.getByTestId("current-plan").textContent,/Start.*59.90/);
 fireEvent.click(screen.getByRole("tab",{name:"Equipo"}));
 fireEvent.click(screen.getByRole("button",{name:"Registrar Empleado"}));
 assert.ok(screen.getByText(/Vendedor básico/));
 assert.equal(screen.queryByText(/Plantillas rápidas/),null);
 fireEvent.click(screen.getByRole("tab",{name:"Dispositivos"}));
 assert.ok(screen.getByText(/La impresora directa/));
 assert.equal(screen.queryByText("Olvidar impresora"),null);
 fireEvent.click(screen.getByRole("tab",{name:"Facturación"}));
 assert.ok(screen.getByText(/agrega SUNAT por/));
 assert.ok(screen.getByRole("button",{name:/Guardar datos de facturación/i}));
});
afterEach(()=>{delete globalThis.__auth;});
