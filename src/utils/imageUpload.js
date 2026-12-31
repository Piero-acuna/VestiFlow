import {encodePhoto} from "./photoCodec.js";

const prepared=new WeakMap();
let queue=Promise.resolve(),worker,idle;
function stop(){
  worker?.terminate();
  worker=null;
}
function offload(file){
  if(typeof Worker==="undefined" || typeof OffscreenCanvas==="undefined") return null;
  clearTimeout(idle);
  return new Promise(resolve=>{
    const timeout=setTimeout(()=>finish(null),20000);
    function finish(value){
      clearTimeout(timeout);
      if(!value) stop();
      else {
        worker.onmessage=worker.onerror=worker.onmessageerror=null;
        idle=setTimeout(stop,6000);
      }
      resolve(value);
    }
    try{
      worker??=new Worker(new URL("./photoWorker.js",import.meta.url),{type:"module"});
      worker.onmessage=e=>finish(e.data);
      worker.onerror=worker.onmessageerror=()=>finish(null);
      worker.postMessage(file);
    }catch{finish(null);}
  });
}

// Una sola decodificación grande a la vez, incluso al elegir varios colores.
// Las fotos solo se envían desde el servicio al confirmar el registro.
export async function compressImage(file){
  if(!file?.type?.startsWith("image/") || !file.size) throw new Error("Selecciona una foto válida.");
  if(!prepared.has(file)){
    const job=queue.then(async()=>await offload(file) || encodePhoto(file));
    prepared.set(file,job);
    queue=job.then(()=>{},()=>prepared.delete(file));
  }
  return prepared.get(file);
}
