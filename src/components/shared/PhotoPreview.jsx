import {useEffect,useState} from "react";
import {compressImage} from "../../utils/imageUpload";

export default function PhotoPreview({file,alt}){
  const [preview,setPreview]=useState(null);
  useEffect(()=>{
    let active=true,url;
    compressImage(file).then(({thumb,blob})=>{
      if(!active)return;
      url=URL.createObjectURL(thumb);
      setPreview({url,size:Math.max(1,Math.round(blob.size/1024))});
    }).catch(()=>{if(active)setPreview({error:true});});
    return ()=>{active=false;if(url)URL.revokeObjectURL(url);};
  },[file]);
  if(preview?.error)return <span role="alert" className="text-[10px] text-rose-300">Foto inválida</span>;
  return <>
    <img src={preview?.url} alt={alt} decoding="async" className="w-full h-full object-cover object-top bg-slate-800"/>
    {preview?<span className="absolute top-0 left-0 rounded-br bg-black/75 text-white text-[9px] px-0.5">{preview.size} KB</span>:
      <span role="status" aria-label="Preparando foto" className="absolute inset-0 m-auto h-4 w-4 rounded-full border-2 border-amber-400 border-t-transparent motion-safe:animate-spin"/>}
  </>;
}
