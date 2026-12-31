// Agrupa eventos del navegador, nunca mutaciones ni reintentos manuales.
// Una pestaña oculta no genera lecturas. Al volver se consulta el estado actual.
export function visibleRefresh(read, {initial=true, online=false, delay=180}={}) {
  let timer;
  function schedule() {
    clearTimeout(timer);
    if (document.visibilityState === "hidden") return;
    timer = setTimeout(() => {
      if (document.visibilityState !== "hidden") void read();
    },delay);
  }
  window.addEventListener("focus",schedule);
  document.addEventListener("visibilitychange",schedule);
  if (online) window.addEventListener("online",schedule);
  if (initial) schedule();
  return () => {
    clearTimeout(timer);
    window.removeEventListener("focus",schedule);
    document.removeEventListener("visibilitychange",schedule);
    if (online) window.removeEventListener("online",schedule);
  };
}
