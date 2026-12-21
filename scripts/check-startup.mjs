// Compara solo los módulos estáticos del punto de entrada, sin escribir en dist.
import { gzipSync } from "node:zlib";
import process from "node:process";
import { build } from "vite";

process.env.VITE_SUPABASE_URL = "https://example.supabase.co";
process.env.VITE_SUPABASE_ANON_KEY = "test-only";
const bundle = await build({ logLevel: "error", build: { write: false } });
const chunks = bundle.output.filter(item => item.type === "chunk");
const files = new Map(chunks.map(chunk => [chunk.fileName, chunk]));
const initial = new Set();
function visit(chunk) {
  if (initial.has(chunk)) return;
  initial.add(chunk);
  for (const name of chunk.imports) visit(files.get(name));
}
const entry = chunks.find(chunk => chunk.isEntry && chunk.facadeModuleId?.endsWith("/index.html"));
if (!entry) throw new Error("Falta la entrada de Vite");
visit(entry);
const deferred = [/\/InventorySystem\.jsx$/, /\/TransactionHistory\.jsx$/, /\/node_modules\/(?:@zxing|recharts|xlsx|jspdf)\//];
const loaded = [...initial].flatMap(chunk => Object.keys(chunk.modules))
  .filter(id => deferred.some(pattern => pattern.test(id.replaceAll("\\","/"))));
if (loaded.length) throw new Error("Carga anticipada de " + loaded[0]);
const bytes = [...initial].reduce((total, chunk) => total + gzipSync(chunk.code).length, 0);
console.log("JS inicial comprimido en bytes", bytes);
