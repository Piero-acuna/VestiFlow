import { temporarySession } from "../lib/cashSession";
import {usePlan} from "./planContext";
import {Upgrade} from "./PlanDetails";
import { printTestTicket } from "../utils/printTestTicket";
// ─────────────────────────────────────────────────────────────────────────────
// src/components/DeviceSettingsView.jsx
// Vista (pestaña "Dispositivos" del Panel, sin modal) para configurar el hardware de punto de venta de ESTE
// terminal: lector de código de barras (1D/2D) e impresora térmica directa,
// cada uno por USB, Bluetooth o Wi-Fi. Se muestra en RolePanel → "Dispositivos".
//
// Notas sobre las conexiones (se muestran también como ayuda en la UI):
//  • USB/Bluetooth (lector): la gran mayoría de lectores de este tipo
//    funcionan como "teclado" (HID) — no necesitan pairing por software, se
//    conectan/emparejan a nivel de sistema operativo y luego cualquier campo
//    de texto de la app recibe el código como si se hubiera tecleado. Por eso
//    aquí se ofrece un cuadro de prueba en vivo en lugar de un botón "parear".
//  • USB (impresora): usa WebUSB (navigator.usb) para un emparejamiento real
//    desde el navegador — funciona en Chrome/Edge de escritorio con la
//    mayoría de impresoras térmicas ESC/POS.
//  • Bluetooth (impresora): usa Web Bluetooth (navigator.bluetooth). Solo
//    cubre impresoras Bluetooth Low Energy — los modelos que usan Bluetooth
//    clásico (SPP) no son accesibles desde el navegador y deben emparejarse
//    desde el sistema operativo.
//  • Wi-Fi (lector e impresora): los navegadores no permiten abrir sockets
//    TCP directos, así que aquí solo se guarda la IP/URL de referencia; el
//    envío real de datos requiere el propio flujo de la impresora/lector o un
//    agente local en la red.
// ─────────────────────────────────────────────────────────────────────────────
import { useState, useEffect } from "react";
import {
  ScanBarcode,
  Printer,
  Usb,
  Bluetooth,
  Wifi,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Save,
} from "lucide-react";
import {
  isTemporary,
  loadDeviceSettings,
  saveDeviceSettings,
  getBrowserCapabilities,
  forgetDevice,
  hasLegacy,
  DEFAULT_SETTINGS,
} from "../lib/deviceSettings";

const CONNECTIONS = [
  { id: "usb", label: "USB", icon: Usb },
  { id: "bluetooth", label: "Bluetooth", icon: Bluetooth },
  { id: "wifi", label: "Wi-Fi", icon: Wifi },
];

function SegmentedControl({ options, value, onChange, disabled }) {
  return (
    <div
      className="grid gap-1.5"
      style={{
        gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))`,
      }}
    >
      {options.map((opt) => {
        const Icon = opt.icon;
        const active = value === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            disabled={disabled}
            aria-pressed={active}
            onClick={() => onChange(opt.id)}
            className={`flex flex-col items-center justify-center gap-1 py-2.5 rounded-lg border text-xs font-semibold transition-colors ${
              active
                ? "bg-amber-500 border-amber-500 text-slate-900"
                : "bg-slate-800 border-slate-700 text-slate-300 hover:border-slate-600"
            } ${disabled ? "opacity-50 cursor-not-allowed" : ""}`}
          >
            {Icon && <Icon size={15} />}
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

function Toggle({ checked, onChange, label, device }) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={device}
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex items-center gap-2 group"
    >
      <span
        className={`relative w-9 h-5 rounded-full transition-colors ${checked ? "bg-amber-500" : "bg-slate-700"}`}
      >
        <span
          className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${checked ? "translate-x-4" : ""}`}
        />
      </span>
      <span className="text-sm font-semibold text-slate-200">{label}</span>
    </button>
  );
}

// ── Sección: Lector de Código de Barras ──────────────────────────────────────
function ScannerSection({ value, onChange, capabilities }) {
  const [testInput, setTestInput] = useState("");
  const [lastScan, setLastScan] = useState("");
  const [pairing, setPairing] = useState(false);
  const [pairError, setPairError] = useState("");

  // La mayoría de lectores HID escriben todo el código y luego un Enter, así
  // que basta con capturar el Enter para separar un código completo de texto
  // tecleado a mano — no hace falta medir velocidad de tecleo para esto.
  function handleTestKeyDown(e) {
    if (e.key === "Enter" && testInput.trim()) {
      e.preventDefault();
      e.stopPropagation();
      setLastScan(testInput.trim());
      setTestInput("");
    }
  }

  async function handlePairUsb() {
    setPairError("");
    if (!capabilities.usb) {
      setPairError(
        "Este navegador no soporta WebUSB. Usa Chrome o Edge en una computadora de escritorio.",
      );
      return;
    }
    setPairing(true);
    try {
      const device = await navigator.usb.requestDevice({ filters: [] });
      onChange({
        ...value,
        label:
          device.productName ||
          `Dispositivo USB ${device.vendorId}:${device.productId}`,
      });
    } catch (err) {
      // El usuario cerró el selector, o no hay dispositivos — no es un error real de la app.
      if (err?.name !== "NotFoundError")
        setPairError("No se pudo emparejar el dispositivo.");
    } finally {
      setPairing(false);
    }
  }

  async function handlePairBluetooth() {
    setPairError("");
    if (!capabilities.bluetooth) {
      setPairError(
        "Este navegador no soporta Web Bluetooth. Usa Chrome o Edge en Android o escritorio.",
      );
      return;
    }
    setPairing(true);
    try {
      const device = await navigator.bluetooth.requestDevice({
        acceptAllDevices: true,
      });
      onChange({ ...value, label: device.name || "Lector Bluetooth" });
    } catch (err) {
      if (err?.name !== "NotFoundError")
        setPairError("No se pudo emparejar el dispositivo.");
    } finally {
      setPairing(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3 items-center justify-between">
        <div className="flex items-center gap-2">
          <ScanBarcode size={16} className="text-amber-400" />
          <h4 className="font-bold text-white text-sm">
            Lector de Código de Barras
          </h4>
        </div>
        <Toggle
          device="Lector de códigos de barras"
          checked={value.enabled}
          onChange={(v) => onChange({ ...value, enabled: v })}
          label={value.enabled ? "Activado" : "Desactivado"}
        />
      </div>

      {value.enabled && (
        <div className="space-y-4 pl-1">
          <div>
            <p className="text-xs font-semibold text-slate-400 mb-1.5">
              Tipo de lector
            </p>
            <SegmentedControl
              options={[
                { id: "1d", label: "1D (láser)" },
                { id: "2d", label: "2D (imagen)" },
              ]}
              value={value.type}
              onChange={(t) => onChange({ ...value, type: t })}
            />
            <p className="text-[11px] text-slate-400 mt-1">
              Elige 1D para códigos lineales o 2D si tu modelo también lee QR.
            </p>
          </div>

          <div>
            <p className="text-xs font-semibold text-slate-400 mb-1.5">
              Conexión
            </p>
            <SegmentedControl
              options={CONNECTIONS}
              value={value.connection}
              onChange={(c) => {
                setPairError("");
                onChange({
                  ...value,
                  connection: c,
                  label: c === value.connection ? value.label : "",
                });
              }}
            />
          </div>

          {value.connection === "usb" && (
            <div className="space-y-2">
              <button
                type="button"
                onClick={handlePairUsb}
                disabled={pairing}
                className="w-full flex items-center justify-center gap-2 py-2.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg text-sm font-semibold text-slate-200 transition-colors disabled:opacity-60"
              >
                {pairing ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Usb size={14} />
                )}
                {value.label
                  ? "Cambiar lector emparejado"
                  : "Emparejar lector por USB"}
              </button>
              <p className="text-[11px] text-slate-400">
                Si tu lector es "plug and play" (funciona como teclado apenas lo
                conectas), no hace falta emparejarlo aquí: solo haz clic en el
                cuadro de prueba de abajo y escanea.
              </p>
            </div>
          )}

          {value.connection === "bluetooth" && (
            <div className="space-y-2">
              <button
                type="button"
                onClick={handlePairBluetooth}
                disabled={pairing}
                className="w-full flex items-center justify-center gap-2 py-2.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg text-sm font-semibold text-slate-200 transition-colors disabled:opacity-60"
              >
                {pairing ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Bluetooth size={14} />
                )}
                {value.label
                  ? "Cambiar lector emparejado"
                  : "Emparejar lector por Bluetooth"}
              </button>
              <p className="text-[11px] text-slate-400">
                Si tu lector ya está emparejado desde el Bluetooth del sistema
                operativo (modo teclado inalámbrico), no hace falta emparejarlo
                aquí: solo haz clic en el cuadro de prueba de abajo y escanea.
              </p>
            </div>
          )}

          {(value.connection === "usb" || value.connection === "bluetooth") && (
            <div className="space-y-2">
              <label className="block min-w-0 text-xs text-slate-300">
                Nombre del lector (opcional)
                <input
                  value={value.label}
                  onChange={(e) =>
                    onChange({ ...value, label: e.target.value })
                  }
                  placeholder="Nombre del lector (opcional, ej. Honeywell 1900)"
                  className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500"
                />
              </label>
              {pairError && (
                <p className="flex items-center gap-1.5 text-xs text-red-400">
                  <AlertTriangle size={13} />
                  {pairError}
                </p>
              )}
              <div className="bg-slate-800/60 border border-slate-700 rounded-lg p-3">
                <label className="block min-w-0 text-xs text-slate-300">
                  Probar lector
                  <input
                    value={testInput}
                    onChange={(e) => setTestInput(e.target.value)}
                    onKeyDown={handleTestKeyDown}
                    autoComplete="off"
                    placeholder="Haz clic aquí y escanea un código…"
                    className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 font-mono"
                  />
                </label>
                <p className="text-xs text-slate-300 mt-2">
                  En Movimientos, enfoca el buscador y escanea con terminador
                  Enter para agregar la prenda al carrito.
                </p>
                {lastScan && (
                  <p
                    role="status"
                    className="flex flex-wrap items-center gap-1.5 text-xs text-emerald-400 mt-2"
                  >
                    <CheckCircle2 size={13} /> Código leído:{" "}
                    <span className="font-mono break-all">{lastScan}</span>
                  </p>
                )}
              </div>
            </div>
          )}

          {value.connection === "wifi" && (
            <div className="space-y-2">
              <p className="text-[11px] text-slate-400">
                Indica el host o IPv4 y, si corresponde, el puerto. Evita
                contraseñas, rutas y parámetros. El navegador no puede recibir
                datos de red directamente, así que este dato queda guardado como
                referencia para tu equipo técnico.
              </p>
              <label className="block min-w-0 text-xs text-slate-300">
                Host o IP del lector
                <input
                  value={value.wifiUrl}
                  onChange={(e) =>
                    onChange({ ...value, wifiUrl: e.target.value })
                  }
                  placeholder="Host o IP del lector (ej. 192.168.1.50:8080)"
                  className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 font-mono"
                />
              </label>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Sección: Impresora Térmica Directa ───────────────────────────────────────
function PrinterSection({ value, onChange, capabilities }) {
  const [pairing, setPairing] = useState(false);
  const [pairError, setPairError] = useState("");
  const [testStatus, setTestStatus] = useState(null); // null | "ok" | "error"

  async function handlePairUsb() {
    setPairError("");
    setTestStatus(null);
    if (!capabilities.usb) {
      setPairError(
        "Este navegador no soporta WebUSB. Usa Chrome o Edge en una computadora de escritorio.",
      );
      return;
    }
    setPairing(true);
    try {
      const device = await navigator.usb.requestDevice({ filters: [] });
      onChange({
        ...value,
        label:
          device.productName ||
          `Dispositivo USB ${device.vendorId}:${device.productId}`,
      });
    } catch (err) {
      // El usuario cerró el selector, o no hay dispositivos — no es un error real de la app.
      if (err?.name !== "NotFoundError")
        setPairError("No se pudo emparejar el dispositivo.");
    } finally {
      setPairing(false);
    }
  }

  async function handlePairBluetooth() {
    setPairError("");
    setTestStatus(null);
    if (!capabilities.bluetooth) {
      setPairError(
        "Este navegador no soporta Web Bluetooth. Usa Chrome o Edge en Android o escritorio.",
      );
      return;
    }
    setPairing(true);
    try {
      const device = await navigator.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: ["000018f0-0000-1000-8000-00805f9b34fb"], // servicio común en impresoras térmicas BLE
      });
      onChange({ ...value, label: device.name || "Impresora Bluetooth" });
    } catch (err) {
      if (err?.name !== "NotFoundError")
        setPairError("No se pudo emparejar el dispositivo.");
    } finally {
      setPairing(false);
    }
  }

  function handleTestPrint() {
    try {
      setTestStatus("ok");
      printTestTicket(() => setTestStatus("error"));
    } catch {
      setTestStatus("error");
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3 items-center justify-between">
        <div className="flex items-center gap-2">
          <Printer size={16} className="text-amber-400" />
          <h4 className="font-bold text-white text-sm">
            Impresora Térmica Directa
          </h4>
        </div>
        <Toggle
          device="Impresora térmica"
          checked={value.enabled}
          onChange={(v) => onChange({ ...value, enabled: v })}
          label={value.enabled ? "Activado" : "Desactivado"}
        />
      </div>

      {value.enabled && (
        <div className="space-y-4 pl-1">
          <div>
            <p className="text-xs font-semibold text-slate-400 mb-1.5">
              Conexión
            </p>
            <SegmentedControl
              options={CONNECTIONS}
              value={value.connection}
              onChange={(c) => {
                setPairError("");
                setTestStatus(null);
                onChange({
                  ...value,
                  connection: c,
                  label: c === value.connection ? value.label : "",
                });
              }}
            />
          </div>

          {value.connection === "usb" && (
            <div className="space-y-2">
              <button
                type="button"
                onClick={handlePairUsb}
                disabled={pairing}
                className="w-full flex items-center justify-center gap-2 py-2.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg text-sm font-semibold text-slate-200 transition-colors disabled:opacity-60"
              >
                {pairing ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Usb size={14} />
                )}
                {value.label
                  ? "Cambiar impresora emparejada"
                  : "Emparejar impresora por USB"}
              </button>
              <p className="text-[11px] text-slate-400">
                La selección USB guarda el nombre del equipo. Para el ticket de
                prueba, elige la impresora instalada en el diálogo del sistema.
              </p>
            </div>
          )}

          {value.connection === "bluetooth" && (
            <div className="space-y-2">
              <button
                type="button"
                onClick={handlePairBluetooth}
                disabled={pairing}
                className="w-full flex items-center justify-center gap-2 py-2.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg text-sm font-semibold text-slate-200 transition-colors disabled:opacity-60"
              >
                {pairing ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Bluetooth size={14} />
                )}
                {value.label
                  ? "Cambiar impresora emparejada"
                  : "Emparejar impresora por Bluetooth"}
              </button>
              <p className="text-[11px] text-slate-400">
                Solo impresoras Bluetooth Low Energy. Modelos con Bluetooth
                clásico (SPP) se emparejan desde el sistema operativo.
              </p>
            </div>
          )}

          {value.connection === "wifi" && (
            <div className="grid grid-cols-3 gap-2">
              <label className="col-span-2 block min-w-0 text-xs text-slate-300">
                IP de la impresora
                <input
                  value={value.wifiIp}
                  onChange={(e) =>
                    onChange({ ...value, wifiIp: e.target.value })
                  }
                  placeholder="IP (ej. 192.168.1.87)"
                  className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 font-mono"
                />
              </label>
              <label className="block min-w-0 text-xs text-slate-300">
                Puerto
                <input
                  inputMode="numeric"
                  value={value.wifiPort}
                  onChange={(e) =>
                    onChange({ ...value, wifiPort: e.target.value })
                  }
                  placeholder="Puerto"
                  className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-amber-500 font-mono"
                />
              </label>
              <p className="col-span-3 text-[11px] text-slate-400">
                9100 es el puerto RAW estándar en impresoras de red. El
                navegador no puede enviar la impresión directamente por Wi-Fi;
                esta IP queda guardada para tu agente de impresión local o app
                de la impresora.
              </p>
            </div>
          )}

          {value.label && value.connection !== "wifi" && (
            <p className="text-xs text-slate-400">
              Dispositivo elegido:{" "}
              <span className="text-slate-200 font-semibold">
                {value.label}
              </span>
            </p>
          )}

          {pairError && (
            <p className="flex items-center gap-1.5 text-xs text-red-400">
              <AlertTriangle size={13} />
              {pairError}
            </p>
          )}

          {value.enabled && (
            <button
              type="button"
              onClick={handleTestPrint}
              className="w-full py-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg text-xs font-semibold text-slate-300 transition-colors"
            >
              Imprimir ticket de prueba
            </button>
          )}
          {testStatus === "ok" && (
            <p className="flex items-center gap-1.5 text-xs text-emerald-400">
              <CheckCircle2 size={13} /> Selecciona la impresora en el diálogo
              del sistema y comprueba el ticket en papel.
            </p>
          )}
          {testStatus === "error" && (
            <p className="flex items-center gap-1.5 text-xs text-red-400">
              <AlertTriangle size={13} /> No se pudo abrir la impresión. Revisa
              la impresora del sistema.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// ── Vista principal (pestaña del Panel) ──────────────────────────────────────
export default function DeviceSettingsView({ companyId, userId }) {
  const plan=usePlan();
  const [shared, setShared] = useState(() => temporarySession || (plan.advanced && isTemporary(companyId, userId)));
  const [legacy, setLegacy] = useState(hasLegacy);
  const [revision, setRevision] = useState({ scanner: 0, printer: 0 });
  const [notice, setNotice] = useState("");
  const [settings, setSettings] = useState(() =>
    plan.advanced ? loadDeviceSettings(companyId, userId) : {...loadDeviceSettings(companyId,userId),printer:{...DEFAULT_SETTINGS.printer}},
  );
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState("");
  const capabilities = getBrowserCapabilities();

  useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => setSaved(false), 2000);
    return () => clearTimeout(t);
  }, [saved]);

  function forget(device, old = false) {
    const label = device === "scanner" ? "el lector" : "la impresora";
    if (
      !window.confirm(
        "¿Olvidar solo " +
          label +
          (old
            ? " de las preferencias antiguas compartidas"
            : " de tu cuenta") +
          " en este navegador?",
      )
    )
      return;
    setSaved(false);
    setSaveError("");
    setNotice("");
    if (!forgetDevice(companyId, userId, device, old))
      return setSaveError("No se pudo quitar la configuración seleccionada.");
    if (old) setLegacy(hasLegacy());
    else {
      setSettings((previous) => ({
        ...previous,
        [device]: { ...DEFAULT_SETTINGS[device] },
      }));
      setRevision((previous) => ({
        ...previous,
        [device]: previous[device] + 1,
      }));
    }
    setNotice(
      "Se quitó " + label + (old ? " de las preferencias antiguas." : "."),
    );
  }

  function handleSave() {
    setNotice("");
    setSaved(false);
    setSaveError("");
    const { printer } = settings;
    if (printer.enabled && printer.connection === "wifi") {
      const parts = String(printer.wifiIp).trim().split(".");
      if (
        parts.length !== 4 ||
        parts.some((p) => !/^[0-9]{1,3}$/.test(p) || Number(p) > 255)
      )
        return setSaveError("Revisa la dirección IPv4 de la impresora.");
      if (
        !/^[0-9]{1,5}$/.test(printer.wifiPort) ||
        +printer.wifiPort < 1 ||
        +printer.wifiPort > 65535
      )
        return setSaveError("El puerto debe estar entre 1 y 65535.");
    }
    if (!saveDeviceSettings(settings, companyId, userId, shared))
      return setSaveError(
        "Revisa el almacenamiento y los nombres de dispositivos. Usa solo un host o IPv4 con puerto opcional para el lector, sin credenciales, rutas ni parámetros.",
      );
    setSettings(loadDeviceSettings(companyId, userId));
    setSaved(true);
  }

  return (
    <div className="space-y-6" data-testid="device-settings">
      <h2 className="font-bold text-white text-sm">
        Dispositivos de Punto de Venta
      </h2>
      <p className="text-xs text-slate-300">
        Guardar las preferencias no comprueba la conexión. Prueba el lector y
        verifica en papel el ticket de prueba.
      </p>
      {legacy && (
        <div className="rounded-lg bg-amber-950 p-3 text-xs text-amber-100">
          Las preferencias antiguas de este navegador quedaron sin asignar.
          Configura tus dispositivos de nuevo.
          <button
            type="button"
            className="block underline mt-2"
            onClick={() => forget("scanner", true)}
          >
            Olvidar lector antiguo
          </button>
          <button
            type="button"
            className="block underline mt-2"
            onClick={() => forget("printer", true)}
          >
            Olvidar impresora antigua
          </button>
        </div>
      )}
      <ScannerSection
        key={"s" + revision.scanner}
        value={settings.scanner}
        onChange={(scanner) => {
          setNotice("");
          setSaved(false);
          setSaveError("");
          setSettings((s) => ({ ...s, scanner }));
        }}
        capabilities={capabilities}
      />
      <button
        type="button"
        className="min-h-10 text-sm text-red-300 hover:underline"
        onClick={() => forget("scanner")}
      >
        Olvidar lector
      </button>
      <div className="border-t border-slate-800" />
      {plan.advanced ? <><PrinterSection
        key={"p" + revision.printer}
        value={settings.printer}
        onChange={(printer) => {
          setNotice("");
          setSaved(false);
          setSaveError("");
          setSettings((s) => ({ ...s, printer }));
        }}
        capabilities={capabilities}
      />
      <button
        type="button"
        className="min-h-10 text-sm text-red-300 hover:underline"
        onClick={() => forget("printer")}
      >
        Olvidar impresora
      </button></> : <Upgrade>La impresora directa y el modo Equipo compartido requieren Pro o Max.</Upgrade>}
      <div className="pt-4 border-t border-slate-700">
        {plan.advanced && !temporarySession && <label className="mb-4 flex items-center gap-2 text-xs text-slate-300">
          <input
            className="accent-amber-500 size-4"
            type="checkbox"
            checked={shared}
            onChange={(e) => {
              setShared(e.target.checked);
              setSaved(false);
              setNotice("");
            }}
          />
          Guardar lector e impresora solo hasta recargar o salir
        </label>}
        {temporarySession ? <p className="text-xs text-amber-200 mb-3">Sesión temporal de caja. El lector y la impresora se configuran solo para esta sesión.</p> : shared && (
          <p className="mb-3 text-xs text-amber-200">
            Al guardar se quitan las preferencias permanentes de tu cuenta en
            este navegador. Las temporales se borran al recargar o cerrar
            sesión. Este ajuste no cambia la duración de tu acceso.
          </p>
        )}
        {saveError && (
          <p role="alert" className="text-sm text-amber-300">
            {saveError}
          </p>
        )}
        <button
          onClick={handleSave}
          className="w-full flex items-center justify-center gap-2 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-900 font-bold rounded-lg text-sm transition-colors"
        >
          {saved ? <CheckCircle2 size={15} /> : <Save size={15} />}
          {saved ? "Guardado" : "Guardar configuración"}
        </button>
        {notice && (
          <p className="mt-2 text-sm text-emerald-300" role="status">
            {notice}
          </p>
        )}
        <p className="text-xs text-slate-300 text-center mt-2">
          {shared
            ? "Preferencias temporales de dispositivos."
            : "Estas preferencias son solo para tu usuario y empresa en este navegador."}
        </p>
      </div>
    </div>
  );
}
