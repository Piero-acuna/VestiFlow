import { logError } from "./logger";
export function printTestTicket(onError) {
  return printHtml(
    `<!doctype html><html lang="es"><meta charset="utf-8">
    <style>body{width:48mm;font:12px monospace;text-align:center;margin:0}</style>
    <h2>VestiFlow</h2><strong>PRUEBA DE IMPRESIÓN</strong>
    <p>${new Date().toLocaleString("es-PE", { timeZone: "America/Lima" })}</p>
    <p>0123456789 · S/ 0.00<br>ÁÉÍÓÚ Ñ</p><hr>FIN DE PRUEBA</html>`,
    onError,
  );
}

function printHtml(html, onError) {
  // Se imprime desde un <iframe> oculto en vez de window.open(): un popup
  // nuevo puede ser bloqueado por el navegador, mientras que un iframe
  // dentro de la misma página no cuenta como pop-up y no requiere permiso.
  // SEGURIDAD (CSP): el HTML del recibo ya NO lleva un <script> en línea. Un iframe
  // srcdoc hereda la Content-Security-Policy de la página (script-src 'self'), que
  // bloquearía ese script. No hace falta: iframe.onload (abajo) llama a print().
  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  iframe.setAttribute("aria-hidden", "true");

  // Se espera un poco antes de quitar el iframe: si se saca apenas se
  // dispara el evento, algunos navegadores (Chrome en particular) cancelan
  // el diálogo de impresión que recién se abrió.
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    setTimeout(() => {
      iframe.remove();
    }, 1000);
  };

  iframe.onload = () => {
    try {
      // "afterprint" (soportado en Chrome/Edge/Firefox) avisa cuando el
      // usuario cierra el diálogo de impresión — ahí sí es seguro limpiar.
      iframe.contentWindow?.addEventListener?.("afterprint", cleanup);
      iframe.contentWindow.focus();
      iframe.contentWindow.print();
    } catch (err) {
      onError?.();
      logError("Error al imprimir ticket de prueba:", err);
      cleanup();
    }
  };

  iframe.srcdoc = html;
  document.body.appendChild(iframe);
  // Red de seguridad por si "afterprint" nunca llega (ej. el usuario
  // cancela sin que el navegador dispare el evento).
  setTimeout(cleanup, 6000);

  return true;
}
