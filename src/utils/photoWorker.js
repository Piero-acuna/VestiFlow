import {encodePhoto} from "./photoCodec.js";
self.onmessage=async ({data})=>{
  try {self.postMessage(await encodePhoto(data,true));}
  catch {self.postMessage(null);}
};
