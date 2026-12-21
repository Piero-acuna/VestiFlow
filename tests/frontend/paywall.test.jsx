import "./setup.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import PaywallScreen from "../../src/components/PaywallScreen.jsx";

for (const embedded of [true,false]) {
  test("Culqi pendiente conserva referencia y evita repetir el cargo, panel=" + embedded, async () => {
    const old = globalThis.fetch;
    let count = 0;
    globalThis.fetch = async () => {
      count++;
      return new Response(JSON.stringify({ ok: false, reference: "abcd2345" }), { status: 502 });
    };
    window.Culqi = { settings() {}, options() {}, token: { id: "tkn_test_dummy" },
      open() { window.culqi(); window.culqi(); } };
    try {
      render(<PaywallScreen isOwner companyId="dummy" getIdToken={async () => "test"} embedded={embedded}/>);
      const button = screen.getByRole("button");
      fireEvent.click(button);
      await waitFor(() => assert.ok(screen.getByText(/abcd2345/)));
      assert.ok(button.disabled);
      assert.equal(count, 1);
    } finally {
      cleanup();
      delete window.Culqi;
      globalThis.fetch = old;
    }
  });
}
