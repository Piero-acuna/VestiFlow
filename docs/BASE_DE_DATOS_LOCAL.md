# Correr Vestiflow con una base de datos local

Hay dos formas. Elige según lo que quieras probar.

## A) App completa en tu computador (recomendada) — Supabase local con Docker
Necesitas: Docker Desktop encendido y Node 20+.

```bash
npm install
npx supabase init            # solo la primera vez (crea supabase/config.toml; no toca tus migraciones)
npx supabase start           # levanta Postgres + Auth + Storage + API en Docker
npx supabase db reset        # aplica TODAS las migraciones 0001..0035 desde cero
npx supabase status          # muestra API URL, anon key y service_role key
cp .env.local.example .env.local   # pega ahí la anon key / service_role key locales
npm run dev                  # abre http://localhost:5173
```
- Crea tu empresa desde "Crear cuenta" en la pantalla de Login. En local la confirmación de correo está desactivada por defecto.
- Los correos que mande la app (Auth) se ven en Mailpit/Inbucket: http://127.0.0.1:54324
- El bucket de fotos `product-photos` lo crea la migración 0035 (con Storage real, así que aquí sí se prueban las fotos).
- Para borrar todo y empezar limpio: `npx supabase db reset`. Para apagar: `npx supabase stop`.
- Los endpoints de `/api` (pagos, admin) corren en Vercel; localmente puedes usar `npx vercel dev` o ignorarlos: Inventario, Compras, Lotes, Devoluciones y Excel solo usan Supabase.

## B) Solo base de datos (para probar SQL) — Postgres instalado, sin Docker
```bash
PGUSER=postgres ./scripts/local-db.sh              # crea 'vestiflow_local' con todas las migraciones
PGUSER=postgres ./tests/sql/run_apparel.sh         # pruebas de ropa (variantes, compras, lotes, devoluciones, fotos)
PGUSER=postgres ./tests/sql/run.sh                 # pruebas originales (suscripciones, concurrencia)
```
Usa stubs de Supabase (auth, roles, storage), así que sirve para validar SQL y permisos, no la interfaz.
**Nunca** apuntes estos scripts a producción: borran y recrean la base.

## Cambios en migraciones que conviene saber
- `0021_unit_type_peso.sql` ahora es idempotente (antes fallaba en una base nueva con "constraint already exists" y detenía `db reset`).
- Había dos pares de migraciones con el mismo número (`0019` y `0020`, de dos diseños distintos de presentaciones). El CLI de Supabase usa ese número como versión, así que `db reset` fallaba por clave duplicada. Se renombraron `0019_product_presentations_…` → `00191_…` y `0020_record_sale_by_presentation` → `00201_…`. Aplicadas desde cero dan el mismo esquema (solo cambia la posición de una columna). Si tu base de producción ya las tiene aplicadas a mano, no hay que hacer nada; si usas `supabase migration repair`, registra las versiones nuevas.
- Detalle importante: el diseño de `0019_kits_bulk_presentations` / `0020_backfill_default_presentations` (tabla `product_presentations`, función `record_sale_v2`) **no lo usa la app**: el frontend vende con `record_sale` y `products.presentations`. Ver la auditoría.
