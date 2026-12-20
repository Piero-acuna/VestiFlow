# VestiFlow 2.10 · Gestión de tienda de ropa

Esta versión incorpora **Panel → Facturación**. Si ya aplicaste 0047, ejecuta solo 0048_facturacion.sql. Consulta [la guía de configuración](docs/FACTURACION_2_10.md) antes de emitir.

## Panel → Dispositivos

Las preferencias se guardan por usuario y empresa en este navegador. Las preferencias antiguas compartidas quedan sin asignar. Configura de nuevo el equipo y guarda los cambios. Para terminales de uso compartido, activa las preferencias temporales antes de guardar. Se borran al recargar o cerrar sesión. El modo temporal afecta solo a estas preferencias.

1. Activa el lector y elige el tipo y la conexión. Si funciona como teclado USB o Bluetooth, enfoca Probar lector y escanea un código con terminador Enter. Guarda y repite en el buscador de Movimientos para añadir la prenda al carrito.
2. Activa la impresora y pulsa Imprimir ticket de prueba. Selecciona la impresora instalada en el diálogo del sistema y comprueba la salida en papel. La prueba no registra ventas ni emite comprobantes fiscales. Los datos Wi-Fi son de referencia y no abren una conexión directa de red.
3. Olvidar lector u Olvidar impresora quita solo la preferencia seleccionada. Los permisos del navegador y los emparejamientos del sistema se gestionan por separado.

## Actualización desde versiones anteriores
La versión 2.8 integra el panel de una columna, las restricciones del plan único de S/ 80 y el cálculo de renovación anticipada. Aplica 0047_prueba_anticipada.sql antes de publicar. Si estabas en 0046, aplica 0047 y después 0048. La migración conserva los días de prueba en pagos futuros y no altera los cobros anteriores. Prueba primero en una copia de la base. Los documentos 2.6 y 2.7 describen las versiones anteriores.

## Instalar en una carpeta nueva

Conserva tu carpeta anterior y su configuración privada. El paquete contiene el código fuente, las pruebas y las migraciones. Se excluyen el historial Git, las claves locales y las dependencias compiladas para otra máquina.

1. Descomprime el ZIP y abre una terminal en la carpeta VestiFlow. Se probó con Node.js 24 y npm.
2. Ejecuta `npm ci` con conexión a Internet.
3. Copia tu archivo privado `.env.local` anterior a esta carpeta o usa `.env.local.example` como guía. Para iniciar la interfaz se necesitan la URL de Supabase y la clave pública de tu entorno de pruebas. No agregues claves privadas al código ni al repositorio.
4. Ejecuta `npm run dev` y abre la dirección que indique Vite. Las funciones de servidor de la carpeta api requieren un entorno compatible con Vercel y sus variables. Vite por sí solo sirve la interfaz.
5. Para compilar ejecuta `npm run build`. Antes de publicar, valida el inicio de sesión, los permisos y una venta en un entorno de prueba.

Esta actualización requiere la migración 0048 sobre una base al día hasta 0047. Coordina la actualización con el despliegue de la interfaz y las funciones de servidor. No vuelvas a ejecutar el historial SQL sobre una base existente. Los scripts locales de preparación de base pueden borrar y recrear bases de pruebas.

## Usar el plan de reposición

En Inventario, busca por nombre, talla, color, código o SKU y elige una categoría. Las tarjetas indican cuántas variantes de esa selección están en cada estado. Pulsa una tarjeta para filtrar. Limpiar restablece la vista.

Pulsa **Plan de reposición** para ver primero los agotados. La sugerencia por variante es el mínimo más una unidad menos las existencias, con un piso de cero. Si hay 2 prendas y el mínimo es 4, se sugieren 3 para llegar a 5. Este criterio coincide con la alerta de stock bajo de la base. Solo considera el piso de venta. Excluye productos por peso y no descuenta unidades del almacén. Verifica si corresponde trasladar o comprar antes de pedir al proveedor.

**Exportar reposición** genera una lista de trabajo en Excel sin costos. No la uses como plantilla de importación. **Exportar** en la vista normal incluye todas las coincidencias, incluso las filas aún no desplegadas. El costo solo se incluye con permiso financiero. Usa Limpiar antes de exportar el catálogo completo.

## Cobros y servicios

El plan único cuesta **S/ 80.00 por 30 días** por empresa. El precio se define en `src/config/pricing.js`. El pago se inicia desde el Panel del titular con Culqi. El servicio opcional de Mercado Pago también utiliza PEN y el mismo importe. La variable anterior de tarifa USD ya no se usa. Se mantiene la prueba gratuita existente y la renovación anticipada.

Publica juntos la interfaz y las funciones de servidor de la misma versión. Si existían enlaces o pagos en dólares pendientes en Mercado Pago, concílialos antes del cambio. El nuevo receptor solo acredita pagos de S/ 80.00. El paquete no modifica suscripciones ni datos históricos al descomprimirlo.

No compartas el ZIP original si contiene credenciales. Si salió de tu control, rota las claves privadas expuestas y actualiza las variables del servidor.

## Verificación

- `npm run lint` revisa el código y `npm test` ejecuta las pruebas de API e interfaz.
- `npm run test:browser` compila en una carpeta temporal con configuración simulada y ejecuta las pruebas de Chromium. Se verificó en Linux con OpenSSL. Para Windows utiliza WSL con dependencias instaladas dentro de Linux.
- Consulta [la revisión y las mejoras propuestas](docs/REVISION_1_2.md). Los documentos anteriores reflejan versiones previas.
