# Auditoría de Vestiflow (adaptación a tienda de ropa)

**Alcance:** base de datos (permisos, RLS, funciones, aislamiento entre empresas), API en Vercel, configuración de seguridad (CSP/cabeceras), secretos, dependencias, y revisión crítica del código nuevo (variantes, compras, lotes, devoluciones, fotos, importación, etiquetas).
**Método:** (1) consultas automáticas sobre el esquema completo en un Postgres local con las 35 migraciones; (2) pruebas dinámicas de ataque como cajero, empleado y dueño de otra empresa; (3) revisión estática de código; (4) `npm audit`; (5) regresión completa.
**Resultado de la regresión final:** compilación OK · frontend 77/77 · API 130/130 · SQL ropa 74 verificaciones sin errores inesperados · SQL original (suscripciones y concurrencia) sin errores.

## Hallazgos

| # | Severidad | Hallazgo | Estado |
|---|-----------|----------|--------|
| A-1 | **Alta** (operativa) | El `.env.local` que se compartió contiene claves reales: secreto de Culqi, token de Mercado Pago, `SERVICE_ROLE_KEY` de Supabase, `ADMIN_SECRET` y clave de Resend. | **Pendiente: rotarlas tú** (no se pueden revocar desde aquí). El zip entregable no incluye el archivo. |
| A-2 | Media | **Stock fantasma:** un empleado con *solo* `crear_productos` podía insertar una prenda con `stock = 5000` por API, sin historial ni compra, y venderla. El UPDATE de stock ya estaba bloqueado (0028); el INSERT no. Reproducido. | **Corregido** (0035, trigger: el stock inicial por API siempre es 0; las funciones sí cargan stock). |
| A-3 | Media | Dos funciones `cleanup_zero_stock_*` (SECURITY DEFINER) permitían a quien solo tenía `registrar_compras` borrar productos con stock 0, saltándose `eliminar_registros`. Ya no se usaban. | **Corregido** (0035 las elimina). |
| A-4 | Media | La **CSP** (`vercel.json`) no incluía el Storage de Supabase en `img-src`: las fotos de prendas habrían quedado bloqueadas en producción. | **Corregido.** |
| A-5 | Media (funcional) | Dos pares de migraciones con el mismo número (`0019`, `0020`). El CLI de Supabase usa el número como versión: `db reset` fallaba por clave duplicada. Además, `0021` no era idempotente y rompía una base nueva. | **Corregido** (renombradas a `00191`/`00201`, `0021` idempotente). Verificado: el esquema resultante es el mismo (solo cambia la posición de una columna). |
| A-6 | Baja | Las estadísticas del proveedor (`total_orders`, `total_spent`) se podían editar por API. | **Corregido** (0035, trigger). |
| A-7 | Baja | Compras, lotes y devoluciones aceptaban el `supplier_id` de **otra empresa** (no filtraba datos, pero dejaba referencias cruzadas y estadísticas ajenas). Reproducido. | **Corregido** (0035, validación en las tres funciones). |
| A-8 | Baja | Punto de venta: el número de comprobante se calculaba pero no se pasaba al recibo; las boletas salían sin número. | **Corregido.** |
| A-9 | Baja | 17 tests de cobro (Culqi) fallaban: tenían el precio antiguo fijo (S/ 62,99) y el plan ya cuesta S/ 65,99. El código de cobro rechazaba correctamente el monto distinto. | **Corregido** (los tests leen el precio de la configuración). |
| A-10 | Info | `is_subscription_active(p_company)` se podía ejecutar para cualquier UUID de empresa. | **Corregido** (0039): quien llama por la API solo puede preguntar por SU empresa; para otra responde `false`. Los triggers de escritura (que usan la empresa de la fila) y `service_role` no cambian. |
| A-11 | Info | `npm audit`: avisos en dependencias (vite, zod, dompurify, postcss-selector-parser). | **Corregido:** el lockfile se actualizó con versiones menores/parches (vite 8.1.4→8.3.8, zod 4.3.6→4.6.7, dompurify 3.4.16→3.4.18, postcss-selector-parser 6.1.4→6.1.6): `npm audit` = **0 vulnerabilidades**; compila y pasan todas las pruebas. |
| A-12 | Info | Anular un lote **borraba** su egreso sin más rastro que el propio lote. | **Corregido** (0039): antes de borrarlo se guarda una **copia completa** de la fila en `voided_transactions` (con motivo, quién y cuándo; solo la ve quien tiene métricas financieras; no se puede borrar ni editar desde la API). Las finanzas siguen sin contar el egreso anulado. |
| A-13 | Info | Sin clave de idempotencia: un reintento tras un corte de red podía registrar dos veces una venta, compra, lote o devolución. | **Corregido** (0039): `record_sale`, `record_garment_purchase`, `record_assorted_purchase`, `record_customer_return` y `return_floor_to_supplier` aceptan `p_request_id`. Mismo envío repetido → el servidor devuelve el resultado de la primera vez (probado con dos sesiones simultáneas: una sola venta). Misma clave con otros datos → se rechaza. Una operación que falla no guarda la clave. El frontend la genera por operación y la reutiliza en los reintentos. |
| A-14 | Info | HSTS sin `includeSubDomains`. | **Corregido** (`max-age=31536000; includeSubDomains`; sin `preload` a propósito: es un compromiso difícil de deshacer). Si tienes algún subdominio sin HTTPS, quítalo antes de desplegar. |

## Verificado y sin hallazgos
- **RLS:** las 20 tablas con `company_id` tienen RLS; el dueño de una empresa **no ve ninguna fila** de otra (0 fugas). Storage igual.
- **Funciones privilegiadas:** ninguna SECURITY DEFINER sin `search_path` fijo; ninguna ejecutable por `anon` ni `PUBLIC`.
- **Aislamiento por función:** se llamaron como otra empresa todas las funciones con parámetro `p_company`; todas rechazan con "No autorizado" (salvo A-10).
- **Escrituras directas:** cajero y dueño no pueden insertar/editar/borrar `transactions`, `product_history`, `warehouse_movements`, `warehouse_stock`, `supplier_sales`, `sales`, `subscriptions`, ni elevar su propio rol. El cajero tampoco puede editar `products` ni `suppliers`.
- **API:** todos los endpoints validan método, tienen límite de uso por IP/usuario, el webhook de Mercado Pago verifica firma, y los secretos van por variables de entorno. Sin `eval`, `innerHTML` ni `dangerouslySetInnerHTML`; el HTML de las etiquetas escapa los datos.
- **Build de producción:** el único JWT embebido es la clave `anon` (pública por diseño), no la de servicio.
- **Fotos:** bucket limitado a JPG/PNG/WebP de hasta 2 MB (sin SVG), subida y borrado solo dentro de la carpeta de la propia empresa y con permiso de productos.
- **Código nuevo:** cantidades enteras, bloqueo de fila en compras/clasificación/devoluciones, no se puede clasificar más de lo comprado, no se descuenta más stock del existente, cancelar dos veces no repone doble.

## Recomendaciones (en orden)
1. **Rota las claves** de A-1 hoy, y revisa los registros de acceso de Supabase/Culqi por uso inusual.
2. Antes de lanzar, **valida el cobro con tarjetas de prueba** de Culqi en un entorno de staging (los tests con simulación pasan, pero no sustituyen un cobro real).
3. Recorre en navegador, con la base local (`docs/BASE_DE_DATOS_LOCAL.md`): prenda nueva, compra, lote, clasificación, devolución, conteo, importar/exportar Excel, etiquetas, comprobantes y fotos (estas últimas con Storage real: solo se probaron con un simulador).
4. Aplica las migraciones `0035` a `0039` en orden y vuelve a desplegar.
5. Si algún subdominio de tu dominio no usa HTTPS, quítalo o corrígelo antes de activar HSTS con `includeSubDomains` (A-14).
6. Descuentos, cierre de caja, reportes y facturación electrónica: ver `docs/FALTANTES_Y_ROADMAP.md`.

## Límites de esta auditoría
No se probó contra tu proyecto real de Supabase ni en un navegador; Docker no estaba disponible, así que el Auth y el Storage reales se simularon. No se revisó la configuración del panel de Supabase/Vercel (políticas de contraseñas, SMTP, protección de ramas, variables de entorno en producción). Tampoco es una prueba de penetración externa.


---

# Segunda auditoría — completitud, seguridad y manejo de errores
**Alcance:** devoluciones de clientes (0036), conteo físico (0037), agregar variantes, precio masivo, eliminar prenda, importación/exportación, y revisión transversal de errores. **Métodos nuevos:** invariantes de integridad en la base (15), comparación automática de **cada** llamada `rpc()` del frontend con la firma real de la función (27 llamadas), verificación de tablas `.from()`, pruebas de concurrencia reales (dos sesiones a la vez), y pruebas de ataque a las funciones nuevas.
**Resultado final:** compilación OK · frontend 87/87 · API 130/130 · SQL ropa 170 verificaciones sin errores · concurrencia OK (ventas, devoluciones, numeración e idempotencia) · invariantes 19/19 en 0 · firmas RPC 27/27 · `npm audit` 0 vulnerabilidades.

| # | Severidad | Hallazgo | Estado |
|---|-----------|----------|--------|
| B-1 | **Alta** (funcional) | **No existía devolución ni anulación de ventas.** `cancel_sale` existía en la base pero ninguna pantalla la llamaba y opera sobre `sales`, no sobre las ventas reales (`transactions`). Una tienda de ropa necesita devolver y cambiar. | **Corregido** (0036). Decisión contable: la devolución es un movimiento nuevo de hoy que **resta de ingresos**; no reescribe la venta. Exige `eliminar_registros`; reembolso exacto (la suma nunca supera el total); no se devuelve más de lo vendido; dos devoluciones simultáneas de la misma unidad → solo una (probado con dos sesiones reales). |
| B-2 | Media | La búsqueda por una letra ("polo **l**") encontraba cualquier prenda con una "l" en el nombre. Afecta Inventario, compras, conteo y punto de venta. | **Corregido** (una letra suelta debe ser una palabra completa; 2+ caracteres siguen siendo subcadena). |
| B-3 | Media | Importación de Excel sin límites: un archivo enorme congelaba la pestaña y disparaba miles de llamadas seguidas. | **Corregido:** máximo 5 MB y 2000 filas, con mensaje claro. |
| B-4 | Baja | El estado de stock ("Agotado/En Stock") dependía de lo que mandara quien insertaba la fila; las invariantes lo detectaron en filas de prueba. | **Corregido** (0035: el estado siempre se deriva del stock). |
| B-5 | Baja | Código muerto: `createUserProfile` llamaba a `join_company`, una función que la migración 0026 **eliminó a propósito** por seguridad. Nadie la usaba, pero fallaría si alguien la llamara. | **Eliminado.** |
| B-6 | **Media** | **Reimpresión de comprobantes:** cada reimpresión pedía un número **nuevo** y el original no se guardaba; una venta de varias prendas (una fila por línea) se reimprimía como recibos sueltos. | **Corregido** (0038). El número se guarda por recibo y lo comparten todas sus líneas; reimprimir devuelve el MISMO número, imprime el recibo completo y lo marca «COPIA»; el contador solo avanza al asignar (sin saltos). Atómico con candado por empresa: dos impresiones simultáneas reciben el mismo número (probado con dos sesiones). Las ventas anteriores a la migración reciben número en su primera reimpresión (no se puede recuperar el que se entregó). |
| B-7 | Baja | Conteo físico: si se vendía una prenda mientras se contaba, un conteo "a ciegas" habría pisado el stock. | **Diseñado y probado:** cada ítem lleva el stock que se vio; si cambió, se omite y se pide recontar. |
| B-8 | Info | Rendimiento: las listas dibujaban todas las filas. | **Corregido:** la lista principal muestra de a 100 con «Mostrar más» (se reinicia al buscar o filtrar); el conteo físico ya estaba limitado a 300 filas visibles. |
| B-9 | Info | Pequeñas fugas: URL de vista previa de fotos no liberada al quitarla en la edición; exportación a Excel sin manejo de error. | **Corregido.** |

## Verificado (segunda ronda)
- **Atacando las funciones nuevas:** el cajero no puede devolver ni contar; el dueño de otra empresa no puede devolver ventas ni contar prendas ajenas; cantidades decimales, negativas, repetidas o excesivas se rechazan; un `UPDATE` directo de `returned_qty` no cambia nada; las devoluciones solo se aplican a ventas.
- **Integridad (15 invariantes):** sin stock negativo, sin devoluciones huérfanas, `returned_qty` = suma de devoluciones, reembolsos ≤ total de la venta, lotes coherentes con su bitácora y su egreso, sin variantes duplicadas, sin referencias entre empresas, y estadísticas de proveedor = suma de sus compras.
- **Contratos frontend ↔ base:** las 27 llamadas `rpc()` coinciden con las firmas reales (`tests/sql/check_rpc_signatures.py`); todas las tablas usadas existen.
- **Aislamiento entre empresas:** 20 tablas sin fugas; todas las funciones nuevas y antiguas rechazan a una empresa ajena (salvo el hallazgo informativo A-10 de la primera auditoría).
- **Ventas (`record_sale`, redefinida para guardar el id de la prenda):** el cajero puede vender; stock insuficiente se rechaza; un carrito de 2 líneas con la 2.ª sin stock se revierte completo; el precio manipulado en el carrito se ignora (manda el servidor); dos ventas simultáneas de la última unidad → una sola.
- **Manejo de errores:** todas las acciones nuevas muestran un mensaje legible, desactivan el botón mientras guardan, y las que son por partes (alta con fotos y stock, clasificación, precio masivo) informan **qué** quedó a medias en vez de fallar en silencio.

## Pendientes de esta ronda
Los faltantes de `docs/FALTANTES_Y_ROADMAP.md` (descuentos, cierre de caja, reportes, facturación electrónica). Siguen vigentes los de la primera auditoría: rotar claves (A-1), validar un cobro real, y recorrer las pantallas con la base local.
