import "./setup.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { renderHook, act } from "@testing-library/react";
import { newRequestId, isRequestIdConflict, useRequestKey } from "../../src/utils/requestId";

test("newRequestId genera UUID v4 distintos", () => {
  const a = newRequestId(); const b = newRequestId();
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notEqual(a, b);
});

test("la clave se REUTILIZA entre reintentos y se renueva solo tras reset()", () => {
  const { result } = renderHook(() => useRequestKey());
  const first = result.current.get();
  assert.equal(result.current.get(), first);           // reintento tras un corte de red: misma clave
  assert.equal(result.current.get(), first);
  act(() => result.current.reset());                    // la operación terminó bien
  const second = result.current.get();
  assert.notEqual(second, first);                       // la siguiente operación es otra
});

test("reconoce el error de 'misma clave con otros datos' del servidor", () => {
  assert.ok(isRequestIdConflict(new Error("Esta operación ya se registró con otros datos. Actualiza la pantalla")));
  assert.ok(!isRequestIdConflict(new Error("Stock insuficiente")));
  assert.ok(!isRequestIdConflict(null));
});
