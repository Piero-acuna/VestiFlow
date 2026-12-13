# Facturación electrónica SUNAT (boleta y factura) — emisión directa

Vestiflow emite **directo a SUNAT** (sistema SEE – *Del Contribuyente*), sin proveedor intermedio:

```
venta guardada → XML UBL 2.1 → firma digital (tu certificado) → ZIP → SOAP sendBill → CDR de SUNAT
```
Todo ocurre en el servidor (`api/einvoice-emit.js` + `api/_sunat/*`). El navegador solo manda *qué ventas* y los
datos del cliente; los montos salen de la base. El PDF (representación impresa con QR y hash) se arma en el navegador.

## Puesta en marcha (una sola vez)
1. **Base de datos:** pegar `supabase/PENDIENTES_0040_0043.sql` en Supabase → SQL Editor → Run (se puede repetir).
2. **Vercel → Environment Variables:** crear `EINVOICE_ENC_KEY` (32 bytes), con:
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
   Cifra la clave SOL, el certificado y su clave. **Si la cambias, hay que volver a guardarlos.** Luego hacer *redeploy*.
   (Opcional) `SUNAT_SIGN_ALGO=sha1` fuerza firma SHA-1; por defecto es SHA-256.
3. **Panel → Facturación → Facturación electrónica SUNAT (Dueño):** elegir **Pruebas (beta)**, completar RUC, razón social,
   dirección fiscal y ubigeo, pulsar **Usar certificado de prueba**, activar y guardar.
4. Emitir una boleta de prueba (cobrando con *Boleta SUNAT* o desde Historial) y revisar el PDF, el XML y el CDR.
5. Para producción: certificado digital real (.pfx/.p12), **usuario SOL secundario** con perfil de envío de comprobantes,
   y que la empresa esté **autorizada como emisor electrónico** en SUNAT. Cambiar a **Producción**, subir el certificado,
   cargar usuario/clave SOL y, si ya emitías en esas series con otro sistema, indicar el número que sigue.

## Ambientes
- **Pruebas (beta):** servicio de pruebas de SUNAT (`e-beta`), credenciales públicas `MODDATOS`/`moddatos`, sin validez
  tributaria. Los comprobantes salen marcados **PRUEBA**. Tiene su **propia numeración**: probar no gasta números reales.
- **Producción:** servicio real de SUNAT. Usa tu clave SOL y tu certificado.

## Reglas que aplica el sistema
- Precios con IGV incluido (18%); el IGV se calcula por línea y la suma cuadra con el total.
- **Factura:** RUC válido (con dígito verificador), razón social y dirección. **Boleta:** a "clientes varios" hasta S/ 700;
  por encima SUNAT exige DNI, carnet de extranjería o pasaporte.
- Una venta = un comprobante (por ambiente). Repetir devuelve el ya emitido. Numeración correlativa sin saltos.
- Si se corta la conexión después de enviar, el reintento **conserva número, fecha y datos** y, si SUNAT dice que ya lo
  tiene (error 1033), **recupera su CDR** (producción) en vez de duplicar.
- Solo Dueño o empleados con permiso *registrar ventas*, y con suscripción activa.
- Se guarda por comprobante: XML firmado, CDR de SUNAT y los datos del PDF (descargables desde la ventana de emisión).
  **SUNAT exige conservar el XML**: no los borres.

## Seguridad
- Certificado, su clave y la clave SOL se cifran (AES-256-GCM) en el servidor; la tabla de credenciales no se puede leer ni
  escribir desde el navegador, y nunca se devuelven. En el navegador solo se ve quién emitió el certificado y hasta cuándo vale.
- El certificado de prueba no se acepta en producción.

## Alcance actual (no incluido todavía)
Notas de crédito/débito y comunicación de baja (anulación), resumen diario, guías de remisión, operaciones exoneradas/
inafectas, moneda distinta de soles y envío del comprobante por correo. Una venta con devoluciones no se puede facturar
desde la pantalla (requiere nota de crédito).

## Importante
Esta integración se probó con simulaciones del servicio de SUNAT y verificando la firma localmente. **La prueba definitiva es
tu primera emisión en el ambiente beta**; si SUNAT observa algún dato, el mensaje aparece tal cual en la pantalla.
