import { temporarySession } from "./cashSession";
// Preferencias locales por empresa y operador. En modo temporal solo viven en memoria.
const memory = new Map();
const volatileStore = {
  getItem: (k) => memory.get(k) ?? null,
  setItem: (k, v) => memory.set(k, v),
  removeItem: (k) => memory.delete(k),
};
export const clearTemporaryDevices = () => memory.clear();
export function isTemporary(company, user) {
  try {
    return memory.has(key(company, user));
  } catch {
    return false;
  }
}
const store = (k) => (temporarySession || memory.has(k) ? volatileStore : window.localStorage);
const legacy = "invenxio_device_settings_v1";
export function hasLegacy() {
  if (temporarySession) return false;
  try {
    return window.localStorage.getItem(legacy) !== null;
  } catch {
    return false;
  }
}
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
function key(company, user) {
  if (!uuid.test(company) || !uuid.test(user))
    throw new Error("Falta el perfil");
  return "vestiflow_device_v2:" + company + ":" + user;
}
const DEFAULT_SETTINGS = {
  scanner: {
    enabled: false,
    type: "2d", // "1d" | "2d"
    connection: "usb", // "usb" | "bluetooth" | "wifi"
    label: "", // nombre descriptivo (ej. "Honeywell 1900" o el nombre del dispositivo Bluetooth emparejado)
    wifiUrl: "", // solo si connection === "wifi": URL/endpoint al que el lector envía el código escaneado
  },
  printer: {
    enabled: false,
    connection: "usb", // "usb" | "bluetooth" | "wifi"
    label: "", // nombre descriptivo / dispositivo USB o Bluetooth emparejado
    wifiIp: "", // solo si connection === "wifi"
    wifiPort: "9100", // puerto estándar RAW/ESC-POS en impresoras de red
  },
};

const port = (p) => /^\d{1,5}$/.test(p) && +p >= 1 && +p <= 65535;
const ip = (v) =>
  v.split(".").length === 4 &&
  v.split(".").every((n) => /^(0|[1-9]\d{0,2})$/.test(n) && +n <= 255);
function scannerAddress(text) {
  const match = /^(?:https?:\/\/)?([a-z0-9.-]+)(?::(\d{1,5}))?\/?$/i.exec(text);
  if (!match || (match[2] && !port(match[2]))) return false;
  const host = match[1];
  return /^[\d.]+$/.test(host)
    ? ip(host)
    : host.length <= 253 &&
        host
          .split(".")
          .every((x) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(x));
}
function clean(input) {
  const result = {
    scanner: { ...DEFAULT_SETTINGS.scanner },
    printer: { ...DEFAULT_SETTINGS.printer },
  };
  for (const name of ["scanner", "printer"]) {
    const value = input?.[name],
      out = result[name];
    if (value?.enabled !== true) continue;
    if (!["usb", "bluetooth", "wifi"].includes(value.connection))
      throw new Error("Conexión inválida");
    out.enabled = true;
    out.connection = value.connection;
    if (name === "scanner" && value.type === "1d") out.type = "1d";
    if (out.connection !== "wifi") {
      out.label = String(value.label ?? "")
        .trim()
        .slice(0, 100);
      if (
        /[@?#\\/]/.test(out.label) ||
        [...out.label].some((ch) => ch.charCodeAt(0) < 32)
      )
        throw new Error("Etiqueta inválida");
    } else if (name === "scanner") {
      out.wifiUrl = String(value.wifiUrl ?? "").trim();
      if (out.wifiUrl && !scannerAddress(out.wifiUrl))
        throw new Error("Dirección inválida");
    } else {
      out.wifiIp = String(value.wifiIp ?? "").trim();
      out.wifiPort = String(value.wifiPort ?? "");
      if (!ip(out.wifiIp) || !port(out.wifiPort))
        throw new Error("Impresora inválida");
    }
  }
  return result;
}
function loadDeviceSettings(company, user) {
  try {
    const k = key(company, user);
    return clean(JSON.parse(store(k).getItem(k)));
  } catch {
    return clean(null);
  }
}
function saveDeviceSettings(settings, company, user, temporary = false) {
  try {
    const k = key(company, user),
      raw = JSON.stringify(clean(settings));
    if (temporarySession) {
      memory.set(k, raw);
      return true;
    }
    if (temporary) {
      try {
        window.localStorage.removeItem(k);
      } catch {
        /* En modo privado la escritura local puede estar bloqueada. */
      }
      memory.set(k, raw);
      return true;
    }
    const storage = window.localStorage;
    storage.setItem(k, raw);
    if (storage.getItem(k) !== raw) return false;
    memory.delete(k);
    return true;
  } catch {
    return false;
  }
}
export function forgetDevice(company, user, device, old = false) {
  if (temporarySession && old) return false;
  if (!["scanner", "printer"].includes(device)) return false;
  try {
    const scope = key(company, user);
    const k = old ? legacy : scope,
      storage = old ? window.localStorage : store(k);
    const raw = storage.getItem(k);
    if (raw === null) return true;
    const previous = JSON.parse(raw);
    if (!previous || typeof previous !== "object" || Array.isArray(previous))
      return false;
    const other = device === "scanner" ? "printer" : "scanner";
    if (previous[other] && (old || previous[other].enabled !== false)) {
      const next = JSON.stringify({ [other]: previous[other] });
      storage.setItem(k, next);
      return storage.getItem(k) === next;
    }
    if (storage === volatileStore) {
      storage.setItem(k, "{}");
      return true;
    }
    storage.removeItem(k);
    return storage.getItem(k) === null;
  } catch {
    return false;
  }
}

/** Soporte del navegador actual para cada API de emparejamiento. */
function getBrowserCapabilities() {
  if (typeof navigator === "undefined") {
    return { usb: false, bluetooth: false };
  }
  return {
    usb: typeof navigator.usb?.requestDevice === "function",
    bluetooth: typeof navigator.bluetooth?.requestDevice === "function",
  };
}

export {
  DEFAULT_SETTINGS,
  loadDeviceSettings,
  saveDeviceSettings,
  getBrowserCapabilities,
};
