import {useState,useEffect} from "react";
export function useConnection() {
  const [online,set]=useState(()=>navigator.onLine!==false);
  useEffect(()=>{
    const up=()=>set(true), down=()=>set(false);
    window.addEventListener("online",up);
    window.addEventListener("offline",down);
    return ()=>{window.removeEventListener("online",up);window.removeEventListener("offline",down);};
  },[]);
  return online;
}
