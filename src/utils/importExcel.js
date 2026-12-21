// ─────────────────────────────────────────────────────────────────────────────
// src/utils/importExcel.js
// Contraparte de exportExcel.js: en vez de descargar datos A un .xlsx, lee
// datos DESDE un .xlsx que el usuario elige. Usa el mismo paquete "xlsx"
// (SheetJS) que ya está instalado para exportar — no agrega una dependencia
// nueva.
//
// PERF-02: xlsx se importa dinámicamente dentro de cada función, no al
// arrancar — así no entra en el bundle inicial.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Lee un archivo .xlsx/.xls y devuelve las filas de su PRIMERA hoja como un
 * array de objetos, usando la fila 1 como encabezados.
 *
 * @param {File} file
 * @returns {Promise<Array<Object>>}
 */
// Límites de la importación: un archivo enorme congelaría la pestaña y dispararía
// miles de llamadas seguidas al servidor (cada fila = una operación).
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 2000;

export async function readExcelRows(file) {
  if (file.size > MAX_IMPORT_BYTES) {
    throw new Error(`El archivo pesa ${(file.size / 1048576).toFixed(1)} MB; el máximo es 5 MB.`);
  }
  const XLSX = await import("xlsx");
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: "array", cellDates: true });
  const firstSheetName = wb.SheetNames[0];
  if (!firstSheetName) return [];
  const ws = wb.Sheets[firstSheetName];
  const rows = XLSX.utils.sheet_to_json(ws, { defval: "" });
  if (rows.length > MAX_IMPORT_ROWS) {
    throw new Error(`El archivo tiene ${rows.length} filas; el máximo es ${MAX_IMPORT_ROWS} por importación. Divídelo en varios archivos.`);
  }
  return rows;
}

/**
 * Genera y descarga una plantilla .xlsx con encabezados y filas de ejemplo.
 */
export async function downloadExcelTemplate(headers, exampleRows, filename) {
  const XLSX = await import("xlsx");
  const ws = XLSX.utils.json_to_sheet(exampleRows, { header: headers });
  ws["!cols"] = headers.map(h => ({ wch: Math.max(String(h).length + 2, 14) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Plantilla");
  XLSX.writeFile(wb, `${filename}.xlsx`);
}
