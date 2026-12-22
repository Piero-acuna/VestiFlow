import {BitArray, Code128Reader} from "@zxing/library";

// Las etiquetas generadas por VestiFlow son Code 128, incluso si tienen 13 dígitos.
// Aislar el bloque central entre franjas claras evita empezar en el borde de
// una pantalla. No se inventan barras ni se corrigen dígitos por aproximación.
function decodeStripe(reader, pixels, width) {
  const gray = new Uint8Array(width);
  let low = 255, high = 0;
  const stride = width * 4;
  for (let x=0; x<width; x++) {
    let sum = 0;
    for (let i=x*4; i<stride*3; i+=stride) {
      sum += pixels[i] + 2*pixels[i+1] + pixels[i+2];
    }
    const value = gray[x] = Math.round(sum/12);
    if (x>width*0.16 && x<width*0.84) {
      low = Math.min(low,value);
      high = Math.max(high,value);
    }
  }
  if (high-low < 24) return "";
  // Interpolar cruces entre píxeles para barras finas en cámaras de baja resolución.
  const factor = width < 600 ? 3 : 1;
  for (const ratio of [0.56,0.62,0.69,0.49,0.35]) {
    const threshold = low + (high-low)*ratio;
    const quiet = Math.max(6, Math.ceil(width*(ratio===0.56 || ratio===0.62 ? 0.019 : 0.04)));
    const edge = direction => {
      let light = 0;
      for (let x=width>>1; x>=0 && x<width; x+=direction) {
        light = gray[x]>=threshold ? light+1 : 0;
        if (light>=quiet) return x;
      }
      return direction<0 ? 0 : width-1;
    };
    const left = edge(-1), right = edge(1);
    if (right-left < 46) continue;
    const bits = new BitArray((right-left+1)*factor);
    let transitions = 0;
    for (let x=left;x<=right;x++) {
      for (let i=0;i<factor;i++) {
        const level = gray[x] + ((gray[x+1] ?? gray[x])-gray[x])*i/factor;
        if (level<threshold) bits.set((x-left)*factor+i);
      }
      if (x>left && (gray[x]<threshold)!==(gray[x-1]<threshold)) transitions++;
    }
    if (transitions<26) continue;
    for (let direction=0;direction<2;direction++) {
      if (direction) bits.reverse();
      try {
        return reader.decodeRow(0,bits,null).getText();
      } catch { /* Probar otra dirección o umbral. */ }
    }
  }
  return "";
}

export function makeFastBarcodeReader() {
  const reader = new Code128Reader();
  return (ctx, width, height) => {
    if (!ctx.getImageData || height<6 || width<60) return "";
    let first = "";
    // Confirmar en dos filas independientes del mismo fotograma.
    for (const pos of [0.5,0.56,0.44,0.59,0.53,0.47,0.7,0.3,0.82,0.18,0.9,0.1]) {
      const y = Math.min(height-3, Math.max(0,Math.floor(height*pos)-1));
      const code = decodeStripe(reader,ctx.getImageData(0,y,width,3).data,width);
      if (!code) continue;
      if (first && first !== code) return "";
      if (first) return code;
      first = code;
    }
    return "";
  };
}
