import chromium from "@sparticuz/chromium";
import puppeteer from "puppeteer-core";
import { startServer } from "./server.mjs";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import os from "node:os";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const DIST = process.env.DIST || path.join(ROOT, "dist");
if (!fs.existsSync(path.join(DIST, "index.html"))) { console.error(`No hay build en ${DIST}. Ejecuta primero: npm run build`); process.exit(2); }
const PORT = 4621, BASE = `https://localhost:${PORT}`;
const SUPA = "hpabxmdfoogzfnlkedok.supabase.co";
const STORAGE_KEY = "sb-hpabxmdfoogzfnlkedok-auth-token";
const STRONG = "Tomate azul bajo la lluvia 77";
const results = []; const check = (n, ok, extra = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${n}${extra ? "  → " + extra : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = () => `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: "u-emp", role: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600 })}.firma`;
const userObj = (flag) => ({ id: "u-emp", aud: "authenticated", role: "authenticated", email: "pedro.rios@tienda.pe", app_metadata: { provider: "email" }, user_metadata: { name: "Pedro Ríos", ...(flag === undefined ? {} : { must_change_password: flag }) }, identities: [{ provider: "email" }], created_at: "2026-01-01T00:00:00Z" });
const sessionJson = (flag) => JSON.stringify({ access_token: jwt(), refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: userObj(flag) });

// Directorio público = tu build + un script de apoyo del MISMO origen. Los errores lanzados desde page.evaluate() llegan
// al navegador como "Script error." (sin detalle) y la telemetría los ignora a propósito; para simular un error genuino
// de la aplicación hay que lanzarlo desde un script de la propia página.
const PUBLIC = fs.mkdtempSync(path.join(os.tmpdir(), "invenxio-e2e-"));
fs.cpSync(DIST, PUBLIC, { recursive: true });
fs.writeFileSync(path.join(PUBLIC, "__probe.js"), `
window.__throwNow = () => setTimeout(() => { throw new Error("boom de pedro@tienda.pe con Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.firma"); }, 0);
window.__rejectNow = () => { Promise.reject(new Error("promesa sin catch")); };
window.__rejectExpectedNow = () => { const e = new Error("credenciales"); e.name = "AuthApiError"; e.status = 400; Promise.reject(e); };
window.__cross = () => setTimeout(() => { throw new Error("x"); }, 0);
`);
const apiPosts = [];
const errPosts = () => apiPosts.filter((x) => x.path === "/api/client-error" && x.method === "POST").map((x) => ({ ...JSON.parse(x.body || "{}"), __auth: x.headers.authorization }));
const srv = await startServer({ onApi: (x) => apiPosts.push(x), port: PORT, vercelJson: process.env.VERCEL_JSON || path.join(ROOT, "vercel.json"), publicDir: PUBLIC });
const browser = await puppeteer.launch({ executablePath: await chromium.executablePath(), headless: "shell", args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--ignore-certificate-errors"] });

async function newPage({ session, onUserPut } = {}) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  page.viol = []; page.reqs = []; page.puts = []; page.signups = []; page.tokens = []; page.tokenStatus = 400;
  page.on("console", (m) => { const t = m.text(); if (/Content Security Policy|Refused to|violates the following/i.test(t)) page.viol.push(t.slice(0, 200)); });
  if (session !== undefined) await page.evaluateOnNewDocument((k, v) => { if (!sessionStorage.getItem("__seeded")) { localStorage.setItem(k, v); sessionStorage.setItem("__seeded", "1"); } }, STORAGE_KEY, session);
  await page.setRequestInterception(true);
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (u.hostname !== SUPA) return r.continue();
    page.reqs.push(`${r.method()} ${u.pathname}`);
    const json = (status, body) => r.respond({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" }, body: JSON.stringify(body) });
    if (r.method() === "OPTIONS") return json(204, {});
    if (u.pathname === "/auth/v1/user" && r.method() === "PUT") { const b = JSON.parse(r.postData() || "{}"); page.puts.push(b); return json(200, userObj(b.data?.must_change_password)); }
    if (u.pathname === "/auth/v1/user") return json(200, userObj(true));
    if (u.pathname === "/auth/v1/signup") { page.signups.push(r.postData()); return json(200, { user: userObj() }); }
    if (u.pathname === "/auth/v1/token") { page.tokens.push(r.postData()); if (page.tokenStatus === 200) return json(200, JSON.parse(sessionJson(undefined))); return page.tokenStatus >= 500 ? json(page.tokenStatus, { msg: "upstream error", error_code: "unexpected_failure" }) : json(400, { error: "invalid_grant", error_description: "Invalid login credentials", error_code: "invalid_credentials" }); }
    if (u.pathname.startsWith("/rest/v1/")) {
      const table = u.pathname.split("/").pop(); const wantObj = /pgrst\.object/.test(r.headers()["accept"] || "");
      if (page.mobileStore) {
        if (table==="caja_operar") return json(200,{id:"turno-demo"});
        if (table==="vf_billing_read") return json(200,{enabled:false});
        if (table==="dashboard_transactions_summary") return json(200,{salesToday:{count:3,total:285},purchasesToday:{count:0,total:0},recent:[],topProductsAgg:[]});
        if (table==="vf_ops") return json(200,JSON.parse(r.postData()).p_action==="quote" ? {total:50,lines:[]} : {owner:true,records:[],held:{}});
        if (table==="vf_read_products") return json(200,["Polo algodón · M · Azul","Blusa lino · S · Rosa","Vestido midi · M · Coral","Jean recto · 30 · Azul"].map((name,i)=>({
          id:"demo-"+i,company_id:"c1",name,stock:10+i,price:[50,75,95,110][i],sku:["PL-001","BL-002","VM-003","JR-004"][i],cost:25,status:"Disponible",
        })));
      }
      const rows = table === "users" ? [{ id: "u-emp", company_id: "c1", name: "Pedro Ríos", email: "pedro.rios@tienda.pe", role: page.mobileStore?"owner":"empleado", active: true, permissions: { ver_inventario: true } }]
        : table === "companies" ? [{ id: "c1", name: "Tienda SAC", country: "PE", payment_gateway: "culqi", currency_code: "PEN", currency_symbol: "S/" }]
        : table === "subscriptions" ? [{ company_id: "c1", status: "active", plan: "monthly", paid_until: new Date(Date.now() + 20 * 864e5).toISOString() }] : [];
      return wantObj ? (rows[0] ? json(200, rows[0]) : json(406, {})) : json(200, rows);
    }
    return json(200, {});
  });
  return page;
}
const text = (page) => page.$eval("#root", (e) => e.innerText.replace(/\s+/g, " ")).catch(() => "");
const gateTitle = (page) => page.$eval("[data-testid=cp-title]", (e) => e.textContent).catch(() => null);
const clearAndType = async (page, el, v) => { await el.focus(); await page.keyboard.down("Control"); await page.keyboard.press("KeyA"); await page.keyboard.up("Control"); await page.keyboard.press("Backspace"); if (v) await el.type(v); };
const setVal = async (page, label, v) => { const el = await page.$(`input[aria-label="${label}"]`); await clearAndType(page, el, v); };
const hasInventoryReqs = (page) => page.reqs.some((r) => /rest\/v1\/(products|subscriptions)/.test(r));

console.log("\n══ E1 · Empleado con contraseña temporal (must_change_password=true) ══");
{
  const page = await newPage({ session: sessionJson(true) });
  await page.goto(`${BASE}/`, { waitUntil: "networkidle2" }); await sleep(1500);
  check("aparece la pantalla de cambio obligatorio", (await gateTitle(page)) === "Crea tu contraseña personal", await gateTitle(page));
  check("la app de inventario NO se montó (0 consultas a products/subscriptions)", !hasInventoryReqs(page), JSON.stringify(page.reqs.filter((r) => /rest/.test(r))));
  await setVal(page, "Nueva contraseña", "123456"); await setVal(page, "Confirmar contraseña", "123456");
  await page.click("button[type=submit]"); await sleep(300);
  check("contraseña débil: se explica el motivo y NO se envía nada al servidor", /Mínimo 10 caracteres/.test(await text(page)) && page.puts.length === 0);
  await setVal(page, "Nueva contraseña", "Password123!"); await setVal(page, "Confirmar contraseña", "Password123!"); await page.click("button[type=submit]"); await sleep(300);
  check("contraseña común rechazada", /muy común/.test(await text(page)) && page.puts.length === 0);
  await setVal(page, "Nueva contraseña", STRONG); await setVal(page, "Confirmar contraseña", STRONG + "x"); await sleep(200);
  check("confirmación distinta: aviso en pantalla", /no coinciden/.test(await text(page)));
  await setVal(page, "Confirmar contraseña", STRONG); await page.click("button[type=submit]"); await sleep(2500);
  check("se envió UNA actualización con la contraseña y la marca apagada", page.puts.length === 1 && page.puts[0].password === STRONG && page.puts[0].data?.must_change_password === false, JSON.stringify(page.puts[0] && { ...page.puts[0], password: "***" }));
  check("tras guardar, la pantalla de cambio desaparece", (await gateTitle(page)) === null);
  check("…y ahora sí se monta la app (consultas a inventario)", hasInventoryReqs(page));
  check("0 violaciones de CSP en todo el flujo", page.viol.length === 0, JSON.stringify(page.viol));
  await page.close();
}

console.log("\n══ E2 · Usuario normal (sin marca) ══");
{
  const page = await newPage({ session: sessionJson(undefined) });
  await page.goto(`${BASE}/`, { waitUntil: "networkidle2" }); await sleep(1500);
  check("entra directo a la app, sin pantalla de cambio", (await gateTitle(page)) === null && hasInventoryReqs(page));
  await page.close();
}

console.log("\n══ E3 · Recuperación de contraseña (enlace del correo) ══");
{
  const page = await newPage({});   // sin sesión previa
  const hash = `#access_token=${jwt()}&refresh_token=r&expires_in=3600&token_type=bearer&type=recovery`;
  await page.goto(`${BASE}/${hash}`, { waitUntil: "networkidle2" }); await sleep(2000);
  check("el enlace de recuperación muestra la pantalla de nueva contraseña", (await gateTitle(page)) === "Crea tu nueva contraseña", await gateTitle(page));
  check("la app NO se monta mientras no se elija la contraseña", !hasInventoryReqs(page));
  check("la bandera queda en sessionStorage", (await page.evaluate("sessionStorage.getItem('invenxio.recovery')")) === "1");
  await page.goto(`${BASE}/`, { waitUntil: "networkidle2" }); await sleep(2000);
  check("un REFRESCO de la página no deja saltarse la recuperación", (await gateTitle(page)) === "Crea tu nueva contraseña", await gateTitle(page));
  await setVal(page, "Nueva contraseña", STRONG); await setVal(page, "Confirmar contraseña", STRONG); await page.click("button[type=submit]"); await sleep(2500);
  check("al guardar, entra a la app y se limpia la bandera", (await gateTitle(page)) === null && (await page.evaluate("sessionStorage.getItem('invenxio.recovery')")) === null);
  check("0 violaciones de CSP", page.viol.length === 0, JSON.stringify(page.viol));
  await page.close();
}

console.log("\n══ E4 · Registro e inicio de sesión (sin sesión) ══");
{
  apiPosts.length = 0;
  const page = await newPage({});
  await page.goto(`${BASE}/`, { waitUntil: "networkidle2" }); await sleep(1000);
  const clickText = (t) => page.evaluate((t) => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === t); b?.click(); return !!b; }, t);
  await clickText("Crear empresa nueva"); await sleep(300);
  const typeInto = async (ph, v, idx = 0) => { const els = await page.$$(`input[placeholder="${ph}"]`); await clearAndType(page, els[idx], v); };
  await typeInto("Ej: Juan García", "Juan García"); await typeInto("Ej: Distribuidora Lima SAC", "Mi Tienda SAC"); await typeInto("correo@empresa.com", "juan@tienda.pe");
  await typeInto("••••••••", "123456", 0); await typeInto("••••••••", "123456", 1);
  await clickText("Crear Cuenta"); await sleep(500);
  const t = await text(page);
  check("REGISTRO con '123456': se muestra el motivo (una sola vez)", /Mínimo 10 caracteres/.test(t) && (t.match(/Mínimo 10 caracteres\./g) || []).length === 1, (t.match(/Mínimo 10[^.]*\./g) || []).join(" | "));
  check("…y NO se llamó a /auth/v1/signup", page.signups.length === 0);
  await page.click('input[type="checkbox"]');
  await typeInto("••••••••", "Tomate azul bajo la lluvia 77", 0); await typeInto("••••••••", "Tomate azul bajo la lluvia 77", 1);
  await clickText("Crear Cuenta"); await sleep(800);
  check("REGISTRO con frase larga: sí llega a /auth/v1/signup", page.signups.length === 1);
  await clickText("Iniciar sesión"); await sleep(300);
  await typeInto("correo@empresa.com", "viejo@tienda.pe"); await typeInto("••••••••", "123456", 0);
  await clickText("Iniciar Sesión"); await sleep(800);
  check("LOGIN con contraseña corta existente: la política NO lo bloquea (se envía al servidor)", page.tokens.length === 1);
  await sleep(500);
  check("…y la contraseña incorrecta (error ESPERADO) NO se informa como fallo de la app", errPosts().length === 0, JSON.stringify(errPosts().map((p) => p.message)));
  page.tokenStatus = 503; await clickText("Iniciar Sesión"); await sleep(1000);
  check("…pero un 503 del servidor de autenticación SÍ se informa (error real, con la etiqueta del contexto)", errPosts().length === 1 && /iniciar sesión/i.test(errPosts()[0].label || ""), JSON.stringify(errPosts().map((p) => p.label)));
  check("0 violaciones de CSP", page.viol.length === 0, JSON.stringify(page.viol));
  await page.close();
}

console.log("\n══ E5 · Observabilidad: errores del navegador → /api/client-error (app real, CSP real) ══");
{
  apiPosts.length = 0;
  const page = await newPage({});
  await page.goto(`${BASE}/?utm=secreto#frag=otro-secreto`, { waitUntil: "networkidle2" }); await sleep(1200);
  await page.evaluate(() => new Promise((res) => { const sc = document.createElement("script"); sc.src = "/__probe.js"; sc.onload = res; document.head.appendChild(sc); }));
  check("al cargar, la app no informa ningún error", errPosts().length === 0);
  // (a) lo que llega como "Script error." (lanzado desde el protocolo de depuración) se ignora a propósito
  await page.evaluate(() => { setTimeout(() => { throw new Error("desde devtools"); }, 0); }); await sleep(500);
  check("un \"Script error.\" sin detalle (origen cruzado) NO se informa — ruido filtrado", errPosts().length === 0);
  const boom = () => page.evaluate(() => window.__throwNow());
  await boom(); await sleep(700);
  check("una excepción no atrapada se informa UNA vez", errPosts().length === 1, String(errPosts().length));
  const p = errPosts()[0] || {};
  check("…sanitizada: sin correo ni JWT en mensaje/stack", !/pedro@|eyJhbGci/.test(JSON.stringify(p)) && /\[email\]/.test(p.message || ""), (p.message || "").slice(0, 90));
  check("…con la ruta SIN query ni hash", p.path === "/" && !/secreto/.test(JSON.stringify(p)), String(p.path));
  check("…con etiqueta, nivel y versión del despliegue", p.label === "window.onerror" && p.level === "error" && p.release === "abcdef123456", JSON.stringify({ l: p.label, v: p.level, r: p.release }));
  await boom(); await sleep(500);
  check("el MISMO error repetido al instante NO se vuelve a enviar (dedupe)", errPosts().length === 1);
  await page.evaluate(() => window.__rejectNow()); await sleep(600);
  check("una promesa rechazada sin catch se informa", errPosts().length === 2 && errPosts()[1].label === "unhandledrejection");
  await page.evaluate(() => window.__rejectExpectedNow()); await sleep(600);
  check("un error ESPERADO (AuthApiError 400) NO se informa", errPosts().length === 2);
  check("0 violaciones de CSP (el POST a /api/client-error está permitido por connect-src 'self')", page.viol.length === 0, JSON.stringify(page.viol));
  await page.close();
}

console.log("E6 · Sesión temporal de caja");
{
  const page = await newPage();
  page.tokenStatus = 200;
  const input = 'input[type=email]';
  const operator = '[aria-label="Cambiar operador"]';
  const enter = async () => {
    await page.waitForSelector(input);
    await page.type(input,"pedro.rios@tienda.pe");
    await page.type("input[type=password]",STRONG);
    await page.keyboard.press("Enter");
    await page.waitForSelector(operator,{timeout:8000});
  };
  await page.goto(BASE+"/?caja=1");
  await enter();
  check("acceso en memoria sin almacenar tokens",await page.evaluate(() =>
    [localStorage,sessionStorage].every(store=>!Object.keys(store).some(k=>k.includes("auth-token") || store[k].includes("access_token")))));
  // endOperator reemplaza el documento. Esperar la navegación completa
  // antes de buscar el formulario, que también aparece en la página saliente.
  const switchDocument=action=>Promise.all([
    page.waitForNavigation({waitUntil:"domcontentloaded",timeout:10000}),action()
  ]);
  await switchDocument(()=>page.click(operator));
  await page.waitForSelector(input);
  check("al cambiar de operador se exige identificación y quedan los campos vacíos",
    await page.evaluate(()=>[...document.querySelectorAll("input")].every(el=>!el.value)) && !(await text(page)).includes("Pedro"));
  check("el cierre se solicita solo para la sesión local",page.reqs.includes("POST /auth/v1/logout"));
  await enter();
  await page.reload();
  await page.waitForSelector(input);
  check("recargar no restaura la sesión",!(await page.$(operator)));
  await enter();
  await switchDocument(()=>page.evaluate(()=>{ const start=Date.now(); Date.now=()=>start+31*60000; window.dispatchEvent(new Event("focus")); }));
  await page.waitForSelector(input,{timeout:8000});
  check("al despertar tras 31 minutos se exige identificación",!(await page.$(operator)));
  await page.close();
}
console.log("E7 · Navegación móvil y caja");
{
  const page=await newPage({session:sessionJson(undefined)});
  page.mobileStore=true;
  await page.setViewport({width:390,height:844});
  await page.goto(BASE+"/",{waitUntil:"networkidle2"});
  await page.waitForSelector('.vf-dock [data-module="movements"]',{visible:true,timeout:7000});
  check("Manifiesto enlazado",await page.$eval('link[rel="manifest"]',el=>el.href.endsWith("/site.webmanifest")));
  await page.click('.vf-dock [data-module="movements"]');
  await page.waitForSelector(".vf-shelf .vf-add",{timeout:7000});
  await page.waitForSelector(".vf-toggle",{visible:true,timeout:5000});
  await page.click(".vf-toggle");
  check("Acceso a acciones de caja",await page.$eval(".vf-toggle",el=>el.getAttribute("aria-expanded")==="true"));
  await page.click(".vf-toggle");
  await page.click(".vf-shelf .vf-add");
  await page.waitForSelector(".vf-cart-jump",{visible:true});
  await page.waitForFunction(()=>document.querySelector(".vf-cart-jump strong")?.textContent.includes("50"),{timeout:6000});
  check("Una pulsación agrega una sola línea",await page.$$eval(".vf-line",els=>els.length===1));
  await page.click(".vf-cart-jump");
  check("Atajo al carrito",await page.evaluate(()=>document.activeElement.id==="vf-cart"));
  await page.click('.vf-dock button[aria-haspopup]');
  check("Menú de módulos abierto",await page.evaluate(()=>document.querySelector(".vf-menu").open));
  await page.click('.vf-menu button[aria-label]');
  check("Cierre del menú",await page.evaluate(()=>!document.querySelector(".vf-menu").open));
  for(const width of [320,390,768,1024,1390]){
    await page.setViewport({width,height:844});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    check("Caja y navegación dentro del ancho de "+width+" px",await page.evaluate(()=>{
      const elements=document.querySelectorAll("main button,main input,main select,header button,nav button");
      return [...elements].every(el=>!el.offsetWidth || (el.getBoundingClientRect().left>=-1 && el.getBoundingClientRect().right<=innerWidth+1));
    }));
  }
  check("La aplicación no guarda respuestas privadas en la caché del instalador",await page.evaluate(async()=>{
    const registration=await Promise.race([navigator.serviceWorker.ready,new Promise(resolve=>setTimeout(()=>resolve(null),4000))]);
    if(!registration) return false;
    const cache=await caches.open("vestiflow-offline-1");
    const entries=await cache.keys();
    return entries.length===1 && new URL(entries[0].url).pathname==="/offline.html";
  }));
  // Sin servidor, también falla la red del service worker.
  srv.close();
  srv.closeAllConnections();
  await page.goto(BASE+"/",{waitUntil:"domcontentloaded"});
  check("Al recargar sin red se muestra el aviso sin información de la sesión",await page.evaluate(()=>
    document.querySelector("h1")?.textContent==="Sin conexión" && !document.body.innerText.includes("Pedro")));
  await page.close();
}
await browser.close();
const failed = results.filter((x) => !x).length;
console.log(`\n══ RESUMEN E2E: ${results.length - failed}/${results.length} OK${failed ? `, ${failed} FALLAN` : ""} ══`);
process.exit(failed ? 1 : 0);
