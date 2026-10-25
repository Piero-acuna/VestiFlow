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
| A-10 | Info | `is_subscription_active(p_company)` se puede ejecutar para cualquier UUID de empresa (dice si su suscripción está activa). Los UUID no son adivinables. | Abierto, bajo riesgo. Ver "Recomendaciones". |
| A-11 | Info | `npm audit`: 8 avisos (6 altos), **todos en herramientas de desarrollo/compilación** (vite en modo dev, cadena de tailwind 3). Nada del paquete que corre en producción. `xlsx` ya está en 0.20.3 (versión corregida). | Abierto. `npm audit fix` resuelve vite; tailwind 4 es un cambio mayor. |
| A-12 | Info | **Anular un lote borra su egreso** de `transactions` (queda constancia en el propio lote: quién, cuándo, motivo). | Decisión de diseño; ver "Recomendaciones". |
| A-13 | Info | Las compras no usan clave de idempotencia: un reintento de red tras un timeout podría registrar dos veces. El botón se desactiva mientras se envía. | Abierto, bajo. |
| A-14 | Info | HSTS sin `includeSubDomains`/`preload`. | Abierto, opcional. |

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
3. Recorre en navegador, con la base local (`docs/BASE_DE_DATOS_LOCAL.md`): prenda nueva, compra, lote, clasificación, devolución, importar/exportar Excel, etiquetas y fotos (esta última con Storage real: solo se probó con un simulador).
4. A-10: si quieres cerrarlo, haz que `is_subscription_active` devuelva `false` cuando `p_company` no sea la empresa del usuario que llama (salvo `service_role`), y vuelve a correr las dos suites SQL.
5. A-12: si prefieres que el gasto anulado siga visible, en vez de borrar la transacción agrega una marca `voided` y exclúyela en los reportes (requiere tocar el historial y los gráficos).
6. A-13: si las compras se hacen con mala conexión, agrega un `request_id` único por envío y una restricción única en la base.
7. `npm audit fix` para vite; planifica la migración a tailwind 4.

## Límites de esta auditoría
No se probó contra tu proyecto real de Supabase ni en un navegador; Docker no estaba disponible, así que el Auth y el Storage reales se simularon. No se revisó la configuración del panel de Supabase/Vercel (políticas de contraseñas, SMTP, protección de ramas, variables de entorno en producción). Tampoco es una prueba de penetración externa.
