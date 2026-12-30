# VestiFlow v1 · Prueba de siete días y bajas administrativas

Si la 0069 está pendiente, aplícala para actualizar los cupos. La 0070 cambia la prueba de nuevas empresas a siete días. Start admite 200 variantes y 2 usuarios. Pro permite 400 variantes y 4 usuarios. Max mantiene 10 usuarios y variantes ilimitadas. Cada cupo de equipo incluye al dueño. Para instalar y probar usa Node 24.15 o superior de la rama 24. Consulta docs/Historial_y_promociones.md.

## Estado de la actualización

Si la base ya tiene 0067, ejecutar `supabase/migrations/0068_cierre_reservas.sql` y luego la 0069 antes de publicar la web. Para bases nuevas el instalador consolidado incluye la 0070.

En Start, desde Reservas, cobra o cancela las reservas anteriores. Abre un turno para recibir o devolver dinero. Se bloquean nuevos adelantos y reservas. El cobro usa los precios vigentes.

En Administración SaaS, pulsa Actualizar para consultar los pagos pendientes de 30 minutos o más. Se muestran hasta 100 casos por antigüedad. Contrasta el ID de pago con metadata.paymentId de Culqi y comprueba empresa, moneda, importe, cargo y estado final. Ante discrepancias no vuelvas a cobrar ni concedas días hasta confirmar el resultado. La consulta no altera el libro de pagos.

## Uso en celulares y tabletas

- Utiliza la barra inferior para cambiar entre Inicio, Inventario y Ventas. En Más encontrarás los demás módulos disponibles para tu usuario. Los controles de cada plan siguen vigentes.
- En Ventas, toca Opciones de caja para ver las acciones del turno abierto. Añade una prenda con el botón de suma o Escanear. Ver carrito lleva al pedido sin enviar la venta. Añadir devuelve el foco al buscador.
- En el escáner, usa la linterna si aparece en la cámara elegida. Si el dispositivo no ofrece este control, prueba con otra cámara o escribe el código.
- Abre Más y elige Instalar VestiFlow. En computadoras está en la barra lateral. La disponibilidad depende del navegador. En una terminal compartida conserva el acceso especial de caja. El instalador normal abre la página principal.
- La pantalla sin conexión se prepara después de abrir la aplicación con red. Solo se conserva una página informativa en la caché del instalador. El inicio de sesión, las cotizaciones y la confirmación de ventas requieren conexión.

## Migración desde otras instalaciones antiguas


1. Verificar el proyecto, la migración 0065 y el respaldo recuperable de base y fotografías. Programar una ventana de baja actividad para la creación de índices.
2. En una instalación con 0065 ejecutar una vez `supabase/migrations/0066_rendimiento.sql`. Omitir este paso si ya se aplicó completa.
3. Ejecutar `supabase/migrations/0067_resolver_venta.sql` antes de publicar la web. Agrega la función para resolver respuestas perdidas. Conservar los registros de `vf_log` que protegen las solicitudes de venta.
4. Aplicar `supabase/migrations/0068_cierre_reservas.sql` y después `supabase/migrations/0069_planes_v1.sql`.
5. Publicar el paquete completo. Comprobar el acceso de dueño y vendedor y la versión v1. Mantener las claves fuera del repositorio.
6. El archivo `supabase/Instalacion_Nueva_2_26.sql` es exclusivamente para bases vacías. Incluye hasta la 0070.

## Operación del punto de venta

- El carrito se guarda en el navegador por empresa y usuario. Un borrador normal se puede recuperar durante ocho horas. Se conservan identificadores, cantidades y la referencia de reserva. Los precios se vuelven a consultar. Revisar descuentos, cantidades, pagos y datos de emisión antes de cobrar.
- Usar una pestaña de venta por usuario y navegador. No borrar los datos del sitio si hay una venta en revisión. La recuperación local no se traslada a otro dispositivo.
- Si se pierde internet, la caja permite preparar un carrito con los productos disponibles en pantalla. Al reconectar, vuelve a cotizar y espera la confirmación del vendedor.
- Si falla la respuesta de la venta, elegir **Verificar venta**. Si ya se registró, consultar Historial y comprobar el documento. La verificación no envía un nuevo cobro ni emite un comprobante. Si no se registró, se cierra ese identificador para impedir una llegada tardía. Conciliar el dinero recibido antes de recuperar y confirmar el carrito.
- Si se interrumpe la emisión electrónica, verificar su estado por separado. El registro de venta y la emisión son operaciones diferentes.

## Comprobación técnica

`npm run test:db` crea una base temporal y compara una restauración local. Luego prueba la última unidad con dos sesiones en paralelo y comprueba el stock, la venta, el cobro, los reintentos y el acceso de otro empleado. `npm run test:ui` incluye una pérdida de respuesta simulada seguida de recarga y resolución. `npm run test:release` ejecuta la suite completa.

Las operaciones de consulta del POS y la venta registran los tiempos lentos por tramos de 3 y 10 segundos mediante la telemetría existente. El límite de espera de cotización es de 12 segundos y el de venta o verificación es de 20 segundos.

Los ensayos en datos sintéticos no acreditan el respaldo automático del proveedor ni las operaciones en vivo de Culqi o SUNAT. Para las fotos usar `npm run photos:backup -- /ruta/nueva`, `npm run photos:verify -- /ruta/nueva` y `npm run photos:restore-local -- /ruta/nueva /ruta/restaurada` en un entorno privado con las variables del servidor. Las rutas deben quedar fuera del proyecto.

## Etapa 7 · Rendimiento

El historial consulta páginas de 100 movimientos por fuente. Las fechas se filtran en el servidor y los totales y el Excel reflejan los registros cargados. Las ventas a proveedores siguen compartidas con Inicio. Los catálogos se descargan por bloques de 500 para mantener la búsqueda local y la exportación completas. Al recibir cambios se consultan las filas afectadas. La reconexión vuelve a sincronizar los datos.

Para reproducir la prueba local, instalar PostgreSQL 17 y ejecutar `npm run bench` como usuario sin privilegios de sistema. Se crea un clúster temporal con datos sintéticos. Las sesiones concurrentes usan el mismo perfil de prueba. Los tiempos excluyen la red y el navegador.


## Antes de subir a Git

1. Descomprimir este paquete en una carpeta nueva. Usar su contenido completo como raíz del proyecto de la aplicación. En esa raíz deben estar package.json, vercel.json, .gitattributes, .vercelignore, release/verification.json y el resto de los archivos. No anidar otra carpeta VestiFlow dentro de la raíz.
2. Comparar los cambios de Git. Evitar mezclar archivos antiguos de api, src, public y scripts con esta versión. El archivo .vercelignore enumera 28 rutas antiguas detectadas en el repositorio. Preservar por separado cualquier trabajo local pendiente y el historial SQL. No subir .env, node_modules ni dist.
3. Vercel instala con npm ci y compila con npm run build. La compilación compara los archivos de publicación con el registro de pruebas. Si en los registros aparece VF-05 paquete, revisar la ruta exacta que falta, cambió o está de más. No modificar manualmente el registro.
4. En Vercel, seleccionar el entorno Production y guardar tanto VITE_SUPABASE_URL como SUPABASE_URL con el mismo valor de este proyecto, https://ovotyjuhvwvfmbifzvtn.supabase.co. No usar la cadena de conexión a PostgreSQL. Conservar VITE_SUPABASE_ANON_KEY y SUPABASE_SERVICE_ROLE_KEY o SUPABASE_SECRET_KEY del mismo proyecto. Si se detectan URL incompatibles, la API privada queda bloqueada. Para el dominio de proyecto confirmado se permite compilar la interfaz con aviso. Corregir las dos variables y volver a desplegar antes de usar las funciones del servidor.
5. Culqi requiere VITE_CULQI_PUBLIC_KEY y CULQI_SECRET_KEY del mismo comercio en producción. Sin el par de formato válido, el inventario se puede compilar y los cobros quedan desactivados. Para la emisión electrónica se requiere EINVOICE_ENCRYPTION_KEY de 64 caracteres hexadecimales y un identificador válido EINVOICE_ENCRYPTION_KEY_ID de 1 a 16 letras, números, guiones o guiones bajos. El valor predeterminado del identificador es k1. Conservar la clave y el identificador originales si ya se guardaron credenciales. Sin ellos, la emisión y el guardado de secretos quedan bloqueados. No publicar las claves privadas ni usar el prefijo VITE_ en ellas. Usar npm run check:production en un entorno privado para comprobar todos los servicios de forma estricta.
6. Verificar el acceso publicado antes del cambio de permisos. El resultado local no acredita que el entorno real tenga las variables indicadas.

## Recuperación de fotos y comprobación del despliegue

Al publicar la carpeta completa, abrir una ventana privada y verificar que el acceso muestre VestiFlow v1 debajo del formulario. Comprobar también inventario y ventas antes de ejecutar 0065 si sigue pendiente. Después de 0065 corresponden 0066, 0067, 0068 y 0069, en ese orden.

Se incluye una herramienta administrativa para respaldar todas las fotografías de product-photos. Consultar [la guía de copias](docs/fotos.md) antes de usarla. El ZIP no incluye fotos reales. El respaldo no se ejecuta automáticamente al compilar o iniciar sesión.

## Verificación antes de publicar

El paquete incluye el resultado técnico en `release/verification.json`. Conservar el directorio release en el repositorio junto con el código, las pruebas, los scripts y los archivos SQL. Publicar desde la carpeta que contiene package.json. No subir archivos .env con credenciales. La optimización SQL se instala con 0066 y la resolución de ventas con 0067. El cierre 0065 de una instalación anterior sigue el procedimiento de actualización más abajo.

## Preparar una versión

1. Usar una copia limpia de Linux sin archivos de entorno ni credenciales, Node 24, npm, OpenSSL y los ejecutables de PostgreSQL 17 en PATH. Ejecutar como usuario normal, con los puertos locales de pruebas libres.
2. Ejecutar `npm ci` y `npm run test:release`. Este último inicia el registro de nuevo, valida el código, la API, la interfaz, la carga inicial, la compilación de navegador con servicios simulados y la restauración local de PostgreSQL. Si falla algún paso, repetirlo en la copia de prueba para ver el detalle y después ejecutar el conjunto completo.
3. Revisar el resultado y guardar `release/verification.json` junto con la revisión de código probada. Los campos count representan casos aprobados en API, interfaz y navegador, y tablas comparadas en test:db. El estado production queda pendiente en ese archivo porque las pruebas usan datos simulados.
4. La huella SHA-256 comprende código, recursos públicos, migraciones, pruebas, scripts y archivos raíz de compilación y dependencias. Los finales de línea CRLF y LF se tratan como equivalentes en archivos de texto. El registro incluye otra huella y la lista de archivos de publicación para comparar en el servidor. La documentación y el propio informe están fuera del cálculo. Es una comprobación de coincidencia. La procedencia depende de quién pueda modificar el repositorio y el informe.

## Publicar

En el entorno privado, configurar las variables del proyecto. `npm run check:production` permite revisar formatos por separado. Vercel usa `npm run build` y activa los controles al recibir `VERCEL_ENV=production`. En otra plataforma usar explícitamente `npm run build:production`. Para estos controles, inyectar las variables desde el entorno de compilación. La compilación normal de desarrollo y los despliegues de vista previa permanecen separados.

Si falta evidencia, cambia la huella o hay errores de configuración, la compilación de producción termina con error. Revisar la línea VF-05 en el registro privado de compilación y conservarla junto con el informe técnico. También se escribe `.release/production.json` fuera de dist. Los avisos de correo y alertas requieren revisión operativa. El formato de claves y URL no confirma conectividad, cobros, emisión de documentos ni recepción de correos.

## Historial 2.22.0 · Fotos comerciales y sesión temporal de caja

Publicar la web y la API del mismo paquete. Las etapas 3 y 4 no requieren migraciones nuevas. Si aún queda pendiente el cierre de permisos 0065, seguir la sección de actualización que aparece más abajo. El instalador 2_26 continúa siendo el esquema vigente y es exclusivo para una base vacía.

## Fotos de prendas

Consultar [la política de catálogo](docs/fotos.md). La carga y la importación solicitan confirmación antes de publicar fotos o registrar enlaces. La confirmación es una decisión del operador. La aplicación no identifica automáticamente el contenido de la imagen. El almacenamiento existente permanece público. Revisar los archivos anteriores antes de aprobar su finalidad. Evitar el uso de esta función para documentos o imágenes internas.

## Cambio de operador

1. Cerrar cualquier acceso personal del navegador y usar un perfil dedicado a la caja, sin autocompletar contraseñas. Abrir «Usar sesión temporal de caja» antes de ingresar credenciales. Se puede marcar como favorito la ruta `/?caja=1`.
2. Cada operador debe usar su propia cuenta. La sesión temporal vive en memoria. No se comparte por el canal de autenticación de otras pestañas. Las preferencias temporales de lector e impresora tampoco sustituyen los ajustes personales guardados.
3. Al terminar, completar las operaciones pendientes y cerrar el turno si corresponde. Usar «Cambiar operador» y esperar la pantalla de identificación. El cambio de operador no cierra el turno contable. La aplicación solicita el cierre de esa sesión y descarta el estado local incluso si se interrumpe la conexión. Si el equipo está desconectado, el servidor podría no recibir la revocación.
4. La sesión de caja requiere nueva identificación tras recargar, cerrar la pestaña o acumular 30 minutos sin actividad. Al reanudar el equipo se comprueba el tiempo antes de admitir actividad. Se descartan los formularios sin guardar. Las cuentas personales abiertas en otros perfiles o pestañas son independientes.
5. El acceso personal mantiene su comportamiento habitual. En Panel → Dispositivos, la preferencia temporal afecta solo a los periféricos. La protección de sesión está disponible para todos los operadores. Se mantienen los límites comerciales del plan para los dispositivos y los módulos de caja.

## Historial 2.21.0 · Permisos financieros y consultas de documentos

## Actualización desde 2.20.1

1. En el proyecto conectado ya se aplicaron 0063 y 0064. En otra instalación equivalente, aplicar una sola vez las migraciones 0063 y 0064 de `supabase/migrations`. Mantener privado el esquema vf_costos_internos.
2. Publicar juntos la web y la API. Verificar la versión v1, la carga de inventario y la respuesta de la API de documentos. Recargar las sesiones antiguas antes del cierre.
3. Aplicar una sola vez `supabase/migrations/0065_cierre_costos.sql` en ese mismo proyecto. Hasta ese momento siguen vigentes los permisos de lectura anteriores. El script comprueba los privilegios antes de confirmar la transacción. Tras el cierre, mantener una versión compatible con las vistas vf_read_*.
4. Verificar con dos perfiles de prueba que el dueño ve el costo, que el vendedor sin permiso puede vender sin ver costos y que el cambio de permisos se refleja al actualizar inventario. Comprobar una consulta autorizada y otra denegada en un entorno de pruebas. No usar documentos reales en pruebas automatizadas.

Para una base vacía usar únicamente `supabase/Instalacion_Nueva_2_26.sql`, que incluye el cierre. Las pruebas locales se ejecutan con npm ci, npm test, npm run test:db (PostgreSQL 17), npm run test:browser, npm run lint, npm run build y npm run test:startup. Las consultas de DNI y RUC usan un proveedor simulado en las pruebas. En el servidor se requiere DECOLECTA_TOKEN.

## Historial 2.20.1 · Apertura del panel de facturación

La migración 0062 ya está aplicada al proyecto conectado. En otras instalaciones con la versión 2.20.0, ejecutar una sola vez `supabase/migrations/0062_lectura_facturacion.sql`. Para una instalación vacía usar solo el instalador completo incluido.

Publicar el frontend y la API juntos. El panel lee el perfil de la sesión de Supabase mediante `vf_billing_read`. Si no hay configuración guardada, muestra el formulario sin llamar a la API de emisión. La caja comprueba el estado con el servidor solo si hay un emisor habilitado.

Para probar credenciales guardadas, guardar o emitir sigue siendo necesaria la conexión privada del servidor. Verifica que SUPABASE_URL y VITE_SUPABASE_URL correspondan al mismo proyecto. Configura SUPABASE_SERVICE_ROLE_KEY o SUPABASE_SECRET_KEY y la clave EINVOICE_ENCRYPTION_KEY del entorno. No publiques claves privadas con el prefijo VITE_. Conserva las claves de cifrado existentes. El comando npm run check:production valida el formato en un entorno con las variables cargadas. Si persiste un 503 al guardar, revisa los registros privados de la función /api/sunat para identificar el fallo de conexión o de configuración.

## Versión 2.20.0 · Planes por empresa

- Publica la aplicación web y la API juntas. La migración `supabase/migrations/0061_planes.sql` se ejecuta una sola vez sobre 2.19.0. Ya se aplicó al proyecto conectado de VestiFlow. El instalador completo es exclusivo para una base vacía.
- Las cuentas nuevas reciben 7 días de acceso completo. Las fechas ya otorgadas se mantienen. Cada cobro confirmado agrega 30 días al final de la vigencia. La selección incluye el adicional SUNAT durante ese periodo. El cliente inicia cada pago desde Panel → Mis Datos.
- Start cuesta S/ 49, Pro S/ 99 y Max S/ 149. El adicional de S/ 25 da totales de S/ 74 y S/ 124. Max ya incluye SUNAT. Configurar el proveedor sigue siendo necesario para emitir.
- La lista `subscriptions.periods` guarda la fecha de inicio de cada pago. El servidor usa `vf_tier` y `vf_has_sunat` para determinar los derechos actuales. El campo anterior `plan` identifica la modalidad de pago. La prueba y los días de cortesía sin periodo previo tienen los permisos de Max.
- El cupo incluye al dueño. Si se reduce el plan, conservan acceso el titular y las cuentas activas más antiguas hasta el límite. El titular puede desactivar usuarios para liberar cupos. En Start las variantes existentes se conservan y al alcanzar 1,000 se bloquean nuevas altas. Conviene liquidar reservas y turnos de empleados antes del cambio.
- Los controles de permisos sobre las operaciones se aplican en PostgreSQL y las API. La descarga de Excel se genera en el navegador tras validar el acceso. El modo de equipo compartido y la configuración de impresora son preferencias locales. El soporte y la carga asistida se coordinan por WhatsApp.
- Para comprobar la versión usa `npm run test:release` en un entorno con las dependencias y PostgreSQL instalados.

## Versión anterior 2.19.0 · Excel y lector de códigos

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
- Solo para un proyecto Supabase vacío se incluye `supabase/Instalacion_Nueva_2_26.sql`. Es una alternativa a aplicar el historial individual. Se detiene si ya hay tablas públicas. No importa datos de la empresa.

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

Los precios mensuales se definen en `src/config/pricing.js`. El servidor determina el importe y la función SQL valida importe, moneda y duración antes de asignar un periodo.

Publica juntos la interfaz y la API. Reemplaza la carpeta api completa para que se retiren los dos endpoints antiguos. Retira las credenciales y notificaciones de la pasarela anterior del entorno de despliegue y del panel del proveedor. Revisa que no queden despliegues anteriores atendiendo solicitudes.

Si falta la confirmación del monto, moneda o identificador del cargo, concilia el movimiento por referencia antes de repetir el cobro. El estado unknown no extiende la suscripción. La migración 0055 restringe las activaciones al plan único y conserva el historial. La 0056 mantiene la obligación de cambio de contraseña temporal en Supabase hasta actualizar la contraseña. En bases independientes con la versión 0054, ejecuta 0055 y 0056 en ese orden tras verificar los datos y probar en una copia. No uses el instalador completo en una base existente.

No compartas el ZIP original si contiene credenciales. Si salió de tu control, rota las claves privadas expuestas y actualiza las variables del servidor.

## Verificación

- `npm run lint` revisa el código y `npm test` ejecuta las pruebas de API e interfaz.
- `npm run test:browser` compila en una carpeta temporal con configuración simulada y ejecuta las pruebas de Chromium. Se verificó en Linux con OpenSSL. Para Windows utiliza WSL con dependencias instaladas dentro de Linux.
- Consulta [la revisión y las mejoras propuestas](docs/REVISION_1_2.md). Los documentos anteriores reflejan versiones previas.

## Facturación en 2.31.2

Al seleccionar un archivo nuevo, «Validar certificado sin emitir» abre el PFX o P12 en el navegador y revisa la contraseña, la clave privada y el periodo de vigencia. No comprueba la inscripción en SUNAT, la identidad del emisor ni los permisos SOL. Guardar requiere conexión privada y vuelve a validar el archivo en el servidor.

Para investigar un 503 al guardar, revisa el código en el aviso y las variables de Production sin compartir valores secretos.

| Código | Revisión |
|---|---|
| FE01 | Usa la URL HTTPS del paso 4 para ambas variables. Si SUPABASE_URL es opcional en tu despliegue, puedes omitirla para utilizar VITE_SUPABASE_URL. La ubicación del usuario y el ubigeo no intervienen. |
| FE02 | Verifica la clave privada del proyecto en SUPABASE_SERVICE_ROLE_KEY o SUPABASE_SECRET_KEY. |
| FE03 | Comprueba que el servidor pueda ejecutar rate_limit_hit. Conserva la restricción de acceso al rol de servicio. |
| FE04 | Revisa los registros privados de la función, la conectividad y la vigencia de la clave del proyecto. |
| FE05 | Comprueba EINVOICE_ENCRYPTION_KEY y EINVOICE_ENCRYPTION_KEY_ID. Conserva las claves anteriores. |

Tras corregir la configuración, vuelve a desplegar. Prueba en beta, guarda y recarga el perfil para confirmar que persiste. No compartas el certificado, contraseñas ni claves en capturas.
