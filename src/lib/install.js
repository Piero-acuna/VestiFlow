let invitation;
export function registerInstall() {
  window.addEventListener("beforeinstallprompt",event=>{
    event.preventDefault();
    invitation=event;
  });
  window.addEventListener("appinstalled",()=>{invitation=null;});
  if (import.meta.env.PROD && "serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js",{updateViaCache:"none"}).catch(()=>{
      console.warn("No se pudo preparar el aviso sin conexión.");
    });
  }
}
export async function install() {
  if (!invitation) return false;
  const prompt=invitation;
  invitation=null;
  await prompt.prompt();
  return (await prompt.userChoice).outcome==="accepted";
}
