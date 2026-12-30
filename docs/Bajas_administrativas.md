# Bajas administrativas de pruebas vencidas

La versión visible sigue siendo v1. El cambio a siete días se aplica únicamente a nuevas altas mediante la 0070. No reduce pruebas concedidas ni suscripciones anteriores. La 0069 es independiente y modifica los cupos de Start y Pro.

## Alcance

El proceso de baja es administrativo y exclusivo de Supabase. Está reservado para pruebas vencidas de una sola persona sin pagos, comprobantes electrónicos, perfil de facturación ni permisos de administración de plataforma. Las empresas con empleados, archivos fuera de la carpeta de la empresa o suscripciones activas requieren revisión separada.

El instalador local incluye la 0070. La baja requiere además las migraciones 0071 a 0074 y la función vf-close-trial del proyecto correspondiente. La dirección del servicio en las migraciones 0071 y 0074 corresponde a VestiFlow. No reutilices esa dirección en otras instalaciones.

## Vista previa para futuras cuentas

En SQL Editor, un administrador puede consultar el resumen sin generar una orden. Sustituye los datos de ejemplo por el identificador y el correo verificados de la misma cuenta.

```sql
select vf_trial_admin.close_trial('00000000-0000-0000-0000-000000000000'::uuid, 'ejemplo@example.org');
```

La vista previa muestra productos, movimientos y fotos. No modifica el acceso. Confirma el alcance con la persona autorizada antes de solicitar una baja definitiva. La eliminación de la empresa incluye el historial y sus reservas. Comprueba la necesidad de conservar una copia antes de aprobarla.

## Seguimiento de una baja autorizada

El procedimiento administrativo requiere una confirmación explícita vinculada al UUID. Una orden emitida caduca en cinco minutos y solo se puede reclamar una vez. El servicio retira los archivos de product-photos mediante Storage. Después vuelve a validar el alcance, retira las reservas de esa empresa y elimina la cuenta con sus datos asociados. Nunca compartas encabezados de la cola ni credenciales del servidor.

La entrega de una orden no confirma la eliminación. Verifica el resultado de la función, la ausencia de la identidad en Authentication, del perfil en users, de la empresa en companies y de sus objetos en Storage. Las fotos y la base de datos se procesan por separado. Si la baja se interrumpe, el perfil puede quedar inactivo y algunas fotografías pueden haberse retirado. Revisa el estado antes de repetir la operación. Las copias de seguridad previas se gestionan por separado.

## Recuperación desde v1.0.2

Instala la 0074 con la cola de bajas en reposo y despliega la función de la misma versión. El aviso HTTP solo contiene una referencia aleatoria. La función solicita a PostgreSQL una orden previa, vigente y de un solo uso. La autorización final nunca viaja por la cola. El sistema comprueba las rutas al tomar la orden y la cantidad restante antes de cada lote.

1. Guarda la referencia devuelta en el campo orden. Consulta su progreso desde SQL Editor con el rol administrador.
2. Si la operación se interrumpe, espera el vencimiento de cinco minutos y verifica que la ejecución anterior terminó. Repite la vista previa para ver el número real de fotos pendientes. El contador de progreso corresponde al último control.
3. Revisa de nuevo el UUID, el correo y el alcance. Solo con aprobación vigente repite la llamada de vista previa con un tercer argumento de texto formado por ELIMINAR, un espacio y el UUID exacto. La nueva orden sustituye a la caducada y procesa únicamente las fotos restantes. No hay reintentos destructivos automáticos.
4. Comprueba el estado completada y la ausencia de la cuenta y sus objetos. La reanudación completa la baja, no recupera las fotos ya eliminadas.

```sql
select job,stage,remaining,updated_at from vf_trial_admin.progress
where job='00000000-0000-0000-0000-000000000000'::uuid;
```
