// Mismo procesamiento en el worker y en navegadores sin OffscreenCanvas.
async function decode(file,worker){
  if(typeof createImageBitmap==="function"){
    try {return await createImageBitmap(file,{imageOrientation:"from-image"});}
    catch {if(worker) throw new Error("Decodificación no disponible");}
  }
  const url=URL.createObjectURL(file);
  try{
    const image=new Image();
    image.src=url;
    await image.decode();
    return image;
  }finally{URL.revokeObjectURL(url);}
}

export async function encodePhoto(file,worker=false){
  const image=await decode(file,worker);
  const canvas=worker?new OffscreenCanvas(1,1):document.createElement("canvas");
  const w=image.width,h=image.height;
  function draw(limit){
    const scale=Math.min(1,limit/Math.max(w,h));
    canvas.width=Math.max(1,Math.round(w*scale));
    canvas.height=Math.max(1,Math.round(h*scale));
    const ctx=canvas.getContext("2d",{alpha:false});
    ctx.fillStyle="#fff";
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.imageSmoothingQuality="high";
    ctx.drawImage(image,0,0,canvas.width,canvas.height);
  }
  async function encode(type,quality){
    const blob=worker?await canvas.convertToBlob({type,quality})
      :await new Promise(resolve=>canvas.toBlob(resolve,type,quality));
    if(!blob?.size || blob.type!==type) throw new Error("Formato no disponible");
    return blob;
  }
  try{
    draw(960);
    let blob;
    try {blob=await encode("image/webp",0.78);}
    catch {blob=await encode("image/jpeg",0.78);}
    if(blob.size>140*1024){
      draw(800);
      const smaller=await encode(blob.type,0.71);
      if(smaller.size<blob.size) blob=smaller;
    }
    if(blob.size>2097152) throw new Error("La imagen supera el límite.");
    // Esta miniatura solo vive en el dispositivo.
    draw(144);
    return {blob,thumb:await encode("image/jpeg",0.72)};
  }finally{
    image.close?.();
    canvas.width=canvas.height=1;
  }
}
