import { supabase, assertNoError } from "./shared";
import { getLocalDateTimeParams } from "../../utils/localDateTime";

/**
 * Resumen agregado (ventas/compras de hoy, últimos movimientos, ranking de
 * productos) calculado EN la base de datos — ver
 * 0014_dashboard_summary_and_indexes.sql y useDashboardTransactionsSummary().
 * Reemplaza, solo para el Dashboard, la descarga de la tabla `transactions`
 * completa que antes hacía falta para lo mismo.
 */
export async function getDashboardTransactionsSummary(companyId) {
  const { clientDate } = getLocalDateTimeParams();
  const { data, error } = await supabase.rpc("dashboard_transactions_summary", {
    p_company: companyId,
    p_client_date: clientDate,
  });
  assertNoError(error, "getDashboardTransactionsSummary");
  return data; // { salesToday, purchasesToday, recent, topProductsAgg }
}

/**
 * Devolución (total o parcial) de una venta a un cliente. Requiere el permiso
 * eliminar_registros. `restock`: si la prenda vuelve al piso de venta
 * (false para prendas defectuosas). Ver supabase/migrations/0036_customer_returns.sql.
 * @returns {{ transaction_id:string, refund:number, restocked:boolean }}
 */
export async function recordCustomerReturn(companyId, { transactionId, qty, restock, refundMethod, reason, requestId }) {
  const {data,error}=await supabase.rpc("vf_ops",{p_company:companyId,p_action:"return",
    p_data:{id:transactionId,qty,restock,method:refundMethod,note:reason},p_request:requestId});
  if(error) throw new Error(error.message);
  return data;
}
