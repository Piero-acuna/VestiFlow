# Registro de transición · 20 de diciembre de 2026

**Aplicada en Supabase** con el identificador 20261220233704 y el nombre vestiflow_0052_unificar_caja_y_reservas_con_respaldo. El archivo de referencia en supabase/upgrade solo corresponde a la instalación mixta anterior. No volver a aplicarlo. No ejecutar automáticamente las migraciones históricas sobre la instalación actual.

## Datos y operación

- Se verificó dentro de la transacción una copia fila por fila de las 40 tablas públicas en el esquema privado vf_respaldo_0052. También se conservaron definiciones de funciones y disparadores afectados y los permisos de tablas. Los roles anon y authenticated carecen de acceso a ese esquema. La copia está en la misma base y se debe proteger y gestionar como datos privados. No es una copia externa de Auth ni de los archivos de Storage.
- Se mantuvieron una empresa, una cuenta, un perfil, 17 productos, 8 movimientos, una promoción activa y 6 objetos de Storage. Después de la transición se compararon productos, movimientos, empresas, perfiles, suscripciones, registro de operaciones, turnos antiguos, stock y productos de almacén y proveedores con la copia. Ninguna diferencia en esas diez tablas.
- Se conservó el identificador del turno activo con S/ 20 iniciales. El cierre histórico con diferencia de +S/ 30 permanece separado. Las tablas antiguas de caja conservan el historial. El fondo de apertura no generó ingresos. No se registraron reservas ni cobros reales en la transición.
- Se actualizaron vf_ops, vf_price y caja_operar, se retiraron de transactions los dos disparadores anteriores de caja y se mantuvieron sus definiciones. La firma antigua de seis argumentos de record_sale quedó en el esquema privado. Se retiró TRUNCATE para los roles de cliente y se validó la restricción de contadores pendientes.
- Una cotización de lectura devolvió S/ 95 de precio regular, S/ 4.75 de descuento y S/ 90.25 de total. S/ 31 de adelanto dejarían S/ 59.25 si no cambia la promoción. No se ha cargado esa cantidad en producción.

## Comprobación y recuperación

En PostgreSQL local se verificaron el escenario de transición con arqueo, el reintento de la venta y del adelanto, y la instalación desde cero con esquemas simulados de Auth y Storage. La prueba de arqueo sin promoción terminó con S/ 115 en efectivo y diferencia cero. La prueba con descuento se verificó en Chromium con una base local. Las pruebas locales no sustituyen una prueba de usuario después del despliegue de Vercel.

Si se detecta una incidencia, pausar temporalmente las escrituras, preservar las operaciones posteriores y reproducir el problema en una copia. Comparar las filas de vf_records por id y las funciones con vf_respaldo_0052.funciones. Recuperar de forma selectiva y conciliar antes de reabrir. No restaurar masivamente el esquema antiguo sobre ventas nuevas. El ZIP no incluye registros privados ni archivos de clientes.

La revisión posterior de Supabase conserva avisos sobre la protección de contraseñas filtradas, tres funciones con ruta de búsqueda mutable y funciones con privilegios del definidor que requieren revisión individual. La transición no modifica el acceso a Auth, las claves de Vercel ni los entornos de facturación.
