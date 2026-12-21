# VestiFlow 2.18.0 · Revisión del 21 de diciembre de 2026

**Resultado** — Candidato para pruebas de despliegue. Queda pendiente la verificación del entorno real antes de habilitar cobros y facturación en producción.

## Qué se comprobó

| Área | Evidencia | Alcance |
|---|---|---|
| Supabase conectado | Estado ACTIVE_HEALTHY, migración 0059 presente, 40 tablas públicas con RLS habilitada, 50 políticas en public y 3 en storage | Lectura de metadatos y conteos. No se modificó la base. |
| Diferencias de esquema | El instalador contiene 38 tablas públicas. En el proyecto también existen caja_turnos con una fila y caja_movimientos sin filas. La función caja_asignar_venta no tiene disparadores asociados. | Conservar ambos objetos y el historial en la copia real. |
| Aislamiento | Un dueño ve sus propios datos. El segundo no recibe productos, usuarios, proveedores, transacciones ni ganancias de la primera empresa. | Dos empresas ficticias en PostgreSQL 17 antes y después de restaurar. No cubre todas las políticas posibles. |
| Flujos | Reservas, promociones, adelantos, devoluciones, cierre de caja, ventas, permisos, facturación simulada y pagos simultáneos. | Sin cobros, emisiones ni devoluciones reales. Seis avisos del mismo pago produjeron una sola aplicación. |
| Recuperación | Se compararon las filas y el contenido de 38 tablas públicas y 3 tablas simuladas de auth y storage. | Copia local con pg_dump y pg_restore. No incluye fotos reales ni comprueba las copias del proveedor. |
| Aplicación | 283 pruebas de API e interfaz, 33 de navegación y 41 de controles del navegador. Compilación, lint y prueba de carga inicial satisfactorias. | Configuración simulada. Los tiempos reales dependen del dispositivo y la conexión. |

## Antes de publicar

1. Conserva la versión desplegada anterior y la configuración vigente. Verifica en Supabase la última copia disponible, la retención y el punto de recuperación. Guarda por separado los objetos de Storage y sus rutas. Se observaron seis objetos. Custodia las claves de facturación por separado, incluidas las anteriores que aún sean necesarias. No incluyas claves ni copias en este ZIP.
2. Ensaya una restauración en un entorno aislado con salidas a pagos, correos y facturación desactivadas. Compara ventas, saldo de reservas, cierres, usuarios, documentos y fotos con el origen. Registra la fecha y duración. El instalador de proyectos nuevos no restaura los datos de un negocio.
3. Con variables ya inyectadas en un entorno privado, ejecuta `npm run check:production`. Comprueba formatos y coincidencia de URL sin imprimir valores ni contactar proveedores. No valida titularidad, vigencia, modo real de SUNAT ni credenciales remotas. Los avisos de correo y alertas requieren revisión. No copies claves privadas a variables VITE_.
4. En Linux con Node 24 y PostgreSQL 17 ejecuta `npm ci`, `npm run test:release` y `npm run build`. La prueba de navegador requiere Chromium. Consulta BASE_DE_DATOS_LOCAL.md para los requisitos del ensayo SQL.
5. Publica una vista previa con datos de ensayo. Verifica inicio de sesión, permisos de dos empresas, apertura y cierre de caja, venta con adelanto, reimpresión y facturación de prueba. Comprueba las cabeceras reales y el envío de alertas en el entorno autorizado. Publica frontend y API juntos únicamente tras verificar estos pasos.
6. Ante errores de cobro o emisión, pausa la operación afectada y concilia el estado con el proveedor antes de repetirla. Si falla el despliegue, vuelve a la versión anterior compatible en Vercel. Esta entrega no modifica el esquema. No restaures la base para revertir únicamente la interfaz.

Referencias de Supabase — [Copias y restauración](https://supabase.com/docs/guides/platform/backups) y [seguridad por filas](https://supabase.com/docs/guides/database/postgres/row-level-security).
