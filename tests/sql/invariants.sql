-- Invariantes de integridad: cada consulta debe devolver 0. Correr DESPUÉS de run_apparel.sh:
--   psql -d t_apparel -f tests/sql/invariants.sql
\pset tuples_only on
\echo '== Invariantes de integridad (cada consulta debe devolver 0 filas) =='
select 'I1 stock negativo en products: '||count(*) from public.products where stock < 0;
select 'I2 stock negativo en warehouse_stock: '||count(*) from public.warehouse_stock where qty < 0;
select 'I3 returned_qty > qty en ventas: '||count(*) from public.transactions where returned_qty > qty;
select 'I4 devolución sin venta original: '||count(*) from public.transactions where type='devolucion_cliente' and ref_transaction_id is null;
select 'I5 suma devuelta (movimientos) ≠ returned_qty de la venta: '||count(*) from public.transactions v where v.type='venta' and v.returned_qty <> coalesce((select sum(d.qty) from public.transactions d where d.ref_transaction_id=v.id and d.type='devolucion_cliente'),0);
select 'I6 reembolsos acumulados > total de la venta: '||count(*) from public.transactions v where v.type='venta' and coalesce((select sum(d.total) from public.transactions d where d.ref_transaction_id=v.id),0) > v.total;
select 'I7 lote: qty_classified ≠ suma de assorted_lot_items: '||count(*) from public.assorted_lots l where l.qty_classified <> coalesce((select sum(i.qty) from public.assorted_lot_items i where i.lot_id=l.id),0);
select 'I8 lote clasificado/anulado con estado incoherente: '||count(*) from public.assorted_lots l where (l.status='clasificado' and l.qty_classified<>l.qty_total) or (l.status='pendiente' and l.qty_classified>=l.qty_total) or (l.status='anulado' and l.qty_classified>0);
select 'I9 lote activo sin su egreso en transactions: '||count(*) from public.assorted_lots l where l.status<>'anulado' and not exists (select 1 from public.transactions t where t.lot_id=l.id and t.type='compra');
select 'I10 lote anulado que aún tiene egreso: '||count(*) from public.assorted_lots l where l.status='anulado' and exists (select 1 from public.transactions t where t.lot_id=l.id);
select 'I11 egreso de lote ≠ total del lote: '||count(*) from public.assorted_lots l join public.transactions t on t.lot_id=l.id where t.total<>l.total;
select 'I12 status de stock incoherente (stock=0 y status<>Agotado): '||count(*) from public.products where stock=0 and status<>'Agotado';
select 'I13 variantes duplicadas (mismo style+talla+color): '||count(*) from (select 1 from public.products where style_id is not null group by company_id,style_id,lower(coalesce(size,'')),lower(coalesce(color,'')) having count(*)>1) x;
select 'I14 transacciones con proveedor de otra empresa: '||count(*) from public.transactions t join public.suppliers s on s.id=t.supplier_id where s.company_id<>t.company_id;
select 'I15 proveedor: total_spent ≠ suma de sus compras (diferencias): '||count(*) from public.suppliers s where abs(s.total_spent - coalesce((select sum(t.total) from public.transactions t where t.supplier_id=s.id and t.type='compra'),0)) > 0.01;
select 'I16 número de comprobante cuyo movimiento no existe: '||count(*) from public.receipt_numbers r where (r.source_type='transaction' and not exists (select 1 from public.transactions t where t.id=r.source_id)) or (r.source_type='supplier_sale' and not exists (select 1 from public.supplier_sales s where s.id=r.source_id));
select 'I17 número mayor que el contador de la empresa: '||count(*) from public.receipt_numbers r where r.number > coalesce((select value from public.invoice_counters c where c.company_id=r.company_id),0);
select 'I18 el mismo número usado en tipos distintos (venta/compra vs proveedor): '||count(*) from (select company_id, number from public.receipt_numbers group by company_id, number having count(distinct source_type) > 1) x;
select 'I19 recibo con líneas de TIPOS distintos (venta mezclada con compra): '||count(*) from (select r.company_id, r.number from public.receipt_numbers r join public.transactions t on t.id=r.source_id where r.source_type='transaction' group by r.company_id, r.number having count(distinct t.type) > 1) x;
