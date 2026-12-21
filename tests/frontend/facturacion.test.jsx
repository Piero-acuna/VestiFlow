import "./setup.mjs";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { render, screen, cleanup } from "@testing-library/react";
import { SunatResult } from "../../src/components/SunatEmitBox.jsx";
import { hasPermission } from "../../src/config/permissions.js";
afterEach(cleanup);

test("Una respuesta pendiente o incompleta nunca indica aceptación ni permite reemitir", () => {
  for (const result of [{ok:true},{ok:true,document:{status:"pending",number:"B001-1"}},{ok:false,pending:true}]) {
    render(<SunatResult state={{status:"done",result}}/>);
    assert.ok(screen.getByText(/Pendiente de confirmación/));
    assert.equal(screen.queryByText(/aceptado por SUNAT|Reintentar|Ver PDF/),null);
    cleanup();
  }
});
test("Un documento aceptado permite abrir el PDF sin repetir el cobro", () => {
  render(<SunatResult state={{status:"done",result:{ok:true,document:{status:"accepted",id:"a",number:"B001-1"}}}}/>);
  assert.ok(screen.getByText(/B001-1 aceptado/));
  assert.ok(screen.getByText(/Ver PDF/));
  assert.equal(screen.queryByText(/Reintentar/), null);
});
test("Los permisos predeterminados del formulario no habilitan perfiles incompletos", () => {
  for (const profile of [null,{role:"empleado",permissions:{}},{role:"empleado",permissions:{ver_inventario:"false"}},{role:"owner",active:false}]) {
    assert.equal(hasPermission(profile,"ver_inventario"),false);
  }
});
