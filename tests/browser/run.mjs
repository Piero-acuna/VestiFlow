// Compilación aislada para las pruebas con el servidor simulado de e2e.mjs.
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
const env = { ...process.env, VITE_SUPABASE_URL: "https://hpabxmdfoogzfnlkedok.supabase.co",
  VITE_SUPABASE_ANON_KEY: "test-only", VERCEL_GIT_COMMIT_SHA: "abcdef123456",
  DIST: resolve("node_modules/.cache/vf-browser") };
for (const args of [["node_modules/vite/bin/vite.js","build","--outDir",env.DIST,"--emptyOutDir"],
  ["tests/browser/e2e.mjs"],["tests/browser/csp.mjs"],["tests/browser/photos.mjs"]]) {
  const result = spawnSync(process.execPath, args, { env, stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
