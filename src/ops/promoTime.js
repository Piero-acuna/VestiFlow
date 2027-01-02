import {useEffect,useState} from "react";
import {day} from "./core";
const clock=new Intl.DateTimeFormat("en-GB",{timeZone:"America/Lima",hourCycle:"h23",hour:"2-digit",minute:"2-digit",second:"2-digit"});
export function ruleMinimum(d){
  return Math.max(Number(d.qty)||1, d.mode==="3x2"?3:["2x1","second","combo"].includes(d.mode)?2:1);
}
export function availability(d,state,now){
  const today=day(now),time=clock.format(now).slice(0,5);
  const end=d.endHour?.slice(0,5);
  if(today>d.end || (today===d.end && end && time>end)) return "Finalizada";
  if(state!=="active") return "Pausada";
  if(today<d.start) return "Programada";
  if(d.startHour && time<d.startHour.slice(0,5)) return "Comienza a las "+d.startHour;
  if(end && time>end) return "Fuera de horario";
  return "En horario";
}
export function useLimaClock(enabled=true){
  const [now,set]=useState(()=>new Date());
  useEffect(()=>{
    if(!enabled) return;
    let timer;
    const tick=()=>{
      clearTimeout(timer);
      const date=new Date();
      set(date);
      timer=setTimeout(tick,60000-date.getTime()%60000+50);
    };
    tick();
    window.addEventListener("focus",tick);
    return ()=>{clearTimeout(timer); window.removeEventListener("focus",tick);};
  },[enabled]);
  return now;
}

// El carrito cambia de cotización solo al cruzar un límite de horario o de fecha.
export function campaignWindow(records,now){
  const today=day(now);
  return records.filter(r=>r.state==="active" && r.data && availability(r.data,r.state,now)==="En horario")
    .map(r=>r.id+(r.data.idle ? today : "")).sort().join(",");
}
export function useCampaignWindow(records,enabled){
  const now=useLimaClock(enabled && records.length>0);
  return enabled ? campaignWindow(records,now) : "";
}
