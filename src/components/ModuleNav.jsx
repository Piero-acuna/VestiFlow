import {useEffect,useRef,useState} from "react";
import {LayoutDashboard,Package,ShoppingCart,Truck,Warehouse,LayoutGrid,Download,X} from "lucide-react";
import {install} from "../lib/install";
import {temporarySession} from "../lib/cashSession";

const icons={dashboard:LayoutDashboard,inventory:Package,movements:ShoppingCart,warehouse:Warehouse,suppliers:Truck};
const primary=["dashboard","inventory","movements"];

export default function ModuleNav({tabs,active,onSelect}) {
  const dialog=useRef(null);
  const [help,setHelp]=useState(false);
  const [installed,setInstalled]=useState(()=>window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone);
  useEffect(()=>{
    const done=()=>{setInstalled(true);dialog.current?.close();};
    window.addEventListener("appinstalled",done);
    return ()=>window.removeEventListener("appinstalled",done);
  },[]);
  function choose(id) {
    dialog.current?.close();
    onSelect(id);
    window.scrollTo(0,0);
    document.getElementById("vf-content")?.focus({preventScroll:true});
  }
  function open(showHelp=false) {
    setHelp(showHelp);
    if (!dialog.current.open) dialog.current.showModal();
  }
  async function requestInstall() {
    try { if (await install()) {dialog.current.close();return;} }
    catch { /* El navegador puede exigir la instalación desde su menú. */ }
    open(true);
  }
  function item(tab,compact=false) {
    const Icon=icons[tab.id];
    return <button key={tab.id} type="button" data-module={tab.id} onClick={()=>choose(tab.id)}
      aria-current={active===tab.id?"page":undefined}>
      {Icon ? <Icon aria-hidden="true"/> : tab.icon}
      <span>{compact && tab.id==="movements" ? "Ventas" : tab.label}</span>
    </button>;
  }
  const installButton=!installed && !temporarySession && <button className="vf-install" onClick={requestInstall}><Download aria-hidden="true"/>Instalar VestiFlow</button>;
  return <>
    <nav className="vf-nav vf-desktop" aria-label="Módulos">
      {tabs.map(tab=>item(tab))}
      {installButton}
    </nav>
    <nav className="vf-dock" aria-label="Accesos rápidos">
      {tabs.filter(t=>primary.includes(t.id)).map(t=>item(t,true))}
      <button type="button" aria-haspopup="dialog" onClick={()=>open()} className={primary.includes(active)?"":"selected"}>
        <LayoutGrid aria-hidden="true"/><span>Más</span>
      </button>
    </nav>
    <dialog ref={dialog} className="vf-menu" aria-labelledby="vf-menu-title" onClick={e=>{if(e.target===dialog.current) dialog.current.close();}}>
      <div>
        <div className="flex items-center justify-between mb-3">
          <h2 id="vf-menu-title" className="text-lg font-bold">{help?"Instalar VestiFlow":"Módulos"}</h2>
          <button aria-label="Cerrar menú" onClick={()=>dialog.current.close()}><X size={20}/></button>
        </div>
        {help ? <div className="text-sm text-slate-300 space-y-3">
          <p><strong>En iPhone o iPad</strong> abre la tienda en Safari, toca Compartir y elige Agregar a inicio.</p>
          <p><strong>En Android o computadora</strong> abre el menú del navegador y elige Instalar aplicación o Añadir a pantalla de inicio si está disponible.</p>
          <p>Necesitas internet para acceder y confirmar ventas.</p>
        </div> : <>
          <div className="vf-grid">{tabs.map(tab=>item(tab))}</div>
          {installButton}
        </>}
      </div>
    </dialog>
  </>;
}
