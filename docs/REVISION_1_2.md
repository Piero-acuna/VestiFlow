# VestiFlow 1.2 · Cambios del 18 de diciembre de 2026

Se adaptaron el estilo y los controles de Invenxio 0112 a VestiFlow. Se conserva el modelo de prendas, tallas y colores y la base de datos de VestiFlow. No hay migraciones nuevas.

## Panel

El perfil del titular agrupa sus datos, el estado de acceso, la vigencia y el botón de renovación. El plan único cuesta S/ 80.00 por empresa por 30 días. Al pagar antes de vencer se conservan los días pendientes. Se mantienen las secciones de equipo, facturación, dispositivos y soporte según los permisos de cada usuario.

El navegador y el servidor usan la misma constante. Culqi recibe 8000 céntimos en PEN. La integración opcional de Mercado Pago usa 80.00 PEN. Las notificaciones con otra moneda o monto no activan el plan. Antes de publicar hay que conciliar cualquier pago anterior pendiente, en particular los que estuvieran en dólares.

## Movimientos → Historial

- Selecciona Todo, Hoy, Ayer, Últimos 7 días, Este mes o Personalizado. El intervalo incluye ambos extremos. Las fechas usan el calendario local del dispositivo.
- Combina el texto de búsqueda con fuente, operación, pago y responsable. Limpiar filtros recupera todos los registros cargados. La vista conserva el límite previo de 500 transacciones recientes. Los movimientos de almacén, proveedores y ajustes proceden de sus respectivas listas.
- El Excel incluye las filas filtradas y su estado. Las columnas de importe requieren permiso financiero. En la tabla, ingresos y salidas se distinguen por color y signo.
- Las ventas netas descuentan devoluciones. El saldo resta compras y mermas a las ventas netas. Las operaciones anuladas quedan fuera de las sumas. Los ajustes por merma usan el costo actual disponible y son aproximados. Este saldo no representa la utilidad contable ni el arqueo físico de efectivo.
- Ver gráficos muestra las últimas 14 jornadas, 8 semanas o 6 meses hasta el final del intervalo. Los indicadores abarcan toda la selección cargada.

## Almacén e Inicio

El valor al costo se calcula sumando la cantidad por el costo registrado de cada producto. Si falta un costo positivo en una existencia, el resumen indica que el valor es parcial. Almacén muestra por separado el valor de referencia, calculado con el precio de cada presentación. El total de Inicio suma solo los costos de tienda y almacén, sin incluir lotes pendientes de clasificar. Se requiere acceso a ambos módulos y permiso financiero para ver este total.

El mapa permite buscar por ubicación, código, prenda, talla, color y marca. El filtro de ocupación distingue ubicaciones vacías de las que tienen existencias. Las cantidades se convierten a números antes de sumar.

## Verificación local

Se revisó la compilación de producción y se ejecutaron ESLint, las pruebas de API e interfaz y los flujos de Chromium con servicios simulados. También se probaron las cuatro pantallas a 375 y 1280 píxeles con datos ficticios, el filtro de ocupación, los gráficos y la exportación filtrada por Yape. La validación del archivo Excel incluyó la lectura de las filas descargadas.

No se publicaron cambios, no se usaron claves reales y no se realizaron cargos. Para instalar, consulta el README de la carpeta principal.
