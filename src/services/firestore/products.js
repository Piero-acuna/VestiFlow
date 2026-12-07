// ─────────────────────────────────────────────────────────────────────────────
// src/services/firestore/products.js — versión Supabase
// El ajuste de stock (adjustProductStock) ahora es una función RPC atómica
// (ver supabase/migrations/0003_functions.sql) en vez de un runTransaction.
// ─────────────────────────────────────────────────────────────────────────────
import { supabase, paramsToSnake, assertNoError, rowsToCamel, uniqueChannelName, subscribeToChannel } from "./shared";
import { getLocalDateTimeParams } from "../../utils/localDateTime";
import { logError } from "../../utils/logger";

export async function addProduct(companyId, product) {
  const payload = { ...paramsToSnake(product), company_id: companyId };
  const { data, error } = await supabase.from("products").insert(payload).select("id").single();
  assertNoError(error, "addProduct");
  return data.id;
}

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

/**
 * Suscripción al historial de UN producto (equivalente a la subcolección
 * history/ de Firestore, ahora filtrada por product_id).
 */
export function subscribeToProductHistory(companyId, productId, onData, maxEntries = 50) {
  let cancelled = false;

  async function fetchAll() {
    const { data, error } = await supabase
      .from("product_history")
      .select("*")
      .eq("company_id", companyId)
      .eq("product_id", productId)
      .order("created_at", { ascending: false })
      .limit(maxEntries);
    if (error) {
      logError("[supabase] subscribeToProductHistory:", error);
      return;
    }
    if (!cancelled) onData(rowsToCamel(data));
  }

  fetchAll();
  let debounceTimer = null;
  const scheduleFetch = () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(fetchAll, 300);
  };
  function buildChannel() {
    return supabase
      .channel(uniqueChannelName(`product_history:${productId}`))
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "product_history", filter: `product_id=eq.${productId}` },
        scheduleFetch
      )
      .subscribe();
  }
  const unsubscribeChannel = subscribeToChannel({ buildChannel, refetch: fetchAll });

  return () => {
    cancelled = true;
    if (debounceTimer) clearTimeout(debounceTimer);
    unsubscribeChannel();
  };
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
