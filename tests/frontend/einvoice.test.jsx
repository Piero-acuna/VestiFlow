import "./setup.mjs";
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import EmitDocumentModal from "../../src/components/einvoice/EmitDocumentModal.jsx";
import EinvoiceSettings from "../../src/components/einvoice/EinvoiceSettings.jsx";
import EinvoiceBadge from "../../src/components/einvoice/EinvoiceBadge.jsx";
import { customerError, toApiCustomer, EMPTY_CUSTOMER } from "../../src/components/einvoice/helpers.js";

const realFetch = globalThis.fetch;
let calls;
function mockFetch(status, json) {
  calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); return { ok: status < 400, status, json: async () => json }; };
}
beforeEach(() => { globalThis.__auth = { companyCurrency: { currencySymbol: "S/" } }; });
afterEach(() => { cleanup(); globalThis.fetch = realFetch; });

const SETTINGS = { configured: true, enabled: true, api_url: "https://api.nubefact.com/api/v1/x", has_token: true, token_last4: "9f3a", serie_boleta: "B001", serie_factura: "F001", send_to_customer: true };
const SALE = { ids: ["a1111111-1111-4111-8111-111111111111"], total: 118, label: "Polo Oversize · M · Negro", clientName: "" };
const ISSUED = { ok: true, document: { id: "d1", doc_type: "boleta", serie: "B001", numero: 12, status: "issued", total: 118, sunat_accepted: true, pdf_url: "https://nube/12.pdf", public_url: "https://nube/12" } };
const open = (sale = SALE, extra = {}) => render(<EmitDocumentModal companyId="c1" sale={sale} settings={SETTINGS} getIdToken={async () => "jwt"} onClose={() => {}} {...extra} />);

test("reglas de cliente en pantalla (las mismas del servidor)", () => {
  assert.equal(customerError("boleta", EMPTY_CUSTOMER, 100), null);
  assert.match(customerError("boleta", EMPTY_CUSTOMER, 701), /700/);
  assert.equal(customerError("boleta", { ...EMPTY_CUSTOMER, idType: "1", idNumber: "12345678", name: "Ana" }, 701), null);
  assert.ok(customerError("factura", { ...EMPTY_CUSTOMER, idType: "6", idNumber: "20131312956", name: "X", address: "Y" }, 50));   // RUC con dígito malo
  assert.equal(customerError("factura", { ...EMPTY_CUSTOMER, idType: "6", idNumber: "20600695771", name: "NUBEFACT SA", address: "Lima" }, 50), null);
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
  assert.equal(screen.getByRole("link", { name: /PDF/ }).getAttribute("href"), "https://nube/12.pdf");
  assert.ok(screen.getByText(/Aceptada por SUNAT/));
});

test("ventana: factura exige RUC y razón social antes de habilitar el botón", async () => {
  mockFetch(200, { ...ISSUED, document: { ...ISSUED.document, doc_type: "factura", serie: "F001", numero: 3 } });
  open();
  fireEvent.click(screen.getByRole("button", { name: /Factura/ }));
  const btn = screen.getByRole("button", { name: /Emitir factura F001/ });
  assert.equal(btn.disabled, true);
  fireEvent.change(screen.getByLabelText("RUC"), { target: { value: "20600695771" } });
  fireEvent.change(screen.getByLabelText("Razón social"), { target: { value: "NUBEFACT SA" } });
  fireEvent.change(screen.getByLabelText("Dirección fiscal"), { target: { value: "Av. Libertad 116, Lima" } });
  assert.equal(btn.disabled, false);
  fireEvent.click(btn);
  await waitFor(() => assert.ok(screen.getByText(/Factura F001-3 emitida/)));
  assert.deepEqual(calls[0].body.customer, { docType: "6", docNumber: "20600695771", name: "NUBEFACT SA", address: "Av. Libertad 116, Lima", email: "" });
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
  mockFetch(422, { ok: false, error: "Nubefact rechazó el TOKEN. Revísalo en Panel → Facturación." });
  open();
  fireEvent.click(screen.getByRole("button", { name: /Emitir boleta B001/ }));
  await waitFor(() => assert.ok(screen.getByRole("alert")));
  assert.match(screen.getByRole("alert").textContent, /TOKEN/);
  assert.equal(screen.getByRole("button", { name: /Emitir boleta B001/ }).disabled, false);   // reintento posible
});

test("ventana: sin conexión muestra un aviso claro", async () => {
  globalThis.fetch = async () => { throw new TypeError("network"); };
  open();
  fireEvent.click(screen.getByRole("button", { name: /Emitir boleta B001/ }));
  await waitFor(() => assert.match(screen.getByRole("alert").textContent, /conexión/i));
});

test("insignias: aceptada, enviada, pendiente y error", () => {
  const base = { serie: "B001", numero: 5, pdfUrl: "https://x/5.pdf" };
  const { rerender, container } = render(<EinvoiceBadge doc={{ ...base, status: "issued", sunatAccepted: true }} />);
  assert.ok(container.textContent.includes("B001-5")); assert.equal(container.querySelector("a").getAttribute("href"), "https://x/5.pdf");
  rerender(<EinvoiceBadge doc={{ ...base, status: "issued", sunatAccepted: null }} />); assert.ok(container.querySelector("a"));
  rerender(<EinvoiceBadge doc={{ ...base, status: "pending" }} />); assert.equal(container.querySelector("a"), null); assert.ok(container.querySelector("span[title]"));
  rerender(<EinvoiceBadge doc={{ ...base, status: "error", errorMessage: "Token" }} />); assert.match(container.querySelector("span[title]").getAttribute("title"), /Token/);
  rerender(<EinvoiceBadge doc={null} />); assert.equal(container.innerHTML, "");
});

test("configuración: guarda RUTA/TOKEN/series; el token enviado no vuelve a mostrarse", async () => {
  mockFetch(200, { ok: true });
  let saved = 0;
  render(<EinvoiceSettings companyId="c1" getIdToken={async () => "jwt"} settings={{ ...SETTINGS, enabled: false, api_url: null, has_token: false, token_last4: null }} onSaved={() => { saved++; }} />);
  assert.ok(screen.getByText("Desactivada"));
  fireEvent.click(screen.getByRole("switch", { name: /Emitir boletas y facturas/ }));
  fireEvent.change(screen.getByLabelText(/RUTA/), { target: { value: "https://api.nubefact.com/api/v1/abc-123" } });
  fireEvent.change(screen.getByLabelText(/TOKEN/), { target: { value: "tok_secreto_1234567890" } });
  fireEvent.change(screen.getByLabelText("Serie de boletas"), { target: { value: "bbb1" } });
  fireEvent.click(screen.getByRole("button", { name: /Guardar facturación electrónica/ }));
  await waitFor(() => assert.equal(saved, 1));
  const b = calls[0].body;
  assert.equal(calls[0].url, "/api/einvoice-settings"); assert.equal(b.enabled, true); assert.equal(b.serieBoleta, "BBB1");
  assert.equal(b.token, "tok_secreto_1234567890"); assert.equal(b.companyId, "c1");
  assert.equal(screen.getByLabelText(/TOKEN/).value, "", "el campo del token se limpia tras guardar");
});

test("configuración: con token ya guardado muestra ····1234 y no lo reenvía si está vacío", async () => {
  mockFetch(200, { ok: true });
  render(<EinvoiceSettings companyId="c1" getIdToken={async () => "jwt"} settings={SETTINGS} onSaved={() => {}} />);
  assert.ok(screen.getByPlaceholderText(/····9f3a/));
  fireEvent.click(screen.getByRole("button", { name: /Guardar facturación electrónica/ }));
  await waitFor(() => assert.equal(calls.length, 1));
  assert.equal(calls[0].body.token, "");
});

test("configuración: muestra el error del servidor", async () => {
  mockFetch(400, { ok: false, error: "La RUTA debe ser de Nubefact (…nubefact.com)." });
  render(<EinvoiceSettings companyId="c1" getIdToken={async () => "jwt"} settings={SETTINGS} onSaved={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: /Guardar facturación electrónica/ }));
  await waitFor(() => assert.match(screen.getByRole("alert").textContent, /RUTA/));
});
