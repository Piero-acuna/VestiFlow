import {useEffect,useState} from "react";
import {day} from "./core";
const clock=new Intl.DateTimeFormat("en-GB",{timeZone:"America/Lima",hourCycle:"h23",hour:"2-digit",minute:"2-digit",second:"2-digit"});
export function ruleMinimum(d){
  return Math.max(Number(d.qty)||1, d.mode==="3x2"?3:["2x1","second","combo"].includes(d.mode)?2:1);
}
export function availability(d,state,now){
  const today=day(now),time=clock.format(now);
  const end=d.endHour?.length===5 ? d.endHour+":00" : d.endHour;
  if(today>d.end || (today===d.end && end && time>end)) return "Finalizada";
  if(state!=="active") return "Pausada";
  if(today<d.start) return "Programada";
  if(d.startHour && time<d.startHour) return "Comienza a las "+d.startHour;
  if(end && time>end) return "Fuera de horario";
  return "En horario";
}
export function useLimaClock(){
  const [now,set]=useState(()=>new Date());
  useEffect(()=>{
    const tick=()=>set(new Date());
    const timer=setInterval(tick,30000);
    window.addEventListener("focus",tick);
    return ()=>{clearInterval(timer); window.removeEventListener("focus",tick);};
  },[]);
  return now;
}
