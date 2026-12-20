import {useEffect, useRef, useState} from "react";
import {useAuth} from "../contexts/AuthContext";
import {supabase} from "../lib/supabaseClient";
import {isDni,isRuc} from "../utils/sunatValidation";

// Solo busca documentos editados por el usuario. Abrir una ficha guardada no consume cuota.
export function useDocumentFill({companyId,scope,mode,setForm,disabled=false}){
  const {currentUser}=useAuth();
  const actorId=currentUser?.uid;
  const [notice,setNotice]=useState("");
  const task=useRef(null);
  const filled=useRef({});
  const initial=useRef(null);
  function cancel(){
    task.current?.abort();
    task.current=null;
  }
  useEffect(()=>{
    filled.current={};
    initial.current=null;
    setNotice("");
    return cancel;
  },[actorId,companyId,scope]);
  useEffect(()=>{if(disabled){cancel();setNotice("");}},[disabled]);

  function change(raw,formBefore,update){
    const previous=formBefore.ruc;
    const number=raw.replace(/\D/g,"").slice(0,11);
    if(number===previous)return;
    cancel();
    setNotice("");
    // Al sustituir un documento guardado, evitar combinar su identidad con la nueva.
    const old={...filled.current};
    if(!initial.current && (isDni(previous) || isRuc(previous))){
      const keys=mode==="supplier"?["name","address",...(isDni(previous)?["contact"]:[])]:
        ["razonSocial","direccion","departamento","provincia","distrito","ubigeo"];
      for(const key of keys)if(formBefore[key])old[key]=formBefore[key];
    }
    initial.current=true;
    filled.current={};
    update(number);
    setForm(form=>{
      const next={...form};
      for(const [key,value] of Object.entries(old))if(next[key]===value)next[key]="";
      return next;
    });
    if(disabled || !companyId || !actorId)return;
    const dni=mode!=="sunat" && isDni(number);
    if(!dni && !isRuc(number)){
      if(number.length===11)setNotice("Revisa el número de RUC.");
      return;
    }
    const ctrl=new AbortController();
    task.current=ctrl;
    const timer=setTimeout(async()=>{
      try{
        setNotice("Consultando "+(dni?"DNI":"RUC")+"…");
        const {data}=await supabase.auth.getSession();
        if(ctrl.signal.aborted)return;
        if(data.session?.user?.id!==actorId)throw Error();
        const res=await fetch("/api/documento",{method:"POST",cache:"no-store",signal:ctrl.signal,
          headers:{"Content-Type":"application/json",Authorization:"Bearer "+data.session.access_token},
          body:JSON.stringify({actorId,companyId,number})});
        const answer=await res.json();
        if(ctrl.signal.aborted)return;
        if(!res.ok || !answer.name){
          setNotice((answer.error || "Documento no encontrado.")+" Puedes completar los datos manualmente.");
          return;
        }
        const values=mode==="supplier"?{name:answer.name,contact:dni?answer.name:null,address:answer.address}:
          {razonSocial:answer.name,direccion:answer.address,...(mode==="sunat"?{
            distrito:answer.distrito,provincia:answer.provincia,departamento:answer.departamento,ubigeo:answer.ubigeo
          }:{})};
        const fields=Object.entries(values).filter(([,v])=>v);
        filled.current=Object.fromEntries(fields);
        setForm(form=>{
          if(form.ruc!==number)return form;
          const next={...form};
          for(const [key,value] of fields)if(!next[key]?.trim())next[key]=value;
          return next;
        });
        setNotice("Documento encontrado. Revisa los datos antes de guardar.");
      }catch{
        if(!ctrl.signal.aborted)setNotice("Consulta no disponible. Puedes completar los datos manualmente.");
      }
    },dni?800:350);
    ctrl.signal.addEventListener("abort",()=>clearTimeout(timer),{once:true});
  }
  return {change,notice};
}
