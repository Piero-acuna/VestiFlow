# VestiFlow 2.11.1 · Gestión de tienda de ropa

## Reservas con datos de contacto y adelanto

En la base de VestiFlow con la caja 0046 instalada, guarda una copia y ejecuta `supabase/migrations/0051_acceso_reservas.sql`. Incluye la lógica de 0050 y reemplaza vf_ops sin modificar las cuentas, los permisos ni las reservas. Si usas migraciones automáticas, mantén el orden del historial. Publica el código y recarga las pestañas abiertas.

El dueño tiene acceso. En una cuenta de empleado, el dueño debe otorgar Registrar ventas desde Panel → Equipo → Editar permisos → Movimientos y guardar los permisos. Esta autorización incluye las ventas y los cobros. Si el empleado no debe vender, deja el permiso desactivado. Cuando falta el permiso en el perfil, el formulario de alta ya no determina el acceso de una cuenta existente.

En Reservas y vales, escribe el nombre y el teléfono (de 7 a 15 dígitos), elige una prenda, cantidad y vencimiento. Deja en blanco el adelanto si no recibiste dinero. Para registrar efectivo abre tu turno desde Reservas y vales o desde Movimientos. El botón de apertura de Reservas conserva el formulario. La reserva y el ingreso se guardan juntos o se cancelan juntos si hay un error. Los usuarios autorizados a vender pueden ver el contacto.

El total del formulario usa el precio actual antes de descuentos. Al cobrar en Movimientos, agrega la prenda y selecciona la reserva. Verifica el saldo después de aplicar las promociones. Si los adelantos superan el importe final, el sistema bloquea la venta. Cancelar una reserva pagada requiere un turno abierto y registrar la devolución del efectivo.

## Reparación del panel de facturación de 2.10.1 (solo si está pendiente)

1. Respalda la base de VestiFlow. Con 0047 o 0048 instalada, ejecuta una vez `docs/VestiFlow_Reparar_Facturacion.sql` en el editor SQL del proyecto correspondiente. El script instala 0048 si falta y aplica 0049. Si ya lo ejecutaste, omite ambas migraciones individuales. Si gestionas las migraciones con CLI, usa solo las migraciones pendientes hasta 0049 en orden y omite el script combinado.
2. Comprueba que contador, configuracion e historial devuelvan true. Son verificaciones de permisos en la base. La conexión real de Vercel se prueba por separado.
3. En Vercel revisa el entorno que usas. SUPABASE_URL y VITE_SUPABASE_URL deben apuntar al mismo proyecto. Si falta SUPABASE_URL, el servidor ahora usa VITE_SUPABASE_URL. SUPABASE_SERVICE_ROLE_KEY debe ser la clave privada del mismo proyecto, solo en el servidor. No uses la clave pública ni pongas la privada en una variable VITE_.
4. Publica el contenido de VestiFlow incluyendo api y vercel.json. Vuelve a desplegar tras cambiar las variables. Entra como dueño y abre Panel → Facturación. Deben aparecer los proveedores y el historial o su mensaje de lista vacía. Si falla, revisa el nuevo aviso antes de cambiar credenciales del emisor.

Consulta [la guía de configuración](docs/FACTURACION_2_10.md) antes de emitir.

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

Para instalar el historial completo utiliza las migraciones hasta 0051. Coordina la actualización con el despliegue de la interfaz y las funciones de servidor. No vuelvas a ejecutar el historial SQL sobre una base existente. Los scripts locales de preparación de base pueden borrar y recrear bases de pruebas.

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
