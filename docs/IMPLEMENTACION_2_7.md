# VestiFlow 2.7 · Caja en Movimientos y resumen de Almacén

El menú lateral permanece igual que en 2.6. El plan único sigue en S/ 80 por 30 días. Las instrucciones para operar sin turno de versiones anteriores quedan reemplazadas por esta guía.

## Instalación

1. Respalda la base. Verifica la última migración aplicada y prepara un entorno de prueba.
2. Desde 0045 ejecuta una sola vez `supabase/migrations/0046_caja_movimientos.sql` en el editor SQL de Supabase. Si estás en 0043 o 0044, aplica antes, en orden, solo las migraciones pendientes hasta 0045. La 0045 retira los módulos independientes según la versión 2.6. La 0046 inicia un historial de turnos nuevo y conserva los registros anteriores sin recalcularlos.
3. Instala con `npm ci`, configura el entorno según el README y ejecuta `npm run build`. Publica la interfaz y las funciones de servidor en la misma ventana de mantenimiento que la migración. Recarga las sesiones. La pantalla anterior no envía el identificador del turno.
4. Valida los flujos de abajo antes de publicar en producción. Los archivos de tests/sql son solo para bases desechables.

## Movimientos

En Registrar Venta, selecciona Abrir turno e ingresa el fondo inicial, incluso si es cero. Se puede armar el carrito con la caja cerrada. Confirmar Venta requiere el turno propio vigente. Para registrar adelantos o reembolsos monetarios, abre también el turno en Movimientos. Los ingresos y retiros de caja chica requieren motivo.

Para cerrar declara el efectivo físico. El resultado muestra el efectivo esperado y la diferencia, junto con los cobros digitales. Por ejemplo, con S/ 100 iniciales, S/ 20 en efectivo y S/ 30 en Yape, se esperan S/ 120 físicos. Los vales usados no duplican los cobros. Los adelantos se cuentan al recibirlos. Los pagos a proveedores no se descuentan automáticamente de este turno. Si se usa efectivo de caja para un gasto, registra el retiro con su motivo.

El titular tiene acceso a Cajas de empleados para revisar y cerrar turnos activos y a Historial de turnos para consultar arqueos cerrados. El servidor verifica empresa, usuario y permisos.

## Almacén

Las tarjetas resumen costo, productos, ubicaciones y agotados. La venta potencial usa las cantidades y precios registrados. La ganancia es la venta potencial menos el costo y el margen es la ganancia dividida por la venta potencial. Si faltan costos o precios, se marca la estimación incompleta. Los importes solo se muestran con permiso financiero.
