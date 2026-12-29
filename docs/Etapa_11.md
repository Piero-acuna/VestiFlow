# VestiFlow 2.28.0

## Actualización de una base con 0067

1. Verificar el proyecto y el respaldo antes de actualizar. Usar solo supabase/migrations/0068_cierre_reservas.sql. El instalador consolidado es exclusivo para bases vacías.
2. Ejecutar la migración antes del despliegue. Si detecta una definición de vf_ops incompatible, se detiene sin reemplazarla. Comparar la versión instalada con las migraciones anteriores antes de continuar.
3. Publicar el paquete con release/verification.json. Confirmar la versión mostrada al iniciar sesión y recargar las sesiones anteriores.
4. Confirmar en una cuenta de prueba que Start permite atender las reservas que quedaron activas. Sin reservas activas vuelve a aparecer el aviso para mejorar el plan.
5. Ante un problema de interfaz, la versión 2.27.0 es compatible con las columnas anteriores, pero volverá a ocultar las reservas en Start. Conservar vf_log y los movimientos de caja. Evitar volver a cobrar una venta cuya respuesta se perdió.

## Reservas anteriores

En Reservas, abrir turno para recibir o devolver efectivo. Elegir Ir a venta para cargar la prenda y revisar el saldo tras descontar el adelanto. Si el adelanto supera el nuevo total, devolver el exceso antes de cobrar. Para liberar la prenda, cancelar la reserva y reembolsar el importe registrado. En Start no se admiten nuevos adelantos ni nuevas reservas. El cierre exige permiso de venta y una plaza habilitada.

## Administración y conciliación

Al abrir Administración SaaS o pulsar Actualizar se recalculan los casos por revisar. El umbral operativo de 30 minutos sirve para priorizar la revisión, sin declarar fallido el cobro. El contador incluye todos los casos y la tabla muestra hasta 100, empezando por los más antiguos. Se incluyen también los estados unknown, charged y refund_failed. Los últimos pagos tienen su propia lista independiente.

Buscar el ID completo en metadata.paymentId y validar companyId, importe, moneda, referencia de cargo y estado con Culqi. Revisar en el libro de pagos si ya se acreditó el periodo o si existe un reembolso. Si la información es insuficiente, mantener el caso en revisión. La pantalla no genera cobros, devoluciones ni ampliaciones de suscripción. Al cambiar el estado del pago por el flujo autorizado, pulsar Actualizar.

## Pruebas reproducibles

Ejecutar npm run test:release en una copia limpia con dependencias instaladas y PostgreSQL local disponible. El ensayo de base crea su propio clúster desechable. Nunca usar los archivos de tests/sql sobre una tienda. La prueba cierre_0068.sql cubre la transición, los reintentos y la cola de pagos. Las pruebas de interfaz se encuentran en reservas.test.jsx y admin-pagos.test.jsx.

Se cotejaron 15 dependencias directas de ejecución y 18 de desarrollo con el archivo de bloqueo y las versiones instaladas. Testing Library declara los tipos de React y React DOM. PostCSS forma parte de la compilación de Tailwind y Vite. Se mantuvieron estas dependencias. El análisis del grafo comprueba módulos desconectados y no cubre todas las ramas internas. No se consultó el registro remoto de avisos de seguridad.
