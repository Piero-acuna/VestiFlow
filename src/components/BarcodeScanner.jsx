import {makeFastBarcodeReader} from "../utils/fastBarcode.js";
import useModalFocus from "../hooks/useModalFocus";
import { useState, useEffect, useRef, useLayoutEffect } from "react";
import { Flashlight, X, Loader2, ScanBarcode, CameraOff } from "lucide-react";
import { BrowserMultiFormatReader } from "@zxing/browser";

function cameraError(error) {
  switch (error.name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Permite la cámara para este sitio. En iPhone, abre VestiFlow en Safari y revisa los permisos del sitio.";
    case "NotFoundError":
    case "OverconstrainedError":
      return "No se encontró una cámara disponible. Prueba con otra cámara.";
    case "NotReadableError":
    case "AbortError":
      return "No se pudo iniciar la cámara. Cierra otras apps que la estén usando y vuelve a intentar.";
    default:
      return "No se pudo abrir la cámara. Vuelve a intentarlo o escribe el código.";
  }
}

// Refuerza bordes entre barras en una franja pequeña. Conserva las
// lecturas normales en los demás fotogramas para evitar amplificar ruido.
function sharpenBand(ctx, width, height) {
  if (width < 5 || !ctx.getImageData) return;
  const image = ctx.getImageData(0, 0, width, height);
  const pixels = image.data;
  const row = new Uint8Array(width);
  for (let y = 0; y < height; y++) {
    const start = y * width * 4;
    for (let x = 0; x < width; x++) {
      const i = start + x * 4;
      row[x] = (pixels[i] + 2 * pixels[i+1] + pixels[i+2]) >> 2;
    }
    for (let x = 2; x < width - 2; x++) {
      const i = start + x * 4;
      const edge = row[x] - (row[x-2] + row[x+2]) / 2;
      pixels[i] = pixels[i+1] = pixels[i+2] = row[x] + edge * 1.25;
    }
  }
  ctx.putImageData(image, 0, 0);
}

export default function BarcodeScanner({ onDetected, onClose }) {
  const videoRef = useRef(null);
  const session = useRef(null);
  const detected = useRef(onDetected);
  useLayoutEffect(() => { detected.current = onDetected; });
  const [camStatus, setCamStatus] = useState("starting");
  const [error, setError] = useState("");
  const [manual, setManual] = useState("");
  const [devices, setDevices] = useState([]);
  const [current, setCurrent] = useState("");
  const [zoom, setZoom] = useState(1);
  const [light,setLight]=useState(null);
  const [lightWarning,setLightWarning]=useState("");
  const [focus, setFocus] = useState("");
  const [request, setRequest] = useState({ id: "" });

  useEffect(() => {
    const video = videoRef.current;
    const media = navigator.mediaDevices;
    const reader = new BrowserMultiFormatReader();
    const fastRead = makeFastBarcodeReader();
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    let stream, timer, waitingSince, active = false, stopped = false;
    let scale = 1, attempts = 0, restoreTimer, track, modes = [], caps = {};
    let requestedZoom = 1, initialZoom = 1, focusing = false;
    let pending = Promise.resolve();
    setFocus("");
    setZoom(1);
    setLight(null);
    setLightWarning("");
    video.style.transform = "scale(1)";
    setCamStatus("starting");

    // Serializar cambios de lente para que un ajuste tardío no deshaga otro.
    function adjust(mode) {
      pending = pending.then(async () => {
        if (stopped) return;
        const ratio = requestedZoom;
        const options = {};
        if (mode) options.focusMode = mode;
        const range = caps.zoom;
        if (range?.max > initialZoom) {
          const step = range.step || 0.01;
          const increment = Math.floor((Math.min(range.max, initialZoom * ratio) - initialZoom + 1e-7) / step);
          options.zoom = initialZoom + increment * step;
        }
        if (Object.keys(options).length) {
          try {
            await track.applyConstraints({ advanced: [options] });
          } catch {
            if (stopped) return;
            if (mode && options.zoom != null) {
              try { await track.applyConstraints({ advanced: [{ focusMode: mode }] }); } catch { /* Control opcional. */ }
            }
          }
        }
        if (stopped) return;
        let settings = {};
        try { settings = track.getSettings?.() || {}; } catch { /* Solo ampliación digital. */ }
        const actual = settings.zoom > 0 ? settings.zoom / initialZoom : 1;
        scale = Math.max(1, ratio / actual);
        video.style.transform = 'scale(' + scale + ')';
        if (mode && !focusing) setFocus(settings.focusMode === "continuous" ? "Enfoque continuo" : "");
      });
      return pending;
    }
    const automatic = () => modes.includes("continuous") ? "continuous" : modes.includes("single-shot") ? "single-shot" : "";
    function changeZoom(value) {
      if (stopped) return;
      requestedZoom = value;
      setZoom(value);
      adjust(automatic());
    }
    async function refocus() {
      if (stopped || focusing) return;
      focusing = true;
      setFocus("Enfocando…");
      await adjust("single-shot");
      if (stopped) return;
      restoreTimer = setTimeout(() => {
        focusing = false;
        setFocus("");
        if (modes.includes("continuous")) adjust("continuous");
      }, 1200);
    }

    function stop() {
      if (stopped) return;
      stopped = true;
      clearTimeout(restoreTimer);
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", interrupt);
      stream?.getTracks().forEach(track => track.stop());
      video.srcObject = null;
      canvas.width=canvas.height=0;
    }
    function fail(message) {
      if (stopped) return;
      stop();
      setError(message);
      setCamStatus("error");
    }
    function interrupt() {
      fail("Cámara pausada. Vuelve a activarla para continuar.");
    }
    function visibility() {
      if (document.hidden) interrupt();
    }
    function scan() {
      if (stopped) return;
      const started = performance.now();
      const { videoWidth: w, videoHeight: h } = video;
      if (!w || !h || video.readyState < 2 || video.paused || stream.getVideoTracks()[0]?.muted) {
        waitingSince ??= Date.now();
        if (Date.now() - waitingSince > 8000) return fail("La cámara no muestra imagen. Intenta de nuevo o cambia de cámara.");
      } else {
        waitingSince = undefined;
        if (!active) {
          active = true;
          setCamStatus("active");
        }
        // Recorte central del visor adaptable con object-cover, también en vertical.
        // El visor y el lector comparten el mismo zoom. Alternar con
        // una franja de alta nitidez para etiquetas pequeñas o con poco contraste.
        const enhance = ++attempts % 3 === 0;
        const aspect = video.clientWidth && video.clientHeight ? video.clientWidth/video.clientHeight : 4/3;
        const crop = Math.max(1, Math.round(Math.min(w, h * aspect) / scale));
        const band = Math.max(1, Math.round(crop * (enhance ? 0.24 : 1) / aspect));
        // Limitar la memoria por cuadro en visores altos. Mantener la franja
        // nítida para las etiquetas pequeñas.
        const maxWidth = Math.max(1,Math.floor(Math.sqrt(1600000 * crop / band)));
        const width = Math.min(maxWidth,1440, Math.max(640, enhance ? crop * 2 : crop));
        const height = Math.max(1, Math.round(width * band / crop));
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
        }
        try {
          ctx.drawImage(video, Math.floor((w-crop)/2), Math.floor((h-band)/2), crop, band, 0, 0, width, height);

        } catch {
          return fail("No se pudo leer la imagen. Reinicia la cámara.");
        }
        let code;
        try { code = fastRead(ctx,width,height); } catch { /* Usar el lector general. */ }
        if (!code) try {
          if (enhance) sharpenBand(ctx,width,height);
          code = reader.decodeFromCanvas(canvas).getText();
        } catch {
          // Es normal que el fotograma aún no contenga un código legible.
        }
        if (code) {
          stop();
          detected.current(code);
          return;
        }
      }
      // No acumular lecturas. En equipos lentos se deja tiempo para la interfaz.
      const elapsed = performance.now()-started;
      timer = setTimeout(scan, active ? Math.max(45,100-elapsed) : 90);
    }
    async function play() {
      if (stopped) return;
      setCamStatus("starting");
      clearTimeout(timer);
      timer = setTimeout(() => fail("La cámara no responde. Intenta de nuevo."), 8000);
      try {
        await video.play();
      } catch (err) {
        clearTimeout(timer);
        if (stopped) return;
        if (err.name === "NotAllowedError") return setCamStatus("tap");
        return fail(cameraError(err));
      }
      clearTimeout(timer);
      scan();
    }
    session.current = { stop, play, changeZoom };
    async function start() {
      if (window.isSecureContext === false) return fail("Abre VestiFlow mediante HTTPS para usar la cámara.");
      if (!media?.getUserMedia) return fail("Este navegador no permite usar la cámara. En iPhone, abre el enlace en Safari.");
      if (document.hidden) return interrupt();
      document.addEventListener("visibilitychange", visibility);
      window.addEventListener("pagehide", interrupt);
      const camera = request.id ? { deviceId: { exact: request.id } } : { facingMode: { ideal: "environment" } };
      try {
        try {
          stream = await media.getUserMedia({ audio: false, video: { ...camera, width: { ideal: 1920 }, height: { ideal: 1080 } } });
        } catch (err) {
          if (stopped || !["OverconstrainedError", "NotFoundError"].includes(err.name)) throw err;
          stream = await media.getUserMedia({ video: true, audio: false });
        }
        // Un permiso puede llegar después de cerrar o cambiar de cámara.
        if (stopped) return stream.getTracks().forEach(track => track.stop());
        track = stream.getVideoTracks()[0];
        if (!track) return interrupt();
        track.addEventListener("ended", interrupt, { once: true });
        setCurrent(track.getSettings?.().deviceId || request.id);
        media.enumerateDevices?.().then(list => {
          if (!stopped) setDevices(list.filter(d => d.kind === "videoinput" && d.deviceId));
        }).catch(() => {});
        try {
          caps = track.getCapabilities?.() || {};
          modes = caps.focusMode || [];
          initialZoom = track.getSettings?.().zoom || 1;
        } catch { /* Safari puede omitir estos controles. */ }
        if (caps.torch && track.applyConstraints) {
          setLight(false);
          session.current.light = value => {
            pending=pending.then(async()=>{
              if (stopped) return;
              try {
                await track.applyConstraints({advanced:[{torch:value}]});
                if (stopped) return;
                const actual=track.getSettings?.().torch ?? value;
                setLight(actual);
                setLightWarning(actual===value ? "" : "La cámara no pudo cambiar la luz.");
              } catch {
                if (!stopped) setLightWarning("La cámara no pudo cambiar la luz. Prueba con otra iluminación.");
              }
            });
          };
        }
        if (modes.includes("single-shot")) session.current.refocus = refocus;
        adjust(automatic());
        video.muted = video.defaultMuted = video.playsInline = true;
        video.setAttribute("webkit-playsinline", "");
        video.srcObject = stream;
      } catch (err) {
        return fail(cameraError(err));
      }
      await play();
    }
    // Evita una segunda solicitud durante el montaje de desarrollo en React.
    queueMicrotask(() => { if (!stopped) start(); });
    return stop;
  }, [request]);

  const close = () => { session.current?.stop(); onClose(); };
  const scannerRef = useModalFocus(true, close);
  const submitManual = () => {
    const code = manual.trim();
    if (!code) return;
    session.current?.stop();
    onDetected(code);
  };

  return (
    <div ref={scannerRef} role="dialog" aria-modal="true" aria-label="Escáner de código de barras" className="fixed inset-0 z-[60] flex items-center justify-center p-0 sm:p-4">
      <div className="absolute inset-0 bg-black/80 backdrop-blur-sm" onClick={close} />
      <div className="relative z-10 w-full max-w-2xl bg-slate-900 border border-slate-700 sm:rounded-2xl shadow-2xl max-h-[100dvh] sm:max-h-[94dvh] overflow-y-auto">

        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-slate-700">
          <div className="flex items-center gap-2">
            <ScanBarcode size={18} className="text-amber-400" />
            <h3 className="font-bold text-white text-sm">Escanear Código de Barras</h3>
          </div>
          <button type="button" onClick={close} aria-label="Cerrar escáner" className="p-3 hover:bg-slate-800 rounded-lg text-slate-400 transition-colors">
            <X size={16} />
          </button>
        </div>

        {/* Viewport */}
        <div className="relative bg-black overflow-hidden aspect-square sm:aspect-[4/3] max-h-[62dvh]">
          <video
            ref={videoRef}
            autoPlay
            muted
            playsInline
            className="absolute inset-0 w-full h-full object-cover"
          />

          {/* Spinner cargando */}
          {camStatus === "starting" && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/70 z-10">
              <Loader2 size={30} className="animate-spin text-amber-400" />
              <p className="text-xs text-slate-400">Iniciando cámara…</p>
            </div>
          )}

          {(camStatus === "tap" || camStatus === "error") && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/80 z-10 px-3">
              {camStatus === "error" && <><CameraOff size={22} className="text-slate-400" />
                <p role="alert" className="text-sm text-slate-200 text-center">{error}</p></>}
              <button type="button" className="rounded-lg bg-amber-400 px-4 py-3 text-sm font-bold text-slate-950"
                onClick={() => camStatus === "tap" ? session.current.play() : setRequest({ id: "" })}>
                {camStatus === "tap" ? "Activar cámara" : "Reintentar"}
              </button>
            </div>
          )}

          {/* Marco de escaneo */}
          {camStatus === "active" && (
            <>
              {/* Overlay oscuro con recorte */}
              <div className="absolute inset-0 z-10 pointer-events-none"
                style={{
                  background: `linear-gradient(rgba(0,0,0,0.45) 0%, transparent 22%, transparent 78%, rgba(0,0,0,0.45) 100%),
                               linear-gradient(90deg, rgba(0,0,0,0.45) 0%, transparent 8%, transparent 92%, rgba(0,0,0,0.45) 100%)`
                }}
              />
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-20">
                <div className="relative w-[94%] h-[78%]">
                  {/* Esquinas del marco */}
                  {[
                    ["top-0 left-0",     "border-t-4 border-l-4"],
                    ["top-0 right-0",    "border-t-4 border-r-4"],
                    ["bottom-0 left-0",  "border-b-4 border-l-4"],
                    ["bottom-0 right-0", "border-b-4 border-r-4"],
                  ].map(([pos, cls], i) => (
                    <div key={i} className={`absolute ${pos} w-11 h-11 border-amber-400 ${cls}`}
                      style={{ borderWidth: 4 }} />
                  ))}
                </div>
              </div>

              {/* Badge activo */}
              <div className="absolute bottom-3 left-0 right-0 flex justify-center z-20">
                <span className="flex items-center gap-1.5 text-xs text-white bg-black/60 px-3 py-1.5 rounded-full backdrop-blur-sm">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  Centra las barras dentro del marco
                </span>
              </div>
            </>
          )}
        </div>

        {camStatus === "active" && (
          <div className="px-4 pt-3 space-y-2">
            <div className="flex items-center gap-2">
              {light!==null && <button type="button" aria-label="Linterna" aria-pressed={light}
                className={`h-12 w-11 rounded-xl flex items-center justify-center ${light?"bg-amber-400 text-slate-950":"bg-slate-800 text-slate-100"}`}
                onClick={()=>session.current?.light?.(!light)}><Flashlight size={18}/></button>}
              <div role="group" aria-label="Ampliación" className="flex flex-1 gap-1 rounded-xl bg-slate-800 p-1">
                {[1, 1.5, 2, 3].map(value => (
                  <button type="button" key={value} aria-pressed={zoom === value}
                    onClick={() => session.current.changeZoom(value)}
                    className={`min-h-11 flex-1 rounded-lg text-sm font-semibold ${zoom === value ? "bg-amber-400 text-slate-950" : "text-slate-200 hover:bg-slate-700"}`}>
                    {value}×
                  </button>
                ))}
              </div>
              {session.current?.refocus && <button type="button" onClick={() => session.current.refocus()}
                disabled={focus === "Enfocando…"} className="min-h-11 rounded-lg border border-amber-400/50 px-2 text-sm text-amber-300">Enfocar</button>}
            </div>
            {lightWarning && <p role="status" className="text-xs text-amber-300">{lightWarning}</p>}
            <p className="text-xs text-slate-300" role="status">
              {focus && <span className="text-emerald-300">{focus} · </span>}
              {zoom === 1 ? "Si se ve borroso, aleja un poco el teléfono y prueba 2×." : "Deja ambos extremos del código dentro del marco."}
            </p>
          </div>
        )}
        {devices.length > 1 && (
          <label className="flex items-center gap-3 px-4 pt-3 text-sm text-white">Cámara
            <select value={current} onChange={e => setRequest({ id: e.target.value })}
              className="min-w-0 flex-1 rounded-lg bg-slate-800 p-2 text-base">
              {!devices.some(d => d.deviceId === current) && <option value="">Automática</option>}
              {devices.map((d,i) => <option key={d.deviceId} value={d.deviceId}>{d.label || 'Cámara ' + (i+1)}</option>)}
            </select>
          </label>
        )}
        {/* Input manual */}
        <div className="p-4 space-y-2">
          <p className="text-xs text-slate-400 text-center">
            {camStatus === "error" ? "Ingresa el código manualmente:" : "O escribe el código:"}
          </p>
          <div className="flex gap-2">
            <input
              aria-label="Código de barras manual" value={manual}
              onChange={e => setManual(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); submitManual(); } }}
              placeholder="Ej: 7501234567890"
              className="min-w-0 flex-1 px-3 py-2.5 bg-slate-800 border border-slate-700 rounded-lg text-base text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors font-mono tracking-wider"
            />
            <button
              type="button" onClick={submitManual}
              disabled={!manual.trim()}
              className="px-4 py-2 bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 disabled:text-slate-500 text-slate-900 font-bold rounded-lg text-sm transition-colors"
            >
              OK
            </button>
          </div>
        </div>
      </div>


    </div>
  );
}

