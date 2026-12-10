// Si la migración 0042 no está aplicada, la app lo detecta (no se queda "Cargando…" ni llena la consola de 404).
import "./setup.mjs";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { renderHook, render, screen, waitFor, cleanup } from "@testing-library/react";
import useEinvoice from "../../src/hooks/useEinvoice.js";
import PanelPage from "../../src/components/RolePanel.jsx";

afterEach(cleanup);

// Doble de Supabase: cualquier cadena (from/select/eq/order/channel/on/subscribe…) es "thenable" y devuelve `rows`.
const chain = (rows, touched) => new Proxy(function () {}, {
  get: (_t, k) => (k === "then" ? (res) => res({ data: rows, error: null }) : chain(rows, touched)),
  apply: () => chain(rows, touched),
});
function fakeSupabase({ rpc, rows = [] }) {
  const touched = { from: 0, rpc: 0 };
  globalThis.__fakeSupabase = {
    rpc: async () => { touched.rpc++; return rpc; },
    from: () => { touched.from++; return chain(rows, touched); },
    channel: () => chain(rows, touched),
    removeChannel: () => {},
  };
  return touched;
}

test("migración sin aplicar → status 'unavailable', sin cargar comprobantes", async () => {
  const touched = fakeSupabase({ rpc: { data: null, error: { code: "PGRST202", message: "Could not find the function public.get_einvoice_public(p_company) in the schema cache", status: 404 } } });
  const { result } = renderHook(() => useEinvoice("c1", true));
  assert.equal(result.current.status, "loading");
  await waitFor(() => assert.equal(result.current.status, "unavailable"));
  assert.equal(result.current.settings.enabled, false); assert.equal(result.current.settings.unavailable, true);
  assert.equal(touched.from, 0, "no pide la tabla que no existe (evita el 404 en consola)");
});

test("otro error (red) → status 'error' y permite reintentar", async () => {
  fakeSupabase({ rpc: { data: null, error: { code: "08006", message: "connection failure" } } });
  const { result } = renderHook(() => useEinvoice("c1", true));
  await waitFor(() => assert.equal(result.current.status, "error"));
  assert.equal(result.current.settings, null);
  fakeSupabase({ rpc: { data: { configured: true, enabled: true, serie_boleta: "B001", serie_factura: "F001" }, error: null } });
  await result.current.reload();
  await waitFor(() => assert.equal(result.current.status, "ready"));
});

test("migración aplicada → 'ready' con la configuración y los comprobantes", async () => {
  fakeSupabase({
    rpc: { data: { configured: true, enabled: true, serie_boleta: "B001", serie_factura: "F001", has_token: true, token_last4: "9f3a" }, error: null },
    rows: [{ id: "d1", company_id: "c1", source_ids: ["t1"], serie: "B001", numero: 1, status: "issued", doc_type: "boleta", created_at: "2026-12-10T10:00:00Z" }],
  });
  const { result } = renderHook(() => useEinvoice("c1", true));
  await waitFor(() => assert.equal(result.current.status, "ready"));
  await waitFor(() => assert.equal(result.current.docs.length, 1));
  assert.deepEqual(result.current.docs[0].sourceIds, ["t1"]); assert.equal(result.current.docs[0].docType, "boleta");
});

test("sin permiso no consulta nada", async () => {
  const touched = fakeSupabase({ rpc: { data: {}, error: null } });
  const { result } = renderHook(() => useEinvoice("c1", false));
  await new Promise(r => setTimeout(r, 20));
  assert.equal(touched.rpc, 0); assert.equal(result.current.status, "loading");
});

const owner = { id: "u1", name: "Jesus", email: "j@t.pe", role: "owner", active: true };
const panel = (einvoice) => render(<PanelPage userProfile={owner} companyName="Maya" canManage employees={[]} employeesLoading={false}
  onRegisterEmployee={async () => {}} onChangePermissions={async () => {}} onToggleActive={async () => {}} billing={null} onSaveBilling={async () => {}}
  onUpdatePhone={async () => ""} subscription={{ status: "active", paidUntil: new Date(Date.now() + 864e5 * 30).toISOString() }} isBlocked={false}
  trialDaysLeft={null} companyId="c1" getIdToken={async () => "t"} einvoice={einvoice} />);
const goBilling = () => screen.getByRole("tab", { name: /Facturación/ }).click();

test("Panel → Facturación: si falta la migración explica qué hacer (no 'Cargando…')", async () => {
  globalThis.__auth = { companyCurrency: { currencySymbol: "S/" } };
  panel({ status: "unavailable", settings: { enabled: false, unavailable: true }, reload() {} });
  goBilling();
  await waitFor(() => assert.ok(screen.getByText(/aún no está instalada/)));
  assert.ok(screen.getByText(/0042_einvoice_sunat\.sql/));
  assert.equal(screen.queryByText(/Cargando facturación electrónica/), null);
});

test("Panel → Facturación: ante un error de carga ofrece Reintentar", async () => {
  globalThis.__auth = { companyCurrency: { currencySymbol: "S/" } };
  let retried = 0;
  panel({ status: "error", settings: null, reload() { retried++; } });
  goBilling();
  const btn = await waitFor(() => screen.getByRole("button", { name: "Reintentar" }));
  btn.click();
  assert.equal(retried, 1);
});
