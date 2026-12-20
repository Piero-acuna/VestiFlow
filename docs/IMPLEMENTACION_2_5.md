# VestiFlow 2.5 · Guía de instalación y aceptación

Se mantiene el plan único de S/ 80 por 30 días. Las promociones de la tienda afectan a la mercadería. La tarifa de la plataforma sigue siendo independiente.

## Actualización desde la versión 1.2

1. Haz un respaldo recuperable de la base y conserva la versión anterior con sus variables privadas. Prepara primero una copia de pruebas. Comprueba que la última migración instalada sea 0043. Si faltan migraciones, revisa el historial antes de continuar.
2. En la carpeta descomprimida usa Node 24 y ejecuta `npm ci`. Configura las variables del entorno de prueba según el README. Ejecuta `npm run build`. Prepara la interfaz y las funciones de api para publicar juntas.
3. Detén temporalmente las operaciones. En el editor SQL del proyecto de prueba ejecuta completo y una sola vez `supabase/migrations/0044_vestiflow.sql`. El SQL adjunto por separado es idéntico. Evita repetir los archivos PENDIENTES. Los scripts de tests/sql crean datos ficticios y son exclusivos de bases desechables.
4. Publica la aplicación y las funciones de la misma versión, recarga las sesiones y verifica los flujos de abajo. La migración restringe las llamadas antiguas de venta y devolución. Una pantalla anterior abierta podría fallar al cobrar. Para revertir antes de reabrir, restaura juntos el respaldo y la aplicación anterior. Si ya se registraron ventas, concilia los movimientos antes de restaurar.
5. Solo después de validar el entorno de prueba, repite el proceso de actualización en producción. El paquete por sí solo no realiza cambios remotos.

## Prueba de aceptación de una tienda

- **Caja y turnos.** Abre turno con S/ 100 de efectivo. Registra dos unidades de S/ 50 con 2×1. Cobra S/ 20 en efectivo y S/ 30 por Yape. Antes de otros movimientos deben quedar S/ 120 en caja y S/ 30 en Yape. Prueba una diferencia en el arqueo. Las compras tradicionales solo se imputan a caja si el operador tiene un turno abierto.
- **Promociones.** Configura vigencia, productos, cupón y límites. Revisa el total cotizado antes de cobrar. El servidor vuelve a calcularlo al confirmar. Prueba también precio mayorista, pack, combo y segunda unidad. Asigna el límite de descuento manual al vendedor desde metas. Sin autorización el cajero tiene límite cero.
- **Clientes.** Registra un cliente, separa una variante, recibe adelantos en efectivo y selecciona la reserva al vender esa variante al mismo cliente. Comprueba que no se venda el stock comprometido a otro cliente. Liquida o cancela las reservas manualmente. Cada S/ 10 completos por ticket genera un punto. Canjear 100 puntos cubre S/ 10.
- **Cambios.** Desde Historial devuelve una unidad, decide si regresa al stock y selecciona Vale. Usa el código en una venta nueva. Si el nuevo artículo cuesta más, cobra la diferencia. Si cuesta menos, queda saldo. Son dos operaciones vinculadas por el vale. Guarda el código de forma privada.
- **Compras.** En la matriz elige proveedor y variantes existentes, revisa cantidades y costos y confirma el lote para piso de venta. Para ingresos al almacén usa el flujo habitual de compras.
- **Finanzas.** Configura metas y comisión porcentual antes de vender. Registra gastos y abonos. Compara ventas netas, devoluciones, costo, comisión y resultado operativo para el mismo período. Donde falte costo o tasa histórica, el indicador correspondiente puede quedar sin calcular. Los saldos por cobrar y pagar tienen registro manual.
- **Documentos.** Comprueba la configuración del proveedor en pruebas. Para una devolución asociada a un documento emitido en producción revisa el pendiente de ajuste. Gestiona la nota o baja con el proveedor y registra la evidencia. Marcar un pendiente como resuelto solo actualiza el seguimiento interno. La emisión automática de notas de crédito, débito y bajas queda pendiente.
- **Administración SaaS.** La consola requiere una cuenta ya autorizada en platform_admins con empresa y suscripción vigentes. El administrador de base controla esa lista. La actualización no concede acceso. Revisa empresas, pagos e incidencias. Toda extensión manual requiere motivo. No se automatizan bloqueos ni campañas de mensajería.

## Verificación técnica

Ejecuta `npm run lint`, `npm test`, `npm run test:browser` y `npm run build`. Para las pruebas locales de fechas usa la zona America/Lima. En una base PostgreSQL desechable preparada con los esquemas de prueba de Supabase y las migraciones hasta 0044, ejecuta tests/sql/vf.sql con psql y ON_ERROR_STOP activado. Las pruebas antiguas que invocan directamente record_sale o record_customer_return como usuario pertenecen a la etapa previa a 0044.

Valida aislamiento entre empresas, permisos de caja y métricas, cierre, impresora física, conciliación y respuesta del proveedor con las credenciales de prueba de tu establecimiento antes de operar. Los ensayos locales no acreditan cobros externos ni envíos reales.
