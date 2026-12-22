// ─────────────────────────────────────────────────────────────────────────────
// src/components/BarcodeUI.jsx
// Componentes de UI para códigos de barras: renderizado (BarcodeDisplay) y
// escaneo por cámara (BarcodeScanner).
// Extraído de InventorySystem.jsx al separar el monolito por módulos.
//
// Dependencias npm: jsbarcode, @zxing/browser
// ─────────────────────────────────────────────────────────────────────────────
import { lazy, Suspense, useEffect, useRef } from "react";
import { Loader2, Download } from "lucide-react";

import JsBarcode from "jsbarcode";
import { logWarn } from "../utils/logger";

function BarcodeDisplay({ value, height = 80, showDownload = false, productName = "" }) {
  const svgRef = useRef(null);

  useEffect(() => {
    if (!value || !svgRef.current) return;
    const timer = setTimeout(() => {
      try {
        JsBarcode(svgRef.current, String(value), {
          format:       "CODE128",
          width:        2,
          height:       height,
          displayValue: true,
          fontSize:     12,
          fontOptions:  "bold",
          margin:       10,
          background:   "#ffffff",
          lineColor:    "#111827",
          textMargin:   4,
          font:         "monospace",
        });
      } catch (err) {
        logWarn("Barcode error:", { value, err });
      }
    }, 50);
    return () => clearTimeout(timer);
  }, [value, height]);

  // Convierte el SVG a PNG y lo descarga
  function handleDownload() {
    if (!svgRef.current) return;
    const svg     = svgRef.current;
    const svgData = new XMLSerializer().serializeToString(svg);
    const canvas  = document.createElement("canvas");
    const ctx     = canvas.getContext("2d");
    const img     = new Image();
    // Leer dimensiones reales del SVG generado por JsBarcode
    const bbox    = svg.getBoundingClientRect();
    canvas.width  = svg.width?.baseVal?.value  || bbox.width  || 300;
    canvas.height = svg.height?.baseVal?.value || bbox.height || 120;
    img.onload = () => {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0);
      const link    = document.createElement("a");
      link.download = `barcode_${productName || value}.png`;
      link.href     = canvas.toDataURL("image/png");
      link.click();
    };
    img.src = "data:image/svg+xml;base64," + btoa(unescape(encodeURIComponent(svgData)));
  }

  if (!value) return null;

  return (
    <div className="flex flex-col items-center bg-white rounded-lg p-3 gap-2">
      <svg ref={svgRef} style={{ width: "100%", maxWidth: 280 }} />
      {showDownload && (
        <button
          onClick={handleDownload}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 text-xs font-semibold rounded-lg transition-colors"
        >
          <Download size={12} /> Descargar PNG
        </button>
      )}
    </div>
  );
}

const Camera = lazy(() => import("./BarcodeScanner"));
function BarcodeScanner(props) {
  return <Suspense fallback={<div role="status" className="fixed inset-0 z-[60] flex items-center justify-center gap-3 bg-slate-950/80 text-white"><Loader2 className="animate-spin"/>Cargando escáner… <button onClick={props.onClose} className="underline">Cancelar</button></div>}>
    <Camera {...props}/>
  </Suspense>;
}
export { BarcodeDisplay, BarcodeScanner };
