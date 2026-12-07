import "./setup.mjs";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import PanelPage from "../../src/components/RolePanel.jsx";

afterEach(cleanup);

const owner = { id: "u1", name: "Jesus", email: "jesus@tienda.pe", role: "owner", active: true, phone: null };
const future = new Date(Date.now() + 40 * 86400000).toISOString();
const base = (over = {}) => ({
  userProfile: owner, companyName: "Maya", canManage: true, employees: [], employeesLoading: false,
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
  assert.ok(screen.getByText(/S\/ 65\.99 \/ mes/));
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

test("Soporte: enlaces de contacto", () => {
  render(<PanelPage {...base()} />);
  fireEvent.click(screen.getByRole("tab", { name: /Soporte/ }));
  assert.ok(screen.getByText("WhatsApp")); assert.ok(screen.getByText("Libro de Reclamaciones"));
});
