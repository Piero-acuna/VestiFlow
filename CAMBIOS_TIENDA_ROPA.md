# Vestiflow — adaptación a tienda de ropa

**Migración nueva:** `supabase/migrations/0035_apparel_variants_and_assorted_lots.sql` (aplícala ANTES de desplegar el frontend).
Pruebas SQL: `PGUSER=postgres ./tests/sql/run_apparel.sh` (Postgres local desechable, nunca producción).

## Qué incluye
- **Marca:** Invenxio → Vestiflow en la interfaz, páginas legales, comprobantes, manifest, API y nombres de archivos Excel.
  Se dejaron igual a propósito: el correo `soporte@invenxio.com`, las claves internas de localStorage (`invenxio_*`) y la variable `INVENXIO_API_URL` (ahora también acepta `VESTIFLOW_API_URL`).
- **Prendas con variantes** (talla × color): una fila de producto por variante, mismo `style_id`.
- **Inventario → + Prenda**, vista **agrupada por prenda** (se expande a sus tallas/colores) y búsqueda por nombre/SKU/talla/color.
- **Importar Excel** (nueva plantilla `Vestiflow_Plantilla_Prendas`): una fila = una variante; mismo Nombre = misma prenda; si la prenda ya existe, agrega variantes nuevas.
- **Proveedores → Compra:** Prenda conocida y Lote surtido (con clasificación por partes y **anulación** de lotes sin clasificar).
- **Proveedores → Devolución:** se puede devolver desde el **Piso de venta** o desde una ubicación de **Almacén** (nueva función `return_floor_to_supplier`; cancelar una devolución repone el stock donde salió).
- **Logo:** ícono de camisa (SVG, PNG 192/512, apple-touch-icon, favicon) y en Login/páginas legales.

## Segunda revisión (mejoras)
- **Editar prendas** (Inventario y Almacén): se puede cambiar nombre de la prenda (se aplica a todas sus variantes), talla y color; en Inventario también agregar/quitar **fotos** (valen para toda la prenda). Almacén ya no muestra cajas/packs/kilos en prendas.
- **SKU únicos:** "Nueva Prenda" avisa si algún SKU ya existe en el catálogo de destino.
- **Etiquetas imprimibles** (50×30 mm): nombre, talla/color, código de barras y precio; por prenda o todas sus variantes según stock. Ficha de la prenda → "Imprimir".
- **Exportar inventario a Excel** (mismas columnas que la plantilla de importación).
- **Panel de Inicio:** alerta de lotes surtidos por clasificar; textos de alertas en "prendas / piso de venta". Los lotes se suscriben una sola vez (en `InventorySystem`).
- **Historial de la prenda:** "Lote surtido" y "Devolución anulada" ahora se muestran como entradas (antes salían en rojo como salidas).
- **Tests:** 13 pruebas nuevas de utilidades (`tests/frontend/apparel.test.jsx`), pruebas SQL de los inserts reales del frontend, y se corrigió el test de registro de Login (estaba desactualizado: ahora exige aceptar Términos).

## Limpieza de código de abarrotes (borrado)
- **Vencimientos/caducidad** fuera de toda la interfaz: punto de venta (selector de lote), Inventario (insignias y fechas), Almacén (productos y movimientos), alertas del encabezado y del panel de inicio. Archivos borrados: `utils/expiry.js`, `services/firestore/expiryLots.js`, `components/shared/ExpiryLotsEditor.jsx`.
- **Duplicados por costo:** borrados `utils/productDuplicates.js` y `cleanupZeroStock*` (frontend). En la base, la 0035 elimina `cleanup_zero_stock_products` y `cleanup_zero_stock_warehouse_products`: eran SECURITY DEFINER y dejaban borrar productos con stock 0 a quien solo tenía `registrar_compras`, saltándose `eliminar_registros`.
- La tabla `product_expiry_lots` y sus migraciones (0022/0023) **se dejaron** en la base para no perder datos históricos; ya nada las lee ni escribe.
- **Bug corregido (punto de venta):** el recibo de cada venta se generaba SIN número de comprobante (se calculaba pero no se pasaba). Ahora se imprime con su número.
- Props sin uso quitadas (`suppliers` en Inventario, `partyLabel` en el recibo térmico).

## Auditoría y correcciones de seguridad
Informe completo: `docs/AUDITORIA_VESTIFLOW.md`. Corregido en esta ronda: stock fantasma por INSERT directo, funciones de limpieza con permisos de más, CSP que bloqueaba las fotos, migraciones con versión duplicada (`00191`/`00201`) y `0021` no idempotente, estadísticas del proveedor editables, proveedores de otra empresa aceptados en compras/lotes/devoluciones, y 17 tests de cobro desactualizados (precio). Regresión final: frontend 77/77, API 130/130, SQL ropa 74 verificaciones, SQL original OK.

## Base de datos local
- Guía: `docs/BASE_DE_DATOS_LOCAL.md` (app completa con Supabase CLI + Docker, o solo SQL con `scripts/local-db.sh`).
- `0021_unit_type_peso.sql` ahora es idempotente (antes rompía `db reset` en una base nueva).
- La 0035 agrega una política de lectura al bucket de fotos: sin ella el dueño no podía borrar sus propias fotos (lo detectó la prueba).
- `.gitignore` nuevo (el proyecto no tenía): excluye `.env*`, `node_modules`, `dist`.

## Pendiente / a confirmar
- Pantallas nuevas no probadas en navegador; fotos no probadas con Storage real (sí sus políticas, con un stub).
- Anular un lote **borra** su egreso del historial (queda constancia en el lote).
- Migraciones `0019`/`0020` renombradas a `00191`/`00201`: si usas `supabase migration repair`, registra las versiones nuevas (ver `docs/BASE_DE_DATOS_LOCAL.md`).
- Los tests de cobro ya pasan (eran de un precio antiguo); aun así, valida un cobro real con tarjeta de prueba en staging antes de lanzar.
- Sigue existiendo (se usa para productos antiguos): configuración de cajas/packs/kilos al editar productos de Almacén sin variantes, y el editor de presentaciones en Inventario.
- Rotar las claves que venían en `.env.local`.
