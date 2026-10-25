// ─────────────────────────────────────────────────────────────────────────────
// src/utils/imageUpload.js
// Reduce una foto (típicamente 3–8 MB del celular) a un JPEG de hasta
// `maxDim` px de lado largo (~100–250 KB) antes de subirla a Storage.
// Respeta la orientación EXIF (fotos tomadas en vertical).
// ─────────────────────────────────────────────────────────────────────────────

export async function compressImage(file, maxDim = 1000, quality = 0.82) {
  if (!file || !file.type?.startsWith("image/")) throw new Error("El archivo no es una imagen.");
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d");
    // Fondo blanco: los PNG con transparencia no deben quedar negros en JPEG.
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bitmap, 0, 0, w, h);
    const blob = await new Promise(res => canvas.toBlob(res, "image/jpeg", quality));
    if (!blob) throw new Error("No se pudo procesar la imagen.");
    return blob;
  } finally {
    bitmap.close?.();
  }
}
