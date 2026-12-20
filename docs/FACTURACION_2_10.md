# VestiFlow 2.10 · Facturación

## Actualización desde 2.9

1. Respalda la base y comprueba la última migración aplicada. Prueba primero en una copia. Con la base al día hasta 0047, ejecuta una sola vez el contenido de `supabase/migrations/0048_facturacion.sql` en el editor SQL de Supabase. La copia suelta y la del ZIP son idénticas.
2. Conserva las variables existentes de Vercel. Configura los secretos adicionales solo en el servidor, sin prefijo VITE_. Despliega la interfaz y la carpeta api juntas. Vite por sí solo no ejecuta las funciones de Vercel.
3. Entra como dueño y abre Panel → Facturación. Revisa la empresa activa. Completa los datos internos, elige el formato y guarda. Comprueba una venta de prueba con turno abierto y reimprime desde Historial. Para 58 o 80 mm, configura la impresora en el sistema y verifica el papel en el diálogo de impresión. El PDF y el ticket internos no acreditan emisión electrónica.

## Emisión electrónica opcional

La actualización conserva las tablas anteriores. Los perfiles, documentos y contadores electrónicos antiguos no se importan al nuevo registro. Las series nuevas empiezan en 1 y el contador se comparte por empresa y serie entre ambientes y proveedores. Antes de emitir, verifica los últimos correlativos y utiliza series independientes sin uso previo. Haz las pruebas en otra base. Si necesitas continuar una serie anterior, deja la emisión desactivada hasta conciliar su numeración.

- Para guardar credenciales de SUNAT directo o APIsPERU, define EINVOICE_ENCRYPTION_KEY con 32 bytes aleatorios codificados en 64 caracteres hexadecimales. Puedes generarla localmente con `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Consérvala en un gestor privado. EINVOICE_ENCRYPTION_KEY_ID usa k1 por defecto. Cambiar o perder la clave sin conservar la anterior impide leer las credenciales.
- DECOLECTA_TOKEN permite la consulta opcional de DNI y RUC. También puedes completar los datos manualmente.
- Directo a SUNAT requiere el certificado y su contraseña. En producción completa además el usuario SOL secundario y su contraseña. Valida primero en Pruebas. Las notas y bajas se ofrecen para el emisor directo.
- Para APIsPERU, verifica el RUC y el entorno en la cuenta del proveedor antes de usar su token. La etiqueta de ambiente local por sí sola no garantiza que el proveedor esté en pruebas.
- FacturaLibre opera solo en producción. El administrador debe configurar FACTURALIBRE_TOKEN y FACTURALIBRE_EMPRESAS con un objeto JSON que asocie cada UUID completo con un RUC exclusivo como texto. Verificar esa asociación local no confirma una emisión en el proveedor.
- Solo el dueño configura perfiles. Al activar uno se desactiva el anterior. Borrar una configuración afecta al proveedor y ambiente elegidos y conserva los documentos. Los datos del comprobante interno se borran por separado.

## Operación

Al habilitar la emisión, selecciona boleta o factura en la venta, revisa los datos del cliente y los importes antes de confirmar. La venta se guarda antes del envío electrónico. Si falla la emisión, consulta su estado antes de reintentar y evita registrar de nuevo la venta. Se requieren todas las líneas del ticket, importes positivos y ausencia de devoluciones. Comprueba especialmente las promociones con artículos gratuitos.

La validación local incluyó PostgreSQL, la interfaz adaptable y un PDF de venta simulado. Quedan pendientes la impresión en hardware y la prueba integral con las credenciales de la empresa. El paquete no contiene secretos ni activa producción.
