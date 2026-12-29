# Etapa 13 · VestiFlow 2.29.0

## Cambios

Se actualizó el archivo de bloqueo con npm y se mantuvo la versión de SheetJS distribuida por su proveedor. El árbol completo pasó de 19 paquetes señalados por npm audit a 0 en la consulta de esta entrega. La revisión de producción pasó de 4 a 0. Los resultados reflejan los avisos disponibles en la fecha de la consulta y no constituyen una certificación de seguridad.

| Dependencia | Anterior | Actual |
|---|---|---|
| fast-xml-parser | 4.5.7 | 5.12.2 |
| node-forge | 1.4.4 | 1.6.0 |
| dompurify | 3.4.16 | 3.5.2 |
| es-toolkit | 1.45.1 | 1.54.0 |
| Vite | 8.1.4 | 8.4.6 |
| cross-spawn | 7.0.6 | 7.1.2 |
| jsdom | 26.1.0 | 31.3.0 |
| puppeteer-core | 24.43.1 | 26.3.0 |

Se utiliza la exportación con nombre de jsPDF. Las pruebas nuevas revisan un recibo descargado en Chromium y respuestas SOAP simuladas con XML, acentos, notas, códigos con ceros iniciales y estados de procesamiento. No se envían documentos a SUNAT ni se cobran tarjetas reales.

## Publicación

1. Usar Node 24 actualizado, como mínimo 24.15 dentro de esa rama. Se probó con 24.24.0 y npm 11.21.3. Conservar package-lock.json y release/verification.json junto al código, sin subir archivos de entorno.
2. Con la 0068 ya instalada no hay que modificar la base. Publicar la aplicación y la API juntas. Comprobar la versión del acceso, el inventario, la generación de un PDF y la reimpresión de una operación de prueba.
3. Para repetir la validación en una copia limpia, ejecutar npm ci, npm audit, npm audit --omit=dev, npm run test:release y npm run build. La suite usa PostgreSQL local y servicios simulados. Las variables de producción se comprueban por separado en Vercel.
4. Si la versión nueva presenta un problema, se puede volver al despliegue 2.28.0 sin restaurar los datos. La versión anterior conserva los avisos de dependencias.

## Continuidad operativa

El paquete no activa copias automáticas. Revisar en Supabase el historial de copias y la retención. Conservar copias independientes de PostgreSQL y de los archivos de Storage. Guardarlas fuera del proyecto con acceso restringido. No subirlas al repositorio.

Los comandos de fotografía existentes admiten un directorio de destino nuevo fuera del proyecto. Ejecutar desde un entorno privado con las variables de servidor disponibles para la descarga. No pegar las claves en la consola ni incluirlas en el sitio web.

```sh
npm run photos:backup -- /ruta/privada/fotos-fecha
npm run photos:verify -- /ruta/privada/fotos-fecha
npm run photos:restore-local -- /ruta/privada/fotos-fecha /ruta/privada/ensayo-fecha
```

La última operación verifica una recuperación local. No escribe en el almacenamiento de producción. Comprobar el número de archivos y las referencias del catálogo tras cada ensayo. Para la base, ensayar la restauración en otro entorno con pagos, correo y emisión desactivados.
