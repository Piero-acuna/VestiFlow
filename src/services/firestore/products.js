// ─────────────────────────────────────────────────────────────────────────────
// src/services/firestore/products.js — versión Supabase
// El ajuste de stock (adjustProductStock) ahora es una función RPC atómica
// (ver supabase/migrations/0003_functions.sql) en vez de un runTransaction.
// ─────────────────────────────────────────────────────────────────────────────
import { supabase, paramsToSnake, assertNoError } from "./shared";
import { getLocalDateTimeParams } from "../../utils/localDateTime";


export async function updateProduct(companyId, productId, data) {
  const { error } = await supabase
    .from("products")
    .update(paramsToSnake(data))
    .eq("id", productId)
    .eq("company_id", companyId);
  assertNoError(error, "updateProduct");
}

export async function deleteProduct(companyId, productId) {
  const { error } = await supabase.from("products").delete().eq("id", productId).eq("company_id", companyId);
  assertNoError(error, "deleteProduct");
}

/** Ajuste manual de stock — RPC atómica con row-lock (ver 0003_functions.sql). */
export async function adjustProductStock(companyId, productId, { type, qty, user }) {
  const { clientDate } = getLocalDateTimeParams();
  const { data, error } = await supabase.rpc("adjust_product_stock", {
    p_company: companyId,
    p_product_id: productId,
    p_type: type,
    p_qty: qty,
    p_user_name: user,
    p_client_date: clientDate,
  });
  assertNoError(error, "adjustProductStock");
  return data; // nuevo stock
}

/**
 * Conteo físico: corrige el stock de varias prendas a lo contado, en una sola
 * operación atómica. `expected` = lo que la persona vio en pantalla; si una
 * prenda cambió entretanto (venta/compra) se OMITE y vuelve en `conflicts`.
 * Ver supabase/migrations/0037_stocktake.sql.
 * @returns {{ adjusted:number, unchanged:number, units_plus:number, units_minus:number, conflicts:Array }}
 */
export async function recordStocktake(companyId, { items, userName, note }) {
  const { clientDate } = getLocalDateTimeParams();
  const { data, error } = await supabase.rpc("record_stocktake", {
    p_company: companyId, p_items: items, p_user_name: userName, p_note: note || null, p_client_date: clientDate,
  });
  assertNoError(error, "recordStocktake");
  return data;
}
