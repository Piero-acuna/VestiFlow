# VestiFlow 2.19.0 · Excel y lector de códigos

Al actualizar desde 2.18.0, aplica una sola vez la migración `supabase/migrations/0060_excel_almacen.sql` si aún está pendiente. El instalador completo se reserva para proyectos vacíos.

- En Inventario o Almacén abre Importar Excel y descarga la plantilla del módulo. Sustituye los ejemplos por tus prendas. Guarda SKU y códigos como texto para preservar ceros iniciales. Puedes indicar hasta seis fotos por variante con enlaces HTTPS separados por `|`.
- Usa una fila por talla y color. En Almacén puedes repetir la variante con sus mismos datos en ubicaciones distintas. Revisa la vista previa antes de confirmar. La importación crea variantes nuevas y evita sobrescribir las existentes.
- El costo puede guardarse sin registrar una compra. Solo en Inventario puedes indicar que deseas registrar la compra.
- Cada módulo exporta su propio Excel. El almacén detalla las existencias por ubicación.
- El escáner permite ingresar el código manualmente o usar la cámara con permiso del navegador. El zoom y el enfoque dependen del equipo. Escanear un código desconocido no crea productos.

## Versión anterior 2.18.0 · Etapa 8

Consulta [el informe de producción](docs/PRODUCCION_2_18.md) antes de publicar. Para actualizar desde 2.17.0 conserva la base y las variables. No hay nuevas migraciones. Los registros de errores filtran más datos privados en navegador y servidor.

- `npm run check:production` comprueba la configuración ya inyectada en el entorno privado.
- `npm run test:db` realiza un ensayo local de aislamiento, copia y recuperación.
- `npm run test:release` reúne las verificaciones de código, interfaz, navegador, carga inicial y SQL.

## Versión anterior 2.17.0 · Rendimiento, sesiones y equipo

## Actualización desde 2.16.0

Publica el proyecto conservando las variables de entorno y recarga las pestañas abiertas. Esta versión mantiene el esquema de 2.16.0. No apliques de nuevo la migración 0059 ni uses el instalador en una base existente.

- El acceso carga el sistema de inventario después de iniciar sesión. Los gráficos y las consultas de historial se activan al entrar en Historial. El decodificador de cámara se carga al abrir el escáner.
- Equipo consulta los campos de la lista únicamente mientras el dueño tiene la pestaña abierta. Si la consulta falla puedes reintentar. Al salir se cierra la suscripción.
- Al cambiar de usuario se descartan el perfil y la empresa anteriores. Una respuesta tardía de una sesión anterior no restablece esos datos.
- Usa `npm run test:startup` para medir el JavaScript inicial de producción con configuración simulada. Comprueba que la pantalla de acceso no importe anticipadamente inventario, historial, gráficos, cámara, PDF o Excel. El tamaño comprimido no mide el tiempo de conexión.
- Para comprobar el escáner en el dispositivo, abre la cámara, cierra el cuadro antes de aceptar el permiso y vuelve a abrirlo. Comprueba que solo se registre una lectura y que el indicador de cámara se apague al cerrar.

## Versión anterior 2.16.0 · Caja, Inicio, Facturación y Equipo

## Actualizar desde 2.15.0

La base conectada de VestiFlow ya tiene la migración 0059. En otra base con 2.15.0 aplica una vez `supabase/migrations/0059_caja_inicio.sql`. Publica juntos el frontend y la API y recarga las pestañas abiertas. Conserva las variables de entorno. El instalador completo es solo para proyectos vacíos.

## Etapas 4, 5 y 6

- Caja desglosa Yape y Plin, adelantos y devoluciones de adelantos en cierres nuevos. Los anteriores mantienen su agrupación original. Inicio cuenta tickets y descuenta devoluciones sobre las ventas ya rebajadas. Los días corresponden a Lima.
- La ganancia bruta estimada descuenta el costo de las prendas vendidas. Una devolución repone el costo original solo si se reincorpora al stock. No incluye gastos operativos. Si falta algún costo o se registró en cero, aparece «Costos incompletos». No se reconstruyen ventas antiguas con precios actuales.
- La emisión desde caja requiere precios con IGV incluido para evitar diferencias de importe. Si tu configuración suma IGV por separado, revisa primero los precios finales. La interfaz muestra el importe previsto antes de cobrar. Si ya se guardó la venta, usa el reintento de emisión para esa misma operación. Ante un estado pendiente, consulta Panel → Facturación.
- Equipo guarda los permisos elegidos al crear la cuenta. Al volver a la pestaña y cada 30 segundos mientras está visible, el navegador consulta el perfil del empleado. Si la conexión falla, la actualización queda pendiente de la siguiente consulta. Al cambiar los permisos se reinicia la vista y pueden descartarse borradores.
- Pruebas locales de PostgreSQL con datos ficticios en `tests/sql/inicio_0059.sql` después de `tests/sql/vf.sql`. Nunca ejecutes la batería de pruebas en producción.

## Versión anterior 2.15.0

- La migración 0057 incorpora el saldo con promociones, la devolución del exceso y la revisión del stock al cotizar. El conteo físico sigue incluyendo las unidades apartadas. El carrito solo puede usar las disponibles y las de su propia reserva.
- La migración 0058 registra una salida de almacén por identificador de solicitud. Si falla la conexión, reintenta desde el mismo formulario, sin recargar. Si cerraste la pantalla, verifica el historial antes de registrar otra operación. Una nueva solicitud con los mismos datos puede representar otra devolución legítima. La protección requiere la interfaz 2.15.0 y no modifica salidas antiguas.
- Para actualizar otra base desde 2.14.0, aplica 0057 y 0058 en ese orden. Publica el código completo y actualiza las pestañas abiertas. Las pruebas de SQL de esta versión están en tests/sql/stock_0057.sql y tests/sql/salida_0058.sql. Úsalas únicamente con datos de ensayo en una instalación local después de tests/sql/vf.sql.

## Comprobaciones del proyecto

Ejecuta `npm run lint` para detectar variables e importaciones sin uso y módulos desconectados de la aplicación y de la API. El análisis recorre las importaciones dinámicas y trata las rutas públicas de Vercel como puntos de entrada. No verifica el tráfico externo.

Ejecuta `npm test`, `npm run test:browser` y `npm run build` para validar la aplicación antes de publicar.

## Base de VestiFlow ya actualizada

Las actualizaciones 0052 a 0059 ya están aplicadas en el proyecto conectado. La 0054 retira el uso de cupones en el cálculo y rechaza nuevas campañas con código para que no se conviertan en descuentos generales. En otra base que esté en 0053, la migración 0054 se detendrá si existen promociones con código. Revisa esas campañas antes de continuar.

**No ejecutes SQL en esa base al publicar esta versión.** Sube el contenido de la carpeta VestiFlow al repositorio de la aplicación, conserva las variables privadas de Vercel y publica la interfaz y api juntas. Recarga la página y comprueba el turno activo antes de cobrar. Evita duplicar adelantos recibidos fuera de la aplicación.

- La versión 2.12.1 retira los vales de Reservas, ventas y devoluciones. En Promociones se conserva el registro completo al mostrar las campañas. La versión publicada debe actualizarse para reflejar los cambios.
- El formulario de reservas calcula el descuento para la prenda y la cantidad elegidas. La promoción se vuelve a evaluar con el carrito completo al cobrar. Las reservas abiertas muestran el saldo con la promoción vigente. Pulsa Actualizar si cambia una campaña.
- El formulario bloquea el registro si el servidor no comunica la compatibilidad con reservas. En tal caso comprueba que Vercel apunta al proyecto correcto.
- La transición queda documentada en [el registro técnico](docs/Transicion_0052.md). Los documentos de versiones anteriores son históricos.
- Solo para un proyecto Supabase vacío se incluye `supabase/Instalacion_Nueva_2_19.sql`. Es una alternativa a aplicar el historial individual. Se detiene si ya hay tablas públicas. No importa datos de la empresa.

## Reservas con datos de contacto y adelanto

El dueño tiene acceso. En una cuenta de empleado, el dueño debe otorgar Registrar ventas desde Panel → Equipo → Editar permisos → Movimientos y guardar los permisos. Esta autorización incluye las ventas y los cobros. Si el empleado no debe vender, deja el permiso desactivado. Cuando falta el permiso en el perfil, el formulario de alta ya no determina el acceso de una cuenta existente.

En Reservas, escribe el nombre y el teléfono (de 7 a 15 dígitos), elige una prenda, cantidad y vencimiento. Deja en blanco el adelanto si no recibiste dinero. Para registrar efectivo abre tu turno desde Reservas o desde Movimientos. El botón de apertura de Reservas conserva el formulario. La reserva y el ingreso se guardan juntos o se cancelan juntos si hay un error. Los usuarios autorizados a vender pueden ver el contacto.

Antes de aceptar cada adelanto se comprueba el saldo de la prenda con las promociones vigentes. En Reservas pulsa «Ir a venta» para cargar la prenda, la cantidad y el adelanto de la reserva elegida. Verifica el saldo después de aplicar las promociones. Si una promoción posterior deja un exceso, abre un turno y usa «Devolver exceso» en Reservas. Confirma el retiro una sola vez, entrega el efectivo y verifica el saldo. La reserva queda abierta. Si el exceso solo aparece por un descuento manual o una promoción que depende de otras prendas, revisa el carrito antes de cobrar. Cancelar una reserva pagada requiere un turno abierto y registrar la devolución del efectivo.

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
