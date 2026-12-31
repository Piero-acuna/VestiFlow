// ─────────────────────────────────────────────────────────────────────────────
// src/components/shared/PhotoViewer.jsx
//
// Fotos de prendas:
//   · <PhotoThumb>  → miniatura vertical (3:4) con la portada; al tocarla abre el visor.
//                     Sin foto (o si la imagen falla) muestra el ícono de paquete.
//   · <PhotoViewer> → visor a pantalla completa: foto grande SIN recortar, flechas,
//                     teclado (← → Esc) y tira de miniaturas cuando hay varias fotos.
// ─────────────────────────────────────────────────────────────────────────────
import { useState, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import { Package, X, ChevronLeft, ChevronRight, ZoomIn } from "lucide-react";

export function PhotoViewer({ photos, index = 0, title = "", onClose }) {
  const list = (photos || []).filter(Boolean);
  const [i, setI] = useState(Math.min(Math.max(index, 0), Math.max(list.length - 1, 0)));
  const many = list.length > 1;
  const prev = useCallback(() => setI(n => (n - 1 + list.length) % list.length), [list.length]);
  const next = useCallback(() => setI(n => (n + 1) % list.length), [list.length]);

  useEffect(() => {
    function onKey(e) {
      if (e.key === "Escape") onClose();
      else if (many && e.key === "ArrowLeft") prev();
      else if (many && e.key === "ArrowRight") next();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, many, prev, next]);

  if (list.length === 0) return null;

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={title ? `Fotos de ${title}` : "Fotos"}
      className="fixed inset-0 z-[90] flex flex-col bg-black/90 backdrop-blur-sm"
      onClick={(e) => { e.stopPropagation(); onClose(); }}>
      <div className="flex items-center justify-between gap-3 px-4 py-3 text-white" onClick={e => e.stopPropagation()}>
        <p className="text-sm font-semibold truncate">
          {title}{many && <span className="ml-2 text-xs font-normal text-slate-400">{i + 1} / {list.length}</span>}
        </p>
        <button type="button" onClick={onClose} aria-label="Cerrar"
          className="p-2 rounded-lg bg-white/10 hover:bg-white/20 transition-colors"><X size={18} /></button>
      </div>

      <div className="relative flex-1 min-h-0 flex items-center justify-center px-2 sm:px-14">
        <img key={list[i]} src={list[i]} alt={title ? `${title} — foto ${i + 1}` : `Foto ${i + 1}`}
          onClick={e => e.stopPropagation()}
          className="max-w-full max-h-full object-contain rounded-lg shadow-2xl select-none" />
        {many && (
          <>
            <button type="button" onClick={(e) => { e.stopPropagation(); prev(); }} aria-label="Foto anterior"
              className="absolute left-2 sm:left-4 top-1/2 -translate-y-1/2 p-2.5 rounded-full bg-white/10 hover:bg-white/25 text-white transition-colors"><ChevronLeft size={22} /></button>
            <button type="button" onClick={(e) => { e.stopPropagation(); next(); }} aria-label="Foto siguiente"
              className="absolute right-2 sm:right-4 top-1/2 -translate-y-1/2 p-2.5 rounded-full bg-white/10 hover:bg-white/25 text-white transition-colors"><ChevronRight size={22} /></button>
          </>
        )}
      </div>

      {many && (
        <div className="flex justify-center gap-2 px-4 py-3 overflow-x-auto" onClick={e => e.stopPropagation()}>
          {list.map((url, n) => (
            <button key={url} type="button" onClick={() => setI(n)} aria-label={`Ver foto ${n + 1}`}
              className={`w-12 h-16 rounded-md overflow-hidden flex-shrink-0 border-2 transition-colors ${n === i ? "border-amber-400" : "border-transparent opacity-60 hover:opacity-100"}`}>
              <img decoding="async" loading="lazy" fetchPriority="low" src={url} alt="" className="w-full h-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>,
    document.body
  );
}

/**
 * Miniatura de la prenda. `className` define el tamaño (ej. "w-12 h-16" o
 * "w-full aspect-[4/5]"). Tocarla NO dispara el click de la fila/tarjeta que la contiene.
 */
export function PhotoThumb({ photos, title = "", className = "w-12 h-16", iconSize = 16 }) {
  const list = (photos || []).filter(Boolean);
  const [brokenUrl, setBrokenUrl] = useState(null);
  const [open, setOpen] = useState(false);
  const cover = list[0];

  if (!cover || brokenUrl === cover) {
    return (
      <div className={`${className} rounded-lg bg-slate-700 flex items-center justify-center flex-shrink-0`}>
        <Package size={iconSize} className="text-slate-400" />
      </div>
    );
  }
  return (
    <>
      <button type="button" aria-label={`Ver fotos de ${title || "la prenda"}`}
        onClick={(e) => { e.stopPropagation(); setOpen(true); }}
        className={`${className} group/ph relative rounded-lg overflow-hidden bg-slate-700 flex-shrink-0 border border-slate-600/60 hover:border-amber-500/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 transition-colors`}>
        <img src={cover} alt="" loading="lazy" decoding="async" onError={() => setBrokenUrl(cover)}
          className="w-full h-full object-cover object-top" />
        <span className="absolute inset-0 flex items-center justify-center bg-black/0 group-hover/ph:bg-black/40 transition-colors">
          <ZoomIn size={16} className="text-white opacity-0 group-hover/ph:opacity-100 transition-opacity" />
        </span>
        {list.length > 1 && (
          <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-black/70 text-[9px] font-bold text-white leading-4">{list.length}</span>
        )}
      </button>
      {open && <PhotoViewer photos={list} title={title} onClose={() => setOpen(false)} />}
    </>
  );
}
