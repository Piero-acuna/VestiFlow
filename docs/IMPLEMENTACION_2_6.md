# VestiFlow 2.6

El menú de la tienda conserva Inicio, Inventario, Movimientos, Almacén, Proveedores, Promociones y Reservas y vales según los permisos. La consola de administración de la plataforma sigue restringida. El plan cuesta S/ 80 por 30 días.

## Instalación

1. Respalda la base y conserva las variables de entorno. Prepara una copia de pruebas y termina los turnos abiertos en la versión anterior si requieres su arqueo. Exporta los comprobantes que necesites consultar fuera del sistema y revisa los saldos de puntos pendientes.
2. Verifica el historial de migraciones. Si ya tienes 0044, ejecuta solamente supabase/migrations/0045_simplificar.sql una vez. Si tienes 0043, primero aplica 0044_vestiflow.sql y luego 0045_simplificar.sql. Ambos archivos están en el ZIP. Evita repetir scripts anteriores. Las pruebas SQL solo se ejecutan en una base desechable.
3. Ejecuta `npm ci` y `npm run build`. Publica la interfaz y las funciones del servidor de la misma versión durante la misma ventana de mantenimiento. Elimina las rutas antiguas de emisión y configuración electrónica si tu despliegue conserva archivos de versiones anteriores. Recarga las sesiones.
4. Comprueba una venta con promoción, una reserva con adelanto y una devolución con vale. Repite la actualización en producción una vez verificada la copia. Para regresar antes de recibir ventas nuevas, restaura la base y la aplicación anteriores en conjunto.

## Operación

En Movimientos agrega la prenda y confirma el pago directamente. Se quitaron el requisito de turno y la emisión de documentos. Se mantienen los medios de pago de la venta. La devolución desde Historial permite generar un vale.

En Reservas y vales escribe una referencia breve, selecciona la prenda y registra el adelanto. Al vender, agrega la variante al carrito y selecciona la reserva correspondiente. Las reservas anteriores conservan los adelantos y usan el nombre anterior como referencia.

Se retiraron el directorio de clientes y los puntos. Las campañas por cumpleaños y límites por cliente quedan pausadas y excluidas del cálculo. Los descuentos manuales quedan reservados al titular. Se conservan las tallas de los productos y las compras normales a proveedores. Se retiraron la matriz de compras, los reportes de finanzas y metas y las comisiones. El historial anterior queda almacenado en la base, sin acceso desde las pantallas retiradas.
