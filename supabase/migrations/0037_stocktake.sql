-- ═══════════════════════════════════════════════════════════════════════════
-- 0037_stocktake.sql — CONTEO FÍSICO DE INVENTARIO (tienda de ropa)
--
-- Contar el stock real de las prendas y corregir las diferencias en un solo
-- paso, dejando rastro. Reglas:
--   · Permiso editar_productos (el mismo de adjust_product_stock).
--   · Atómico y con bloqueo de filas (en orden de id: sin deadlocks).
--   · NO pisa a ciegas: cada ítem trae `expected` (el stock que la persona vio al
--     contar). Si mientras tanto cambió (una venta, una compra), esa prenda se
--     OMITE y se devuelve en `conflicts` para recontarla.
--   · Cada corrección entra en product_history como 'Ajuste +' / 'Ajuste -' con
--     la nota "Conteo físico": así las mermas siguen el mismo camino contable
--     que ya usa el sistema (egreso por merma en el historial).
-- ═══════════════════════════════════════════════════════════════════════════
create or replace function public.record_stocktake(
  p_company     uuid,
  p_items       jsonb,      -- [{ "productId": "<uuid>", "expected": 12, "counted": 10 }, ...]
  p_user_name   text,
  p_note        text default null,
  p_client_date date default null
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_date date := coalesce(p_client_date, current_date);
  v_note text := 'Conteo físico' || coalesce(' — ' || nullif(trim(p_note), ''), '');
  v_ids uuid[];
  v_item jsonb;
  v_row record;
  v_counted numeric; v_expected numeric; v_diff numeric;
  v_adjusted int := 0; v_plus numeric := 0; v_minus numeric := 0; v_same int := 0;
  v_conflicts jsonb := '[]'::jsonb;
  v_found int;
begin
  if not public.has_perm(p_company, 'editar_productos') then
    raise exception 'No autorizado.';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'No hay prendas contadas.';
  end if;
  if jsonb_array_length(p_items) > 1000 then
    raise exception 'Máximo 1000 prendas por conteo; divide el conteo por secciones.';
  end if;

  -- Validar el payload completo antes de tocar nada.
  select array_agg((e->>'productId')::uuid) into v_ids from jsonb_array_elements(p_items) e;
  if (select count(distinct x) from unnest(v_ids) x) <> array_length(v_ids, 1) then
    raise exception 'Hay prendas repetidas en el conteo.';
  end if;
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_counted := (v_item->>'counted')::numeric;
    if v_counted is null or v_counted < 0 or v_counted > 1000000 then
      raise exception 'Cada cantidad contada debe estar entre 0 y 1000000.';
    end if;
  end loop;

  -- Bloqueo en orden de id (evita deadlocks entre dos conteos simultáneos).
  select count(*) into v_found from (
    select 1 from public.products where company_id = p_company and id = any(v_ids) order by id for update
  ) l;
  if v_found <> array_length(v_ids, 1) then
    raise exception 'Alguna prenda del conteo ya no existe o no es de tu empresa.';
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_counted  := (v_item->>'counted')::numeric;
    v_expected := (v_item->>'expected')::numeric;
    select id, name, stock, min_stock into v_row from public.products
      where id = (v_item->>'productId')::uuid and company_id = p_company;

    if v_expected is not null and v_row.stock is distinct from v_expected then
      v_conflicts := v_conflicts || jsonb_build_object('productId', v_row.id, 'name', v_row.name,
                                                       'expected', v_expected, 'current', v_row.stock);
      continue;
    end if;

    v_diff := v_counted - v_row.stock;
    if v_diff = 0 then v_same := v_same + 1; continue; end if;

    update public.products
       set stock = v_counted, status = public._stock_status(v_counted, v_row.min_stock), updated_at = now()
     where id = v_row.id;
    insert into public.product_history (company_id, product_id, date, action, qty, user_name, note)
      values (p_company, v_row.id, v_date, case when v_diff > 0 then 'Ajuste +' else 'Ajuste -' end, abs(v_diff), p_user_name, v_note);

    v_adjusted := v_adjusted + 1;
    if v_diff > 0 then v_plus := v_plus + v_diff; else v_minus := v_minus + abs(v_diff); end if;
  end loop;

  return jsonb_build_object('adjusted', v_adjusted, 'unchanged', v_same,
                            'units_plus', v_plus, 'units_minus', v_minus, 'conflicts', v_conflicts);
end;
$$;

revoke all on function public.record_stocktake(uuid, jsonb, text, text, date) from public, anon;
grant execute on function public.record_stocktake(uuid, jsonb, text, text, date) to authenticated;
