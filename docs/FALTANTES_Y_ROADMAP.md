# Vestiflow — ¿qué falta para estar completo?

Revisión de funcionalidad frente a lo que necesita una tienda de ropa real. Estado al cierre de esta ronda.

## Ya implementado (en esta ronda)
| Función | Dónde |
|---|---|
| **Devolución de cliente** (total o parcial, con o sin reponer stock, reembolso por Efectivo/Transferencia/Yape, motivo). Antes **no había forma** de devolver o anular una venta. | Movimientos → Historial → ícono ↺ en cada venta (requiere permiso `eliminar_registros`). 0036 |
| **Conteo físico** de inventario con detección de cambios durante el conteo | Inventario → Conteo. 0037 |
| **Agregar tallas o colores** a una prenda que ya existe | Ficha de la prenda → "Agregar tallas o colores" |
| **Aplicar un precio a todas las variantes** de una prenda | Editar prenda → casilla "Aplicar … a todas" |
| **Eliminar la prenda completa** (todas sus variantes) | Ficha de la prenda → Zona de peligro |
| Búsqueda por talla ("polo l") sin falsos positivos; límites en la importación de Excel | — |

## Lo que sigue faltando (por prioridad)
**Alta — afecta la operación diaria o el cumplimiento**
1. **Descuentos y promociones en el punto de venta** (por prenda, por total, 2×1, rebajas de temporada). Hoy el precio lo fija el servidor y no hay descuento. Debe hacerse en `record_sale` con un permiso propio (`aplicar_descuentos`) y tope máximo, para que un cajero no regale mercadería.
2. ~~Número de comprobante guardado en la venta~~ — **resuelto** (0038): un número por recibo, reimpresión con el mismo número y marca COPIA.
3. **Comprobantes electrónicos (SUNAT):** el sistema emite comprobantes PDF/térmicos con serie y correlativo internos, **no** boletas/facturas electrónicas válidas. Si vas a emitir comprobantes con validez tributaria, integra un proveedor autorizado (OSE/PSE) o el facturador de SUNAT.
4. **Cierre de caja (arqueo)** por turno y por método de pago (efectivo, Yape, transferencia), con diferencia contra lo contado. Los datos ya existen (método de pago en cada venta, compra y devolución); falta la pantalla y el cierre.
5. **Reportes por prenda, talla, color y categoría:** más vendido, talla que más rota, stock inmovilizado, margen por prenda. El panel actual es genérico.

**Media**
6. **Cambios** como una sola operación (devolver una talla y llevarse otra, con diferencia de precio). Hoy son dos pasos: devolución + nueva venta.
7. **Pase Almacén → Piso de venta** emparejado automáticamente por talla/color (hoy se elige la prenda de destino a mano).
8. **Directorio de clientes** (frecuentes, teléfono, historial de compras) y separados/apartados (layaway).
9. **Reposición sugerida:** lista de prendas bajo el mínimo agrupadas por proveedor, para armar el pedido.
10. **Etiquetas por lote** (imprimir etiquetas de todo lo recién comprado/clasificado en un paso).

**Baja / según tu negocio**
11. Varias tiendas o sucursales; temporadas/colecciones; modo sin conexión; manual de usuario y asistente de primer uso (cargar prendas, proveedores, ubicaciones); copias de seguridad programadas y restauración (se manejan en Supabase: configúralas).

## Fuera del código (pendiente tuyo)
Rotar las claves expuestas, validar un cobro real con tarjeta de prueba, recorrer las pantallas con la base local, probar las fotos con Storage real, y definir el texto legal (términos, privacidad, devoluciones) con tu asesor.
