// ─────────────────────────────────────────────────────────────────────────────
// src/services/firestore/warehouse.js — versión Supabase
// ─────────────────────────────────────────────────────────────────────────────
import { supabase, paramsToSnake, assertNoError, subscribeToCollection } from "./shared";
import { getLocalDateTimeParams } from "../../utils/localDateTime";

export function subscribeToLocations(companyId, onData) {
  return subscribeToCollection(companyId, "warehouse_locations", onData, "name");
}

export async function addLocation(companyId, data) {
  const payload = { ...paramsToSnake(data), company_id: companyId };
  const { data: row, error } = await supabase.from("warehouse_locations").insert(payload).select("id").single();
  assertNoError(error, "addLocation");
  return row.id;
}

export async function updateLocation(companyId, locationId, data) {
  const { error } = await supabase
    .from("warehouse_locations")
    .update(paramsToSnake(data))
    .eq("id", locationId)
    .eq("company_id", companyId);
  assertNoError(error, "updateLocation");
}

export async function deleteLocation(companyId, locationId) {
  const { error } = await supabase.from("warehouse_locations").delete().eq("id", locationId).eq("company_id", companyId);
  assertNoError(error, "deleteLocation");
}

export function subscribeToWarehouseStock(companyId, onData) {
  return subscribeToCollection(companyId, "warehouse_stock", onData, "updatedAt");
}

export function subscribeToWarehouseMovements(companyId, onData, limit = 500) {
  // limit=500: es un historial que solo crece — HistorialTab.jsx únicamente
  // filtra/muestra una lista, no calcula ningún total histórico completo,
  // así que traer solo los 500 movimientos más recientes no cambia nada que
  // se vea, y evita descargar años de movimientos en cada carga.
  return subscribeToCollection(companyId, "warehouse_movements", onData, "createdAt", limit);
}

export function subscribeToWarehouseProducts(companyId, onData) {
  return subscribeToCollection(companyId, "warehouse_products", onData, "name");
}

export async function updateWarehouseProduct(companyId, productId, data) {
  const { error } = await supabase
    .from("warehouse_products")
    .update(paramsToSnake(data))
    .eq("id", productId)
    .eq("company_id", companyId);
  assertNoError(error, "updateWarehouseProduct");
}

// La base rechaza el borrado si queda stock en cualquier ubicación.
export async function deleteWarehouseProduct(companyId, productId) {
  const { error } = await supabase.rpc("delete_warehouse_product", {
    p_company: companyId,
    p_product_id: productId,
  });
  assertNoError(error, "deleteWarehouseProduct");
}

/** Registra un movimiento y ajusta stock — todo en una sola RPC atómica. */
async function recordMovement(companyId,requestId,type,product,origin,destination,qty,reason,user){
  const {data,error}=await supabase.rpc("vf_movimiento_almacen",{
    p_company:companyId,p_request:requestId,p_type:type,p_product:product,p_origin:origin || null,
    p_destination:destination || null,p_qty:qty,p_reason:reason?.trim() || "",p_user:user || null
  });
  assertNoError(error,"recordMovement");
  return data;
}

export async function addWarehouseMovement(companyId, {
  requestId,
  type, productId, productName, sku, qty,
  fromLocationId, fromLocationName,
  toLocationId, toLocationName,
  reason, userName,
  packName, packQty, packPrice,
}) {
  if(requestId) return recordMovement(companyId,requestId,type,productId,fromLocationId,toLocationId,qty,reason,userName);
  const { clientDate, clientTime } = getLocalDateTimeParams();
  const { data, error } = await supabase.rpc("add_warehouse_movement", {
    p_company: companyId,
    p_type: type,
    p_product_id: productId,
    p_product_name: productName,
    p_sku: sku,
    p_qty: qty,
    p_from_location_id: fromLocationId || null,
    p_from_location_name: fromLocationName || null,
    p_to_location_id: toLocationId || null,
    p_to_location_name: toLocationName || null,
    p_reason: reason || "",
    p_user_name: userName,
    p_pack_name: packName || null,
    p_pack_qty: packQty || null,
    p_pack_price: packPrice || null,
    p_client_date: clientDate,
    p_client_time: clientTime,
  });
  assertNoError(error, "addWarehouseMovement");
  return data; // id del movimiento
}

export async function sendWarehouseToInventory(companyId, {
  requestId, warehouseProductId, locationId, packCount, storeProductId, reason, userName,
}) {
  return recordMovement(companyId,requestId,"envio_inventario",warehouseProductId,locationId,storeProductId,packCount,reason,userName);
}
