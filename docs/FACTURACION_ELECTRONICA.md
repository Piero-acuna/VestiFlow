# Facturación electrónica SUNAT (boleta y factura)

SUNAT no tiene una API pública para "emitir": se emite a través de un **PSE/OSE autorizado**.
Vestiflow se conecta a **Nubefact** (API JSON). Cada empresa usa **su propia cuenta** de Nubefact.

## Puesta en marcha (una sola vez)
1. **Base de datos:** pegar `supabase/PENDIENTES_0040_0042.sql` en Supabase → SQL Editor → Run (es repetible). Aplica 0040, 0041 y 0042.
2. **Vercel → Environment Variables:** crear `EINVOICE_ENC_KEY` (32 bytes). Se genera con:
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
   Con esta clave se cifra el TOKEN de cada empresa. **Si la pierdes o la cambias, cada Dueño debe volver a guardar su token.**
   Variables que ya existían y se usan igual: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`.
3. **Cada empresa (Dueño):** Panel → Facturación → *Facturación electrónica SUNAT*:
   pegar **RUTA** y **TOKEN** (Nubefact → API/Integración), confirmar las series y activar.
   Con una cuenta **demo** de Nubefact las series son `BBB1` (boleta) y `FFF1` (factura).
   Si ya emitías con esa serie en otro sistema, indicar el **número que sigue** (solo antes de emitir desde Vestiflow).

## Cómo se usa
- **Al cobrar** (Registrar Venta): elegir *Boleta SUNAT* o *Factura SUNAT*, completar el cliente y confirmar.
  La venta se guarda primero; si la emisión falla no se pierde nada y se reintenta desde Historial.
- **Después** (Movimientos → Historial): botón "Emitir comprobante electrónico" en la venta. La insignia
  muestra serie-número y estado (aceptada / enviada a SUNAT / pendiente / error) con enlace al PDF.

## Reglas que aplica el sistema
- Precios con IGV incluido (18%); el IGV se calcula por línea y la suma cuadra con el total.
- **Factura:** exige RUC válido (con dígito verificador), razón social y dirección.
- **Boleta:** a "clientes varios" hasta S/ 700; por encima SUNAT exige DNI, carnet de extranjería o pasaporte.
- Una venta = un comprobante. Repetir la emisión devuelve el ya emitido. Numeración correlativa sin saltos.
- Solo Dueño o empleados con permiso *registrar ventas*, y con suscripción activa.

## Seguridad
- El token se cifra (AES-256-GCM) en el servidor, la tabla de credenciales no es legible desde el navegador,
  y la RUTA solo acepta hosts de Nubefact (el servidor hace la llamada).
- El navegador no envía montos: el servidor los lee de las ventas guardadas.

## Alcance actual (no incluido todavía)
Notas de crédito/débito y anulación de comprobantes, guías de remisión, operaciones exoneradas/inafectas,
moneda distinta de soles. Una venta con devoluciones no se puede facturar desde la pantalla (requiere nota de crédito).
