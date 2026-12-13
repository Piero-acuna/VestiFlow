import "./setup.mjs";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { render, screen, fireEvent, cleanup, waitFor, within } from "@testing-library/react";
import EmitDocumentModal from "../../src/components/einvoice/EmitDocumentModal.jsx";
import EinvoiceSettings from "../../src/components/einvoice/EinvoiceSettings.jsx";
import EinvoiceBadge from "../../src/components/einvoice/EinvoiceBadge.jsx";
import PdfButton from "../../src/components/einvoice/PdfButton.jsx";
import { customerError, toApiCustomer, EMPTY_CUSTOMER } from "../../src/components/einvoice/helpers.js";

const realFetch = globalThis.fetch;
let calls;
function mockFetch(status, json) {
  calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); return { ok: status < 400, status, json: async () => json }; };
}
beforeEach(() => { globalThis.__auth = { companyCurrency: { currencySymbol: "S/" } }; });
afterEach(() => { cleanup(); globalThis.fetch = realFetch; });

const SETTINGS = { configured: true, enabled: true, environment: "beta", ruc: "20600695771", razon_social: "VESTI SAC", direccion: "Av. Ejemplo 123", ubigeo: "140101", cod_local: "0000",
  has_cert: true, cert_subject: "VESTIFLOW PRUEBAS", cert_not_after: "2099-01-01T00:00:00Z", has_sol: false, serie_boleta: "B001", serie_factura: "F001" };
const SALE = { ids: ["a1111111-1111-4111-8111-111111111111"], total: 118, label: "Polo Oversize · M · Negro", clientName: "" };
const ISSUED = { ok: true, document: { id: "d1", doc_type: "boleta", serie: "B001", numero: 12, status: "issued", environment: "beta", total: 118, sunat_accepted: true } };
const open = (sale = SALE, extra = {}) => render(<EmitDocumentModal companyId="c1" sale={sale} settings={SETTINGS} getIdToken={async () => "jwt"} onClose={() => {}} {...extra} />);

test("reglas de cliente en pantalla (las mismas del servidor)", () => {
  assert.equal(customerError("boleta", EMPTY_CUSTOMER, 100), null);
  assert.match(customerError("boleta", EMPTY_CUSTOMER, 701), /700/);
  assert.equal(customerError("boleta", { ...EMPTY_CUSTOMER, idType: "1", idNumber: "12345678", name: "Ana" }, 701), null);
  assert.ok(customerError("factura", { ...EMPTY_CUSTOMER, idType: "6", idNumber: "20131312956", name: "X", address: "Y" }, 50));   // RUC con dígito malo
  assert.equal(customerError("factura", { ...EMPTY_CUSTOMER, idType: "6", idNumber: "20600695771", name: "EMPRESA PRUEBA SAC", address: "Lima" }, 50), null);
  assert.deepEqual(toApiCustomer("boleta", EMPTY_CUSTOMER), { docType: "-", docNumber: "-", name: "", address: "", email: "" });
  assert.equal(toApiCustomer("factura", { ...EMPTY_CUSTOMER, idNumber: "20600695771" }).docType, "6");
});

test("ventana: boleta a clientes varios se emite con un clic y muestra el PDF", async () => {
  mockFetch(200, ISSUED);
  open();
  assert.ok(screen.getByText("Serie B001")); assert.ok(screen.getByText("Serie F001"));
  fireEvent.click(screen.getByRole("button", { name: /Emitir boleta B001/ }));
  await waitFor(() => assert.ok(screen.getByText(/Boleta B001-12 emitida/)));
  assert.equal(calls[0].url, "/api/einvoice-emit");
  assert.equal(calls[0].init.headers.Authorization, "Bearer jwt");
  assert.deepEqual(calls[0].body.sourceIds, SALE.ids); assert.equal(calls[0].body.docType, "boleta");
  assert.equal(calls[0].body.customer.docType, "-");
  assert.equal("total" in calls[0].body, false, "el navegador NO manda montos");
  assert.ok(screen.getByRole("button", { name: /Ver \/ imprimir PDF/ }));                  // el PDF se arma en el navegador
  assert.ok(screen.getByRole("button", { name: /XML firmado/ })); assert.ok(screen.getByRole("button", { name: /CDR de SUNAT/ }));
  assert.ok(screen.getByText(/Comprobante de PRUEBA/));                                    // ambiente beta: sin validez tributaria
  assert.ok(screen.getByText(/Aceptada por SUNAT \(pruebas\)/));
});

test("ventana: factura exige RUC y razón social antes de habilitar el botón", async () => {
  mockFetch(200, { ...ISSUED, document: { ...ISSUED.document, doc_type: "factura", serie: "F001", numero: 3 } });
  open();
  fireEvent.click(screen.getByRole("button", { name: /Factura/ }));
  const btn = screen.getByRole("button", { name: /Emitir factura F001/ });
  assert.equal(btn.disabled, true);
  fireEvent.change(screen.getByLabelText("RUC"), { target: { value: "20600695771" } });
  fireEvent.change(screen.getByLabelText("Razón social"), { target: { value: "EMPRESA PRUEBA SAC" } });
  fireEvent.change(screen.getByLabelText("Dirección fiscal"), { target: { value: "Av. Libertad 116, Lima" } });
  assert.equal(btn.disabled, false);
  fireEvent.click(btn);
  await waitFor(() => assert.ok(screen.getByText(/Factura F001-3 emitida/)));
  assert.deepEqual(calls[0].body.customer, { docType: "6", docNumber: "20600695771", name: "EMPRESA PRUEBA SAC", address: "Av. Libertad 116, Lima", email: "" });
});

test("ventana: boleta mayor a S/ 700 obliga a identificar al cliente", () => {
  mockFetch(200, ISSUED);
  open({ ...SALE, total: 950 });
  assert.ok(screen.getByText(/supera S\/ 700/));
  assert.equal(screen.getByRole("button", { name: /Emitir boleta/ }).disabled, true);
  fireEvent.change(screen.getByLabelText("DNI"), { target: { value: "12345678" } });
  fireEvent.change(screen.getByLabelText(/Nombre del cliente/), { target: { value: "Ana Pérez" } });
  assert.equal(screen.getByRole("button", { name: /Emitir boleta/ }).disabled, false);
});

test("ventana: si el servidor rechaza, muestra el motivo y permite reintentar", async () => {
  mockFetch(422, { ok: false, error: "SUNAT no aceptó el acceso (0111): revisa tu usuario y clave SOL." });
  open();
  fireEvent.click(screen.getByRole("button", { name: /Emitir boleta B001/ }));
  await waitFor(() => assert.ok(screen.getByRole("alert")));
  assert.match(screen.getByRole("alert").textContent, /SOL/);
  assert.equal(screen.getByRole("button", { name: /Emitir boleta B001/ }).disabled, false);   // reintento posible
});

test("ventana: sin conexión muestra un aviso claro", async () => {
  globalThis.fetch = async () => { throw new TypeError("network"); };
  open();
  fireEvent.click(screen.getByRole("button", { name: /Emitir boleta B001/ }));
  await waitFor(() => assert.match(screen.getByRole("alert").textContent, /conexión/i));
});

test("insignias: aceptada (botón de PDF), enviada, pendiente, error y marca de PRUEBA", () => {
  const base = { id: "d1", serie: "B001", numero: 5 };
  const { rerender, container } = render(<EinvoiceBadge doc={{ ...base, status: "issued", sunatAccepted: true, environment: "produccion" }} />);
  assert.ok(container.textContent.includes("B001-5")); assert.ok(container.querySelector("button")); assert.ok(!container.textContent.includes("PRUEBA"));
  rerender(<EinvoiceBadge doc={{ ...base, status: "issued", sunatAccepted: true, environment: "beta" }} />); assert.ok(container.textContent.includes("PRUEBA"));
  rerender(<EinvoiceBadge doc={{ ...base, status: "issued", sunatAccepted: null }} />); assert.ok(container.querySelector("button"));
  rerender(<EinvoiceBadge doc={{ ...base, status: "pending" }} />); assert.equal(container.querySelector("button"), null); assert.ok(container.querySelector("span[title]"));
  rerender(<EinvoiceBadge doc={{ ...base, status: "error", errorMessage: "Falla 0111" }} />); assert.match(container.querySelector("span[title]").getAttribute("title"), /0111/);
  rerender(<EinvoiceBadge doc={null} />); assert.equal(container.innerHTML, "");
});

test("PdfButton: si no hay archivos muestra el motivo (y no deja una pestaña en blanco)", async () => {
  let closed = 0;
  globalThis.window.open = () => ({ close() { closed++; }, location: {} });
  globalThis.__fakeSupabase = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) };
  render(<PdfButton docId="d1" className="x">Abrir</PdfButton>);
  fireEvent.click(screen.getByRole("button", { name: "Abrir" }));
  await waitFor(() => assert.match(screen.getByRole("alert").textContent, /No se encontraron los archivos/));
  assert.equal(closed, 1);
});

const cfg = (over = {}) => render(<EinvoiceSettings companyId="c1" getIdToken={async () => "jwt"} settings={{ ...SETTINGS, ...over }} onSaved={over.onSaved || (() => {})} />);

test("configuración (beta): datos del emisor + certificado de prueba; no pide clave SOL", async () => {
  mockFetch(200, { ok: true });
  let saved = 0;
  cfg({ configured: false, enabled: false, ruc: null, razon_social: null, direccion: null, ubigeo: null, has_cert: false, cert_subject: null, onSaved: () => { saved++; } });
  assert.ok(screen.getByText("Sin configurar"));
  assert.equal(screen.queryByLabelText("Clave SOL"), null, "en pruebas no se necesita clave SOL");
  fireEvent.change(screen.getByLabelText("RUC"), { target: { value: "20600695771" } });
  fireEvent.change(screen.getByLabelText("Razón social"), { target: { value: "VESTI SAC" } });
  fireEvent.change(screen.getByLabelText("Dirección fiscal"), { target: { value: "Av. Ejemplo 123" } });
  fireEvent.change(screen.getByLabelText("Ubigeo"), { target: { value: "140101" } });
  fireEvent.click(screen.getByRole("button", { name: /Usar certificado de prueba/ }));
  fireEvent.click(screen.getByRole("switch", { name: /Emitir boletas y facturas/ }));
  fireEvent.click(screen.getByRole("button", { name: /Guardar facturación electrónica/ }));
  await waitFor(() => assert.equal(saved, 1));
  const b = calls[0].body;
  assert.equal(calls[0].url, "/api/einvoice-settings"); assert.equal(calls[0].init.headers.Authorization, "Bearer jwt");
  assert.deepEqual([b.environment, b.enabled, b.ruc, b.razonSocial, b.ubigeo, b.generateTestCertificate], ["beta", true, "20600695771", "VESTI SAC", "140101", true]);
  assert.equal("pfxBase64" in b, false); assert.equal("solPass" in b, false);
});

test("configuración (producción): pide usuario/clave SOL y no ofrece el certificado de prueba", () => {
  mockFetch(200, { ok: true });
  cfg({ environment: "produccion" });
  assert.ok(screen.getByLabelText("Usuario SOL")); assert.ok(screen.getByLabelText("Clave SOL"));
  assert.equal(screen.queryByRole("button", { name: /certificado de prueba/ }), null);
  assert.ok(screen.getByText(/tu certificado digital tributario real/));
});

test("configuración: al cambiar a Producción aparecen las credenciales SOL", () => {
  mockFetch(200, { ok: true });
  cfg();
  assert.equal(screen.queryByLabelText("Clave SOL"), null);
  fireEvent.click(screen.getByRole("button", { name: /Producción/ }));
  assert.ok(screen.getByLabelText("Clave SOL"));
});

test("configuración: subir el .pfx exige su clave y se envía en base64 (la clave SOL solo si se escribe)", async () => {
  mockFetch(200, { ok: true });
  const { container } = cfg({ environment: "produccion", has_sol: true, sol_user: "VESTIFLO" });
  const file = new File([new Uint8Array([1, 2, 3, 4])], "mi-certificado.pfx", { type: "application/x-pkcs12" });
  fireEvent.change(container.querySelector('input[type="file"]'), { target: { files: [file] } });
  await waitFor(() => assert.ok(screen.getByLabelText("Clave del certificado")));
  assert.ok(screen.getByText("mi-certificado.pfx"));
  fireEvent.change(screen.getByLabelText("Clave del certificado"), { target: { value: "secreto-pfx" } });
  fireEvent.click(screen.getByRole("button", { name: /Guardar facturación electrónica/ }));
  await waitFor(() => assert.equal(calls.length, 1));
  const b = calls[0].body;
  assert.equal(b.pfxBase64, "AQIDBA=="); assert.equal(b.pfxPassword, "secreto-pfx"); assert.equal(b.solUser, "VESTIFLO"); assert.equal("solPass" in b, false, "clave SOL vacía = conservar");
  assert.equal(screen.getByLabelText(/Clave SOL/).value, "");
});

test("configuración: muestra el certificado guardado y avisa si venció", () => {
  mockFetch(200, { ok: true });
  const { unmount } = cfg({ cert_subject: "EMPRESA REAL SAC", cert_not_after: "2099-03-15T00:00:00Z" });
  assert.match(screen.getByText(/EMPRESA REAL SAC/).textContent, /vigente hasta/);
  unmount();
  cfg({ cert_subject: "EMPRESA REAL SAC", cert_not_after: "2020-01-01T00:00:00Z" });
  assert.match(screen.getByText(/EMPRESA REAL SAC/).textContent, /venció/);
});

test("configuración: muestra el error del servidor", async () => {
  mockFetch(400, { ok: false, error: "Para activar la facturación electrónica falta: certificado digital." });
  cfg();
  fireEvent.click(screen.getByRole("button", { name: /Guardar facturación electrónica/ }));
  await waitFor(() => assert.match(screen.getByRole("alert").textContent, /certificado digital/));
  void within;
});
