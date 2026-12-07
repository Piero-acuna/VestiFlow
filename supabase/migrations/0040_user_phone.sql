-- ─────────────────────────────────────────────────────────────────────────────
-- 0040_user_phone.sql
-- Celular del usuario (Panel → Mis Datos → "Celular · Agregar").
--
-- Cada usuario (Dueño o empleado) puede editar SOLO su propio celular. No se abre
-- ningún UPDATE directo: la política users_update es solo del Dueño y el trigger
-- enforce_users_update limita qué columnas puede tocar, así que el cambio pasa
-- por esta función (SECURITY DEFINER, fija el usuario con auth.uid()).
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.users
  add column if not exists phone text;

alter table public.users drop constraint if exists users_phone_format;
alter table public.users
  add constraint users_phone_format
  check (phone is null or phone ~ '^\+?[0-9 ()-]{6,20}$');

create or replace function public.set_my_phone(p_phone text)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
begin
  if auth.uid() is null then
    raise exception 'No autorizado.' using errcode = '42501';
  end if;
  if v_phone is not null and v_phone !~ '^\+?[0-9 ()-]{6,20}$' then
    raise exception 'El celular no es válido. Usa solo números (puedes iniciar con +).' using errcode = '22023';
  end if;

  update public.users
     set phone = v_phone, updated_at = now()
   where id = auth.uid();
  if not found then
    raise exception 'No se encontró tu perfil.' using errcode = 'P0002';
  end if;
  return v_phone;
end;
$$;

revoke all on function public.set_my_phone(text) from public, anon;
grant execute on function public.set_my_phone(text) to authenticated;
