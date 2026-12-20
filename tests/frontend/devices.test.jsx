import "./setup.mjs";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import Panel from "../../src/components/RolePanel";
import {
  loadDeviceSettings as load,
  saveDeviceSettings as save,
  forgetDevice,
  clearTemporaryDevices,
  hasLegacy,
  isTemporary,
} from "../../src/lib/deviceSettings";
const c = "aaaaaaaa-0000-0000-0000-000000000001",
  u = "bbbbbbbb-0000-0000-0000-000000000002";
const scanner = {
  enabled: true,
  type: "1d",
  label: "Lector",
  connection: "usb",
};
const printer = {
  enabled: true,
  connection: "wifi",
  wifiIp: "192.168.1.23",
  wifiPort: "9100",
};
const data = { scanner, printer };
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  clearTemporaryDevices();
});
test("Preferencias aisladas y olvido individual", () => {
  assert.ok(save(data, c, u));
  assert.equal(load(c, u).scanner.type, "1d");
  assert.equal(load(c, c).scanner.enabled, false);
  assert.equal(load(u, u).printer.enabled, false);
  assert.ok(forgetDevice(c, u, "scanner"));
  assert.equal(load(c, u).scanner.enabled, false);
  assert.equal(load(c, u).printer.wifiPort, "9100");
  assert.ok(forgetDevice(c, u, "printer"));
  assert.equal(load(c, u).printer.enabled, false);
});
test("El modo temporal se limpia al salir", () => {
  save(data, c, u);
  assert.ok(save(data, c, u, true));
  assert.ok(isTemporary(c, u));
  assert.equal(window.localStorage.length, 0);
  assert.ok(load(c, u).printer.enabled);
  clearTemporaryDevices();
  assert.equal(load(c, u).printer.enabled, false);
});
test("Los datos antiguos quedan sin asignar y se eliminan por separado", () => {
  window.localStorage.setItem(
    "invenxio_device_settings_v1",
    JSON.stringify(data),
  );
  assert.ok(hasLegacy());
  assert.equal(load(c, u).scanner.enabled, false);
  assert.ok(forgetDevice(c, u, "scanner", true));
  assert.ok(hasLegacy());
  assert.ok(forgetDevice(c, u, "printer", true));
  assert.equal(hasLegacy(), false);
});
test("Rechaza destinos inválidos sin perder el último guardado", () => {
  save(data, c, u);
  for (const wifiPort of ["0", "65536", "-1"])
    assert.equal(save({ printer: { ...printer, wifiPort } }, c, u), false);
  assert.equal(
    save({ printer: { ...printer, wifiIp: "192.168.0.999" } }, c, u),
    false,
  );
  assert.equal(
    save(
      {
        scanner: {
          ...scanner,
          connection: "wifi",
          wifiUrl: "https://user:pass@example.test",
        },
      },
      c,
      u,
    ),
    false,
  );
  assert.equal(load(c, u).printer.wifiIp, printer.wifiIp);
});
test("Panel permite probar y guardar un lector sin activar la impresora", () => {
  render(
    <Panel
      userProfile={{ id: u, companyId: c, role: "empleado" }}
      companyId={c}
    />,
  );
  fireEvent.click(screen.getByRole("tab", { name: "Dispositivos" }));
  fireEvent.click(screen.getByRole("switch", { name: /Lector/ }));
  const input = screen.getByLabelText("Probar lector");
  fireEvent.change(input, { target: { value: "7790123" } });
  fireEvent.keyDown(input, { key: "Enter" });
  assert.ok(screen.getByText("7790123"));
  fireEvent.click(screen.getByText("Guardar configuración"));
  assert.ok(load(c, u).scanner.enabled);
  assert.equal(load(c, u).printer.enabled, false);
});
