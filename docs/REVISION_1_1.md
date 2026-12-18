# Revisión de VestiFlow 1.1

## Cambios y alcance

| Área | Cambio | Cómo comprobarlo |
|---|---|---|
| Interfaz | Se conservan la marca, el fondo azul oscuro y el ámbar. Hay foco visible de teclado, navegación adaptable y un encabezado renovado en Inicio. | Prueba el menú y las filas de inventario con Tab y Enter. |
| Inventario | Tarjetas interactivas, filtro de categoría, búsqueda combinada y sugerencias por variante. En móvil el SKU aparece debajo de la prenda. | Filtra una talla, abre el plan y compara la cantidad con el mínimo. |
| Excel | La exportación sigue los filtros. Si falla la descarga se informa en Inventario. | Compara un archivo filtrado y otro con los filtros limpios. |
| Punto de venta | El carrito actualiza las existencias disponibles cuando cambia el catálogo. Los colores de los artículos recientes utilizan el mínimo de la variante. | Cambia el stock en otra sesión de prueba y revisa el límite del carrito. |
| Historial | Fechas locales por día, semana y mes. Se excluyen ventas canceladas a proveedores de los ingresos del historial. | Verifica el cambio de domingo a lunes y compara los totales tras una cancelación. |
| Mercado Pago | Se eliminó la importación de una tarifa inexistente y se comprueban moneda, ID e importe antes de aplicar una suscripción. | Usa únicamente credenciales de prueba y una tarifa definida por la empresa. |

## Comprobaciones efectuadas

- Instalación de dependencias en Linux, compilación de producción y ESLint sin errores ni advertencias del código.
- 166 pruebas de API y 141 de interfaz y lógica, incluidas las de reposición, exportación de datos y fechas en horario de Lima.
- Chromium con servicios simulados. 33 comprobaciones de flujo y 46 de políticas del navegador. Se verificó además la pantalla de inventario con datos ficticios a 375 y 1280 píxeles y se leyó el archivo Excel descargado.
- PostgreSQL 17 local con sustitutos de Auth y Storage. Se aplicaron 45 archivos de migración hasta 0043. La comparación de 32 llamadas RPC con las firmas SQL no detectó diferencias. Se ejecutaron los guiones de prendas, facturación, límites de solicitudes y errores de aplicación sin errores SQL reportados.

Se revisó la estructura del proyecto y se aplicaron análisis automatizados y pruebas, con revisión manual de los flujos modificados. No se certificó cada línea ni se probaron los servicios externos en producción, impresoras físicas o lectores reales. El historial reciente de movimientos conserva su límite de 500 transacciones y no sustituye un reporte contable histórico.

## Próximas mejoras, en orden recomendado

1. **Cierre de caja por turno.** Registrar apertura, ingresos y devoluciones por efectivo, Yape y transferencia. Comparar el efectivo contado con el esperado, exigir un motivo de diferencia y guardar responsable y hora.
2. **Reposición desde almacén.** Cruzar talla y color con existencias disponibles por ubicación. Separar la propuesta de traslado de la compra pendiente para evitar comprar dos veces.
3. **Descuentos autorizados.** Aplicar topes por rol desde el servidor. Guardar precio original, descuento y responsable, y calcular las devoluciones sobre el importe pagado.
4. **Rotación por variante.** Medir ventas netas de devoluciones en 30, 60 y 90 días, consultar el histórico completo y distinguir stock inmovilizado de productos recién recibidos.
5. **Mantenimiento.** Separar edición, etiquetas y ajustes de inventario en componentes independientes. Consolidar las dos familias de páginas legales tras verificar cuál debe publicarse.
