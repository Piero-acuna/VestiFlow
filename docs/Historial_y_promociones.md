# Guía de tienda · VestiFlow 2.31.0

## Aplicar 2×1

1. En Promociones, elige un nombre, selecciona 2 × 1 y establece las fechas de inicio y fin.
2. Para aplicar a toda la tienda, deja la compra mínima en cero, conserva «Todos / sin filtro» y mantén desmarcada la opción de limitar horario, margen, antigüedad o usos. Si eliges una variante, solo cuentan unidades de esa variante. Para combinar varias tallas de una categoría, filtra por categoría y deja la variante y la talla sin filtro.
3. Pulsa Activar promoción. En Probar promociones, elige una prenda y dos unidades. Se consulta la cotización del servidor sin cobrar, reservar, consumir usos ni descontar stock. Esta simulación utiliza una sola variante y no valida la disponibilidad física para vender.
4. En Movimientos, añade al carrito tanto las unidades pagadas como las bonificadas. Revisa el nombre, el ahorro y el total antes de confirmar. Si cambia el horario mientras el carrito está abierto, pulsa Actualizar promociones.

| Cantidad a S/ 50 por unidad | Total con 2×1 | Total con 3×2 |
|---|---|---|
| 1 | S/ 50 | S/ 50 |
| 2 | S/ 50 | S/ 100 |
| 3 | S/ 100 | S/ 100 |
| 4 | S/ 100 | S/ 150 |
| 5 | S/ 150 | S/ 200 |
| 6 | S/ 150 | S/ 200 |

El cálculo existente usa el menor precio de las unidades elegibles por cada grupo completo. Si llevas una prenda de S/ 80 y otra de S/ 50, ambas elegibles, el 2×1 descuenta S/ 50. Gana el descuento de mayor importe, sin acumulación. El servidor vuelve a validar los precios al cobrar.

«En horario» solo indica que coinciden las fechas y las horas de Lima. Los límites de usos se cuentan por ticket. Días sin venta también exige antigüedad de la prenda. Un margen mínimo puede impedir una oferta que deja muy poca utilidad. Si necesitas modificar una campaña anterior, crea otra y pausa la anterior cuando corresponda. Esta versión no cambia campañas guardadas.

## Conservar y descargar el historial

En una sesión normal de dueño, abre Movimientos → Historial y pulsa Descargar movimientos CSV. El archivo incluye las ventas, compras y devoluciones disponibles del periodo, incluidas las ventas a proveedores cuando el plan lo permite. Recorre todas las páginas sin aplicar los filtros de pantalla. El botón Excel conserva su funcionamiento independiente por plan y registros cargados.

El aviso aparece en Inicio y en Historial al cumplirse cinco meses desde el registro. Es un aviso dentro de la aplicación. No se envían correos. Cada día se toma como referencia el calendario de Lima. Un movimiento del 28 de enero genera aviso desde el 28 de junio y sale del CSV de seis meses el 28 de julio. Si no existe el mismo día del mes de destino, se usa el último día de ese mes.

Al inicio del mes en Lima, Historial muestra únicamente movimientos desde el día 1 hasta hoy. En Buscar por fecha o prenda puedes elegir una fecha, un intervalo o un nombre parcial sin fecha. Limpiar filtros vuelve al mes en curso. Se muestra la hora registrada o, si falta, la hora de creación en Lima. No hay borrado físico ni cambio en las políticas de acceso. Los registros originales, las existencias y la información contable se conservan. El CSV es un reporte de movimientos. No permite restaurar una base completa.

## Instalación

Publicar la carpeta VestiFlow completa con release/verification.json y los archivos de bloqueo correspondientes. Esta actualización no requiere SQL adicional para instalaciones con la 0068. No incluye datos de clientes, copias de producción ni claves. Las pruebas de promociones con PostgreSQL se ejecutan en la base local de ensayo y revierten los datos sintéticos.
