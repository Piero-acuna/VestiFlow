import "./setup.mjs";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { PhotoThumb } from "../../src/components/shared/PhotoViewer.jsx";

afterEach(cleanup);
const A = "https://x.test/a.jpg", B = "https://x.test/b.jpg";

test("sin foto: muestra el ícono y no hay botón de zoom", () => {
  render(<PhotoThumb photos={[]} title="Polo" />);
  assert.equal(screen.queryByRole("button"), null);
});

test("con fotos: miniatura con la portada y contador", () => {
  const { container } = render(<PhotoThumb photos={[A, B]} title="Polo" />);
  assert.equal(container.querySelector("img").getAttribute("src"), A);
  assert.ok(screen.getByText("2"));
});

test("tocar abre el visor grande, navega con flechas y Esc cierra", () => {
  render(<PhotoThumb photos={[A, B]} title="Polo" />);
  fireEvent.click(screen.getByRole("button", { name: /Ver fotos de Polo/ }));
  const dlg = screen.getByRole("dialog");
  assert.equal(dlg.querySelector("img").getAttribute("src"), A);
  assert.ok(screen.getByText("1 / 2"));
  fireEvent.click(screen.getByRole("button", { name: "Foto siguiente" }));
  assert.equal(screen.getByRole("dialog").querySelector("img").getAttribute("src"), B);
  fireEvent.keyDown(window, { key: "ArrowLeft" });
  assert.ok(screen.getByText("1 / 2"));
  fireEvent.keyDown(window, { key: "Escape" });
  assert.equal(screen.queryByRole("dialog"), null);
});

test("tocar la miniatura no dispara el click de la fila/tarjeta que la contiene", () => {
  let rowClicks = 0;
  render(<div onClick={() => { rowClicks++; }}><PhotoThumb photos={[A]} title="Polo" /></div>);
  fireEvent.click(screen.getByRole("button", { name: /Ver fotos/ }));
  fireEvent.click(screen.getByRole("button", { name: "Cerrar" }));
  assert.equal(rowClicks, 0);
});

test("imagen rota: vuelve al ícono", () => {
  const { container } = render(<PhotoThumb photos={[A]} title="Polo" />);
  fireEvent.error(container.querySelector("img"));
  assert.equal(screen.queryByRole("button"), null);
});
