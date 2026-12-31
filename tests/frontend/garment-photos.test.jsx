// Fotos POR COLOR: cada color de una prenda guarda las suyas (antes todas las variantes
// repetían la misma foto).
import "./setup.mjs";
import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { act, render, screen, fireEvent, cleanup, within } from "@testing-library/react";
import { createGarment, uploadGarmentPhotos } from "../../src/services/firestore/apparel.js";
import NewGarmentModal from "../../src/components/inventory/NewGarmentModal.jsx";

let inserted, uploads;
beforeEach(() => {
  inserted = null; uploads = [];
  globalThis.__auth = { companyCurrency: { currencySymbol: "S/" } };
  globalThis.__fakeSupabase = {
    storage: { from: () => ({
      upload: async (path) => { uploads.push(path); return { error: null }; },
      getPublicUrl: (path) => ({ data: { publicUrl: `https://cdn.test/${path}` } }),
      remove: async () => ({}),
    }) },
    from: () => ({ insert: (payload) => { inserted = payload; return { select: async () => ({ data: payload.map((r, i) => ({ id: `id${i}`, name: r.name, sku: r.sku })), error: null }) }; } }),
  };
  globalThis.URL.createObjectURL = () => `blob:${Math.random()}`;
  globalThis.URL.revokeObjectURL = () => {};
});
afterEach(cleanup);

const f = (n) => new File([n], `${n}.jpg`, { type: "image/jpeg" });
const base = { photosApproved:true, styleId: "st1", baseName: "Polo", price: 59.9, cost: 0, minStock: 2, destination: "piso", registerAsPurchase: false, userName: "Ana" };
const V = (size, color) => ({ key: `${size}|${color}`, size, color, sku: `POL-${size}-${color.slice(0, 3).toUpperCase()}`, qty: 0 });

test("servicio: cada color recibe SUS fotos (no se repite la misma foto)", async () => {
  await createGarment("c1", { ...base, variants: [V("S", "Negro"), V("M", "Negro"), V("S", "Blanco")], photoFilesByColor: { Negro: [f("n1")], Blanco: [f("b1"), f("b2")] } });
  assert.equal(uploads.length, 3);
  const byName = Object.fromEntries(inserted.map(r => [`${r.size}${r.color}`, r.photos]));
  assert.equal(byName.SNegro.length, 1); assert.equal(byName.MNegro.length, 1); assert.equal(byName.SBlanco.length, 2);
  assert.deepEqual(byName.SNegro, byName.MNegro);                 // tallas del mismo color comparten foto
  assert.equal(byName.SNegro.some(u => byName.SBlanco.includes(u)), false);   // colores distintos: fotos distintas
});

test("servicio: color sin fotos queda sin fotos (no hereda las de otro color)", async () => {
  await createGarment("c1", { ...base, variants: [V("S", "Negro"), V("S", "Beige")], photoFilesByColor: { Negro: [f("n1")], Beige: [] } });
  assert.equal(inserted.find(r => r.color === "Beige").photos.length, 0);
  assert.equal(inserted.find(r => r.color === "Negro").photos.length, 1);
});

test("servicio: agregar variantes — color existente reutiliza sus fotos, color nuevo sube las suyas", async () => {
  await createGarment("c1", { ...base, variants: [V("L", "Negro"), V("S", "Beige")], photoFilesByColor: { Negro: [], Beige: [f("be1")] }, existingPhotosByColor: { Negro: ["https://old/negro.jpg"] } });
  assert.equal(uploads.length, 1);                                     // solo se sube la del color nuevo
  assert.deepEqual(inserted.find(r => r.color === "Negro").photos, ["https://old/negro.jpg"]);
  assert.equal(inserted.find(r => r.color === "Beige").photos.length, 1);
});

test("servicio: importación (photoFiles vacío) no sube nada", async () => {
  await createGarment("c1", { ...base, variants: [V("S", "Negro")], photoFiles: [] });
  assert.equal(uploads.length, 0); assert.deepEqual(inserted[0].photos, []);
});

test("formulario: una zona de fotos por cada color y se envían por color", async () => {
  let sent;
  globalThis.__svc = { createGarment: async (_c, g) => { sent = g; return { created: 2, photosFailed: 0, stockErrors: [] }; } };
  const { container } = render(<NewGarmentModal companyId="c1" userName="Ana" products={[]} warehouseProducts={[]} locations={[]} canManageWarehouse onClose={() => {}} onCreated={() => {}} />);
  fireEvent.change(screen.getAllByRole("textbox")[0], { target: { value: "Polo" } });
  fireEvent.change(screen.getAllByPlaceholderText("0.00")[0], { target: { value: "59.9" } });   // precio de venta
  fireEvent.click(screen.getByRole("button", { name: "S" }));
  for (const c of ["Negro", "Blanco"]) {
    if (!screen.queryByLabelText("Nuevo color")) fireEvent.click(screen.getByRole("button", { name: /^Color$/ }));
    const inp = screen.getByLabelText("Nuevo color");
    fireEvent.change(inp, { target: { value: c } });
    fireEvent.keyDown(inp, { key: "Enter" });
  }
  // una zona por color, con su botón "Subir"
  fireEvent.click(screen.getByRole("button", { name: "Subir foto de Negro" }));
  const fileInput = container.querySelector('input[type="file"]:not([capture])');
  await act(async()=>{fireEvent.change(fileInput, { target: { files: [f("negro")] } });});
  assert.equal(screen.getByRole("button", {name:/Crear|Guardar/}).disabled, true);
  fireEvent.click(screen.getByRole("checkbox", {name:/Confirmo que puedo publicar/}));
  fireEvent.click(screen.getByRole("button", { name: "Subir foto de Blanco" }));
  await act(async()=>{fireEvent.change(fileInput, { target: { files: [f("blanco1"), f("blanco2")] } });});
  assert.ok(screen.getByAltText("Negro — foto 1")); assert.ok(screen.getByAltText("Blanco — foto 2"));
  assert.equal(screen.getByRole("button", {name:/Crear|Guardar/}).disabled, true);
  fireEvent.click(screen.getByRole("checkbox", {name:/Confirmo que puedo publicar/}));
  fireEvent.click(screen.getByRole("button", { name: /Crear|Guardar/ }));
  await new Promise(r => setTimeout(r, 30));
  assert.ok(sent, "se llamó a createGarment");
  assert.equal(sent.photosApproved, true);
  assert.equal(sent.photoFilesByColor.Negro.length, 1);
  assert.equal(sent.photoFilesByColor.Blanco.length, 2);
  assert.notEqual(sent.photoFilesByColor.Negro[0], sent.photoFilesByColor.Blanco[0]);
});

test("formulario: quitar un color descarta sus fotos", () => {
  const { container } = render(<NewGarmentModal companyId="c1" userName="Ana" products={[]} warehouseProducts={[]} locations={[]} canManageWarehouse onClose={() => {}} onCreated={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: /^Color$/ }));
  const inp = screen.getByLabelText("Nuevo color");
  fireEvent.change(inp, { target: { value: "Negro" } }); fireEvent.keyDown(inp, { key: "Enter" });
  fireEvent.click(screen.getByRole("button", { name: "Subir foto de Negro" }));
  fireEvent.change(container.querySelector('input[type="file"]:not([capture])'), { target: { files: [f("n")] } });
  assert.ok(screen.getByAltText("Negro — foto 1"));
  fireEvent.click(screen.getByRole("button", { name: "Quitar color Negro" }));
  assert.equal(screen.queryByAltText("Negro — foto 1"), null);
  assert.equal(screen.queryByRole("button", { name: "Subir foto de Negro" }), null);
  void within;
});

test("Alta desde Excel conserva el código y costo en inventario sin registrar una compra",async()=>{
  await createGarment("c1",{...base,cost:25,variants:[{...V("S","Negro"),barcode:"001200"}]});
  assert.equal(inserted[0].cost,25);
  assert.equal(inserted[0].barcode,"001200");
  assert.equal(inserted[0].presentations[0].barcode,"001200");
});

test("El alta de almacén inserta una variante y distribuye cada entrada a su ubicación",async()=>{
  const calls=[];
  globalThis.__fakeSupabase.rpc=async (fn,args)=>{calls.push([fn,args.p_qty,args.p_to_location_id]);return {data:"ok"};};
  const result=await createGarment("c1",{...base,destination:"almacen",variants:[{...V("M","Gris"),qty:5,barcode:"0021",
    locations:[{locationId:"A",locationName:"Uno",qty:2},{locationId:"B",locationName:"Dos",qty:3}]}]});
  assert.equal(inserted[0].barcode,"0021");
  assert.equal(result.stockErrors.length,0);
  assert.deepEqual(calls,[["add_warehouse_movement",2,"A"],["add_warehouse_movement",3,"B"]]);
});

test("la nueva prenda oculta costos y márgenes según el permiso financiero", () => {
  const props = {companyId:"c1", userName:"Ana", products:[], warehouseProducts:[], locations:[], onClose:()=>{}, onCreated:()=>{}};
  const {rerender} = render(<NewGarmentModal {...props} />);
  assert.equal(screen.queryByText(/^Costo \(/),null);
  rerender(<NewGarmentModal {...props} canPurchase />);
  const cost = screen.getByText(/^Costo \(/).parentElement.querySelector("input");
  const price = screen.getByText(/^Precio de venta/).parentElement.querySelector("input");
  fireEvent.change(cost, {target:{value:"51"}});
  fireEvent.change(price, {target:{value:"100"}});
  assert.equal(screen.queryByText(/Ganancia por prenda/),null);
  assert.ok(screen.getByText(/se registrará como compra/));
  rerender(<NewGarmentModal {...props} canPurchase canViewFinance />);
  assert.ok(screen.getByText(/Ganancia por prenda/));
});

test("Sin confirmación no se envían imágenes ni se registra la prenda", async () => {
  await assert.rejects(createGarment("c1", { ...base, photosApproved:undefined, variants:[V("S","Rojo")], photoFiles:[f("interna")] }), /uso público/);
  assert.equal(uploads.length,0);
  assert.equal(inserted,null);
});

test("Misma imagen en varios colores se sube una sola vez por prenda",async()=>{
 const files=()=>[f("uno"),f("uno")];
 await createGarment("c1",{...base,variants:[V("S","Negro"),V("L","Azul")],photoFilesByColor:{Negro:files(),Azul:files()}});
 assert.equal(uploads.length,1);
 assert.equal(inserted[0].photos.length,1);
 assert.deepEqual(inserted[0].photos,inserted[1].photos);
 await uploadGarmentPhotos("c2","st1",files(),true);
 assert.equal(uploads.length,2);
});
test("Las transferencias respetan el orden, el formato, el máximo y la autorización",async()=>{
 let peak=0,active=0;
 globalThis.__fakeSupabase.storage.from=()=>({
   upload:async(path,blob,options)=>{
     active++;peak=Math.max(active,peak);
     assert.equal(options.contentType,"image/webp");
     assert.equal(options.cacheControl,"86400");
     assert.ok(path.endsWith(".webp"));
     await new Promise(r=>setTimeout(r,blob.name==="0"?20:1));
     uploads.push([path,blob.name]);
     active--;return {};
   },
   getPublicUrl:path=>({data:{publicUrl:uploads.find(x=>x[0]===path)[1]}})
 });
 const photos=Array.from({length:7},(_,i)=>new File([String(i)],String(i),{type:"image/webp"}));
 await assert.rejects(uploadGarmentPhotos("c1","style",photos,false));
 assert.equal(uploads.length,0);
 const result=await uploadGarmentPhotos("c1","style",photos,true);
 assert.equal(peak,2);
 assert.deepEqual(result.urls,["0","1","2","3","4","5"]);
});
