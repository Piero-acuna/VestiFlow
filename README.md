# VestiFlow 2.14.0 · Suscripciones con Culqi y protección de cuentas

Se conservan el descuento manual, las promociones automáticas y el cobro desde Reservas → Ir a venta. Se retiraron las páginas legales duplicadas, los componentes y servicios sin llamadas y los estilos de animación sin uso. Las páginas vigentes están en `src/components/legal`.

## Comprobaciones del proyecto

Ejecuta `npm run lint` para detectar variables e importaciones sin uso y módulos desconectados de la aplicación y de la API. El análisis recorre las importaciones dinámicas y trata las rutas públicas de Vercel como puntos de entrada. No verifica el tráfico externo.

Ejecuta `npm test`, `npm run test:browser` y `npm run build` para validar la aplicación antes de publicar.

## Base de VestiFlow ya actualizada

Las actualizaciones 0052 a 0056 ya están aplicadas en el proyecto conectado. La 0054 retira el uso de cupones en el cálculo y rechaza nuevas campañas con código para que no se conviertan en descuentos generales. En otra base que esté en 0053, la migración 0054 se detendrá si existen promociones con código. Revisa esas campañas antes de continuar.

**No ejecutes SQL en esa base al publicar esta versión.** Sube el contenido de la carpeta VestiFlow al repositorio de la aplicación, conserva las variables privadas de Vercel y publica la interfaz y api juntas. Recarga la página y comprueba el turno activo antes de cobrar. Evita duplicar adelantos recibidos fuera de la aplicación.

- La versión 2.12.1 retira los vales de Reservas, ventas y devoluciones. En Promociones se conserva el registro completo al mostrar las campañas. La versión publicada debe actualizarse para reflejar los cambios.
- El formulario de reservas calcula el descuento para la prenda y la cantidad elegidas. La promoción se vuelve a evaluar con el carrito completo al cobrar. Las reservas abiertas muestran el saldo previo a descuentos.
- El formulario bloquea el registro si el servidor no comunica la compatibilidad con reservas. En tal caso comprueba que Vercel apunta al proyecto correcto.
- La transición queda documentada en [el registro técnico](docs/Transicion_0052.md). Los documentos de versiones anteriores son históricos.
- Solo para un proyecto Supabase vacío se incluye `supabase/Instalacion_Nueva_2_14.sql`. Es una alternativa a aplicar el historial individual. Se detiene si ya hay tablas públicas. No importa datos de la empresa.

## Reservas con datos de contacto y adelanto

El dueño tiene acceso. En una cuenta de empleado, el dueño debe otorgar Registrar ventas desde Panel → Equipo → Editar permisos → Movimientos y guardar los permisos. Esta autorización incluye las ventas y los cobros. Si el empleado no debe vender, deja el permiso desactivado. Cuando falta el permiso en el perfil, el formulario de alta ya no determina el acceso de una cuenta existente.

En Reservas, escribe el nombre y el teléfono (de 7 a 15 dígitos), elige una prenda, cantidad y vencimiento. Deja en blanco el adelanto si no recibiste dinero. Para registrar efectivo abre tu turno desde Reservas o desde Movimientos. El botón de apertura de Reservas conserva el formulario. La reserva y el ingreso se guardan juntos o se cancelan juntos si hay un error. Los usuarios autorizados a vender pueden ver el contacto.

El total del formulario usa el precio actual antes de descuentos. En Reservas pulsa «Ir a venta» para cargar la prenda, la cantidad y el adelanto de la reserva elegida. Verifica el saldo después de aplicar las promociones. Si los adelantos superan el importe final, el sistema bloquea la venta. Cancelar una reserva pagada requiere un turno abierto y registrar la devolución del efectivo.

Consulta [la guía de configuración](docs/FACTURACION_2_10.md) antes de emitir.

## Panel → Dispositivos

Las preferencias se guardan por usuario y empresa en este navegador. Las preferencias antiguas compartidas quedan sin asignar. Configura de nuevo el equipo y guarda los cambios. Para terminales de uso compartido, activa las preferencias temporales antes de guardar. Se borran al recargar o cerrar sesión. El modo temporal afecta solo a estas preferencias.

1. Activa el lector y elige el tipo y la conexión. Si funciona como teclado USB o Bluetooth, enfoca Probar lector y escanea un código con terminador Enter. Guarda y repite en el buscador de Movimientos para añadir la prenda al carrito.
2. Activa la impresora y pulsa Imprimir ticket de prueba. Selecciona la impresora instalada en el diálogo del sistema y comprueba la salida en papel. La prueba no registra ventas ni emite comprobantes fiscales. Los datos Wi-Fi son de referencia y no abren una conexión directa de red.
3. Olvidar lector u Olvidar impresora quita solo la preferencia seleccionada. Los permisos del navegador y los emparejamientos del sistema se gestionan por separado.

## Instalar en una carpeta nueva

Conserva tu carpeta anterior y su configuración privada. El paquete contiene el código fuente, las pruebas y las migraciones. Se excluyen el historial Git, las claves locales y las dependencias compiladas para otra máquina.

1. Descomprime el ZIP y abre una terminal en la carpeta VestiFlow. Se probó con Node.js 24 y npm.
2. Ejecuta `npm ci` con conexión a Internet.
3. Copia tu archivo privado `.env.local` anterior a esta carpeta o usa `.env.local.example` como guía. Para iniciar la interfaz se necesitan la URL de Supabase y la clave pública de tu entorno de pruebas. No agregues claves privadas al código ni al repositorio.
4. Ejecuta `npm run dev` y abre la dirección que indique Vite. Las funciones de servidor de la carpeta api requieren un entorno compatible con Vercel y sus variables. Vite por sí solo sirve la interfaz.
5. Para compilar ejecuta `npm run build`. Antes de publicar, valida el inicio de sesión, los permisos y una venta en un entorno de prueba.

Coordina la actualización con el despliegue de la interfaz y las funciones de servidor. No vuelvas a ejecutar el historial SQL sobre una base existente. Los scripts locales de preparación de base pueden borrar y recrear bases de pruebas.

## Usar el plan de reposición

En Inventario, busca por nombre, talla, color, código o SKU y elige una categoría. Las tarjetas indican cuántas variantes de esa selección están en cada estado. Pulsa una tarjeta para filtrar. Limpiar restablece la vista.

Pulsa **Plan de reposición** para ver primero los agotados. La sugerencia por variante es el mínimo más una unidad menos las existencias, con un piso de cero. Si hay 2 prendas y el mínimo es 4, se sugieren 3 para llegar a 5. Este criterio coincide con la alerta de stock bajo de la base. Solo considera el piso de venta. Excluye productos por peso y no descuenta unidades del almacén. Verifica si corresponde trasladar o comprar antes de pedir al proveedor.

**Exportar reposición** genera una lista de trabajo en Excel sin costos. No la uses como plantilla de importación. **Exportar** en la vista normal incluye todas las coincidencias, incluso las filas aún no desplegadas. El costo solo se incluye con permiso financiero. Usa Limpiar antes de exportar el catálogo completo.

## Cobros y servicios

El plan único cuesta **S/ 80.00 por 30 días** por empresa. El precio se define en `src/config/pricing.js`. El pago se inicia desde el Panel del titular con Culqi. La función SQL de activación también comprueba el precio, la moneda y los días. Actualiza ambas partes si cambias el plan. Se mantiene la prueba gratuita existente y la renovación anticipada.

Publica juntos la interfaz y la API. Reemplaza la carpeta api completa para que se retiren los dos endpoints antiguos. Retira las credenciales y notificaciones de la pasarela anterior del entorno de despliegue y del panel del proveedor. Revisa que no queden despliegues anteriores atendiendo solicitudes.

Si falta la confirmación del monto, moneda o identificador del cargo, concilia el movimiento por referencia antes de repetir el cobro. El estado unknown no extiende la suscripción. La migración 0055 restringe las activaciones al plan único y conserva el historial. La 0056 mantiene la obligación de cambio de contraseña temporal en Supabase hasta actualizar la contraseña. En bases independientes con la versión 0054, ejecuta 0055 y 0056 en ese orden tras verificar los datos y probar en una copia. No uses el instalador completo en una base existente.

No compartas el ZIP original si contiene credenciales. Si salió de tu control, rota las claves privadas expuestas y actualiza las variables del servidor.

## Verificación

- `npm run lint` revisa el código y `npm test` ejecuta las pruebas de API e interfaz.
- `npm run test:browser` compila en una carpeta temporal con configuración simulada y ejecuta las pruebas de Chromium. Se verificó en Linux con OpenSSL. Para Windows utiliza WSL con dependencias instaladas dentro de Linux.
- Consulta [la revisión y las mejoras propuestas](docs/REVISION_1_2.md). Los documentos anteriores reflejan versiones previas.
