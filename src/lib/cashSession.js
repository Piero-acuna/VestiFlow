// Esta URL se puede guardar como favorito en el terminal. No contiene credenciales.
export const temporarySession = typeof window !== "undefined" &&
  new URLSearchParams(window.location?.search).get("caja") === "1";
export const idleMs = 30 * 60 * 1000;

export function watchOperator(expire, target = window, now = () => Date.now()) {
  let last = now(), timer, done = false;
  const events = ["pointerdown", "keydown", "wheel", "touchstart"];
  function check() {
    if (done) return false;
    clearTimeout(timer);
    const remaining = idleMs - (now() - last);
    if (remaining <= 0 || remaining > idleMs) {
      stop();
      expire();
      return false;
    }
    timer = setTimeout(check, remaining);
    return true;
  }
  function activity(event) {
    // Al despertar de suspensión comprobar el plazo ANTES de renovarlo.
    if (!check()) {
      event.preventDefault();
      event.stopImmediatePropagation();
    } else if (event.isTrusted) last = now();
  }
  function stop() {
    done = true;
    clearTimeout(timer);
    for (const name of events) target.removeEventListener(name, activity, true);
    target.removeEventListener("focus", check);
    target.document.removeEventListener("visibilitychange", check);
  }
  for (const name of events) target.addEventListener(name, activity, true);
  target.addEventListener("focus", check);
  target.document.addEventListener("visibilitychange", check);
  check();
  return stop;
}
