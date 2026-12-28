# Etapa 7 · VestiFlow 2.25.0

## Qué se midió

Una ejecución en PostgreSQL 17 con datos sintéticos. Los tiempos son milisegundos de consultas locales. La carga del catálogo completo requiere varias páginas, además de la transferencia y el procesamiento de la interfaz.

| Variantes | Movimientos | Sesiones | 500 productos | 101 compras | Resumen de Inicio | Media por consulta concurrente |
|---:|---:|---:|---:|---:|---:|---:|
| 500 | 5 000 | 2 | 3,44 | 2,68 | 8,19 | 3,71 |
| 5 000 | 50 000 | 5 | 4,21 | 10,01 | 23,43 | 4,95 |
| 20 000 | 200 000 | 10 | 4,77 | 2,49 | 96,23 | 7,54 |

Para repetirlo, ejecutar `npm run bench` en el entorno local de pruebas. Las columnas de lectura individual cubren el recuento e importe agregado de cada página. La media concurrente combina dos consultas por sesión del mismo perfil, una de productos y otra de transacciones generales. Los tiempos varían según la máquina, la caché y la planificación del sistema. Se comprobaron los totales diarios de compras y ventas y el tamaño del ranking.

También se realizó un ensayo separado con 2, 5 y 10 identidades distintas de la misma empresa. Se verificó el acceso del dueño al costo de 500 productos y la ocultación de costos para los vendedores. No se probaron dispositivos físicos ni la latencia de producción.

## Actualización de una base existente

1. Confirmar la versión 0065, disponer de respaldo restaurable y elegir un momento con poca actividad.
2. Ejecutar una sola vez `supabase/migrations/0066_rendimiento.sql`. La migración está dentro de una transacción. Conserva las filas y ajusta índices, políticas de lectura, vistas y resumen. Evitar el instalador de base nueva.
3. Publicar el paquete completo y comprobar el acceso con dueño y vendedor. Comparar stock de piso y almacén, ventas del día y permisos financieros.
4. Verificar el historial por fechas y la reimpresión de un ticket. Cargar las páginas necesarias antes de exportar. En el historial, una actualización en tiempo real vuelve a consultar la primera página.

El resumen de Inicio devuelve hasta siete productos más vendidos y siete menos vendidos, sin duplicarlos. El listado del catálogo y las operaciones de inventario mantienen todos los productos. El buscador usa datos locales tras cargar las páginas. Las fotos en miniatura conservan la carga diferida.
