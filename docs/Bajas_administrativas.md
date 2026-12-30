# Bajas administrativas de pruebas vencidas

La versión visible sigue siendo v1. El cambio a siete días se aplica únicamente a nuevas altas mediante la 0070. No reduce pruebas concedidas ni suscripciones anteriores. La 0069 es independiente y modifica los cupos de Start y Pro.

## Alcance

El proceso de baja es administrativo y exclusivo de Supabase. Está reservado para pruebas vencidas de una sola persona sin pagos, comprobantes electrónicos, perfil de facturación ni permisos de administración de plataforma. Las empresas con empleados, archivos fuera de la carpeta de la empresa o suscripciones activas requieren revisión separada.

El instalador local incluye la 0070. La baja requiere además las migraciones 0071 a 0075 y la función vf-close-trial del proyecto correspondiente. La dirección del servicio en las migraciones 0071, 0074 y 0075 corresponde a VestiFlow. No reutilices esa dirección en otras instalaciones.

## Vista previa para futuras cuentas

En SQL Editor, un administrador puede consultar el resumen sin generar una orden. Sustituye los datos de ejemplo por el identificador y el correo verificados de la misma cuenta.

```sql
select vf_trial_admin.close_trial('00000000-0000-0000-0000-000000000000'::uuid, 'ejemplo@example.org');
```

La vista previa muestra productos, movimientos y fotos. No modifica el acceso. Confirma el alcance con la persona autorizada antes de solicitar una baja definitiva. La eliminación de la empresa incluye el historial y sus reservas. Comprueba la necesidad de conservar una copia antes de aprobarla.

## Seguimiento de una baja autorizada

El procedimiento administrativo requiere una confirmación explícita vinculada al UUID. Una orden emitida caduca en cinco minutos y solo se puede reclamar una vez. El servicio retira los archivos de product-photos mediante Storage. Después vuelve a validar el alcance, retira las reservas de esa empresa y elimina la cuenta con sus datos asociados. Nunca compartas encabezados de la cola ni credenciales del servidor.

La entrega de una orden no confirma la eliminación. Verifica el resultado de la función, la ausencia de la identidad en Authentication, del perfil en users, de la empresa en companies y de sus objetos en Storage. Las fotos y la base de datos se procesan por separado. Si la baja se interrumpe, el perfil puede quedar inactivo y algunas fotografías pueden haberse retirado. Revisa el estado antes de repetir la operación. Las copias de seguridad previas se gestionan por separado.

## Órdenes privadas desde v1.0.3

Aplica la 0075 sin órdenes activas y despliega la función vf-close-trial de esta versión. La cola compartida recibe un aviso vacío. La selección de una orden vigente ocurre en la base. El servicio devuelve 202 sin detalles incluso si la cola está vacía. Consulta el estado privado para comprobar el resultado.

Después de verificar la vista previa y obtener la autorización, usa la misma llamada con el tercer argumento de texto compuesto por ELIMINAR, un espacio y el UUID exacto. Guarda el valor de orden devuelto. Sustituye el UUID de ejemplo por el de la orden, distinto del UUID de cuenta.

```sql
select job,stage,remaining,updated_at,expires from vf_trial_admin.status
where job='00000000-0000-0000-0000-000000000000'::uuid;
```

| Estado | Acción |
|---|---|
| pendiente | Aún puede cancelarse. La entrega del aviso no acredita que haya terminado. |
| archivos, verificando | Procesamiento iniciado. Espera a que termine. |
| revisar | Cambió el alcance o la elegibilidad. Revisa de nuevo los datos antes de confirmar. |
| fallida, requiere_confirmacion | Verifica el fin de la ejecución anterior, consulta de nuevo la vista previa y confirma únicamente si la autorización sigue vigente. |
| cancelada, sustituida | La orden anterior queda sin efecto. |
| completada | Comprueba la ausencia de la cuenta, de la empresa y de los archivos. |

Para cancelar una orden pendiente, ejecuta la siguiente consulta administrativa con su referencia. Solo el resultado verdadero confirma la cancelación.

```sql
select vf_trial_admin.cancel_pending('00000000-0000-0000-0000-000000000000'::uuid);
```

La vista indica el último recuento registrado. La vista previa consulta los archivos que quedan. Una nueva confirmación procesa solo las fotos restantes. Las fotos ya eliminadas no se recuperan al reanudar. Si el servicio no puede registrar el fallo, la orden requiere nueva confirmación al vencer los cinco minutos.
