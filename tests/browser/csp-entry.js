// Entrada de prueba: expone el código REAL de la app para ejercitarlo bajo la CSP (ver csp.mjs).
import { exportToExcel } from "../../src/utils/exportExcel.js";
import JsBarcode from "jsbarcode";
import { BrowserMultiFormatReader } from "@zxing/browser";
window.__app = { exportToExcel, JsBarcode, zxing: typeof BrowserMultiFormatReader };
window.__ready = true;
