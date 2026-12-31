# VestiFlow v1.0.4 · Consumo y recuperación

## Qué se ejecuta al publicar

Ejecuta `npm run test:release` en el entorno local de pruebas antes de preparar la distribución. El proceso requiere Node 24, dependencias de desarrollo, navegador y PostgreSQL con sus herramientas de respaldo. El script crea un clúster temporal con datos ficticios en la interfaz local. Los resultados se guardan en `release/verification.json`. Si falla la restauración, revisa la alerta VF-RECUPERACION y el resultado de `npm run test:db` antes de volver a generar el registro.

El ensayo compara las tablas de los esquemas de aplicación, incluidas las tablas privadas de órdenes y progreso. Se excluyen los esquemas de sistema y el simulador de transporte net. Para 1.0.4 se exigen como mínimo 43 tablas y una comprobación de permisos, estados y vencimiento. Un cambio deliberado que reduzca ese mínimo requiere revisar la prueba. Las tablas nuevas deben estar en el instalador o las migraciones que instala el ensayo local para que aparezcan en la comparación.

La compilación de producción valida la evidencia y los archivos de despliegue. Conserva la carpeta release. No hace una restauración en Vercel ni programa ejecuciones en la base de producción. Este proceso tampoco acredita que existan respaldos automáticos de la tienda. Las fotografías se respaldan por separado.

## Medidas de consumo

- Las lecturas automáticas de operaciones y estado de facturación agrupan eventos cercanos durante 180 ms. No se guardan resultados de otras sesiones o empresas.
- Las notificaciones del resumen de inicio durante una pestaña oculta esperan al regreso. Se conservan la comprobación de permisos de empleados y los controles de caja.
- Los recursos estáticos con nombre versionado de la carpeta assets pueden reutilizarse durante un año. No coloques documentos de clientes ni archivos dinámicos en esa carpeta. Las rutas de API mantienen no-store.
- La telemetría se limita a 10 envíos por carga de la aplicación, con deduplicación de un minuto. Los errores adicionales de esa carga pueden no llegar al servidor.

## Cómo comparar después del despliegue

Comparar periodos de igual duración y actividad, anotando las invocaciones de las rutas de facturación y errores, los bytes transferidos y las consultas por sesión activa. Comparar también las ventas confirmadas y los errores. El límite de envíos por carga no predice el porcentaje de ahorro en la factura.
