# Fotografías de catálogo · VF-03

Esta versión reserva las fotos de prendas para imágenes comerciales cuya publicación autorice la tienda. El responsable de la tienda debe confirmar esta política y revisar el contenido anterior antes de declarar que todas las imágenes existentes son comerciales. Este inventario describe los usos del código. No clasifica los archivos reales.

| Origen y finalidad | Tratamiento | Acceso |
|---|---|---|
| Alta de prenda, cámara o galería y edición en Inventario | Vista previa en el navegador. Se solicita confirmación para subir archivos nuevos. La aplicación los convierte a JPEG con un máximo de 1.000 píxeles de lado largo. | El instalador configura el contenedor público product-photos. Cualquier persona con la URL puede ver la foto sin iniciar sesión. |
| Nuevas tallas y traslados entre Inventario y Almacén | Se reutilizan enlaces del mismo color. Las fotos se muestran en las fichas y en la venta. | La reutilización conserva la visibilidad original. |
| Excel de Inventario o Almacén | La aplicación registra hasta seis enlaces HTTPS por fila. Rechaza credenciales, parámetros y fragmentos. En dominios supabase.co comprueba la ruta de objetos públicos. Solicita confirmación cuando hay enlaces válidos. | Las URL se incluyen en la exportación. El proveedor externo controla su disponibilidad. La política del navegador puede impedir visualizar imágenes de otros sitios. |
| Escáner de códigos | Lee fotogramas locales para identificar productos. | Esta función no guarda fotos en el catálogo. |
| Documentos, imágenes de clientes, comprobantes o evidencias internas | No admitidos como fotos del catálogo. | No hay un flujo de imágenes internas privadas en esta versión. |

## Revisión de la tienda

1. Revisar fondo, etiquetas y reflejos de las imágenes. Quitar nombres de clientes, teléfonos, documentos y cualquier información privada. Verificar que se cuenta con autorización de publicación. La aplicación no identifica automáticamente el contenido de una foto.
2. Verificar las fotos históricas y sus enlaces en ambas colecciones. Confirmar la configuración real de almacenamiento y los permisos de carga y borrado de la empresa. La ruta de carga usa identificadores de empresa, estilo y archivo. Esa ruta no limita la lectura pública.
3. Si aparece una imagen interna, detener su uso y solicitar la retirada del objeto original al responsable de almacenamiento. Quitar la referencia de una prenda no elimina el archivo ni las copias exportadas. Revisar las demás tallas y los enlaces compartidos. Registrar la actuación sin copiar datos sensibles.
4. Si se necesitan fotos internas, habilitar antes un espacio privado independiente, comprobar usuario, empresa y vigencia, y entregar enlaces de corta duración. No guardar esos enlaces en el catálogo ni en Excel.
5. Verificar una restauración con imágenes comerciales de prueba por separado de las tablas. Restaurar solo los enlaces de la base no recupera los objetos.

## Comprobación en un entorno de prueba

Crear una prenda sin imágenes y otra con una foto comercial sintética. Comprobar que seleccionar un archivo adicional vuelve a exigir confirmación, que el color conserva sus fotos y que el enlace de catálogo se visualiza sin sesión. Repetir la edición y las dos rutas de Excel. Verificar que no se crean registros si se cancela la confirmación. La versión conserva las URL anteriores y no cambia los permisos de almacenamiento.

## Copias locales de fotografías desde 2.24.0

El administrador del proyecto debe ejecutar estos comandos en una máquina privada con Node 24 y dependencias instaladas. El alcance es el contenedor product-photos completo, incluidas las empresas que comparten el proyecto y las fotos sin enlace actual. Mantener la copia cifrada en almacenamiento privado, sin subirla al sitio, al repositorio ni al equipo compartido de caja. El programa escribe archivos locales sin cifrarlos. Los enlaces externos importados por Excel quedan fuera de esta copia.

Para crear una copia, inyectar SUPABASE_URL y SUPABASE_SECRET_KEY o SUPABASE_SERVICE_ROLE_KEY exclusivamente en el proceso administrativo desde el gestor de secretos. El destino debe ser una carpeta nueva fuera del proyecto. La carpeta superior debe existir. Usar una fecha diferente en cada ejecución. Por ejemplo, desde la raíz del proyecto en Linux

```bash
npm run photos:backup -- /respaldo/vestiflow/fotos-20261227
```

La herramienta descarga por páginas, revisa que el inventario de objetos no cambie durante la copia y compara los archivos con un manifiesto de tamaños y sumas SHA-256. Rechaza contenedores vacíos, rutas no admitidas o lecturas incompletas. Conservar el manifiesto junto con los archivos numerados. Si falla la operación, preservar la última copia válida y repetir en otro directorio. Proteger el manifiesto contra ediciones.

Para comprobar y recuperar en otra carpeta local no se necesitan credenciales. Ejecutar en un directorio privado de trabajo, con la ruta de la copia original y un destino que no exista.

```bash
npm run photos:verify -- /respaldo/vestiflow/fotos-20261227
npm run photos:restore-local -- /respaldo/vestiflow/fotos-20261227 /respaldo/vestiflow/ensayo-20261227
```

Comparar la cantidad informada y abrir una muestra. El ensayo recupera las rutas y los bytes en disco, sin escribir en Supabase. Registrar fecha, responsable, cantidad y resultado. Una copia de fotografías no demuestra que se hayan respaldado las tablas de la aplicación. Revisar por separado la fecha y retención del último respaldo de base de datos en el panel del proyecto. La programación recurrente requiere un entorno privado con almacenamiento persistente.
