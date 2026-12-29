// Entrada de prueba: expone el código REAL de la app para ejercitarlo bajo la CSP (ver csp.mjs).
import { generateInvoicePDF } from "../../src/utils/generateInvoicePDF.js";
import { exportToExcel } from "../../src/utils/exportExcel.js";
import JsBarcode from "jsbarcode";
import { BrowserMultiFormatReader } from "@zxing/browser";
window.__app = { generateInvoicePDF, exportToExcel, JsBarcode, zxing: typeof BrowserMultiFormatReader };
window.__ready = true;
