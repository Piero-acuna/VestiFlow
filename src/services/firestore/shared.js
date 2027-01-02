// ─────────────────────────────────────────────────────────────────────────────
// src/services/firestore/shared.js
//
// Adaptador Supabase que reemplaza al de Firestore. Se mantiene el nombre de
// carpeta "firestore" y las mismas funciones exportadas a propósito: así
// NINGÚN componente de la UI (que importa desde "../services/firestoreService")
// tiene que cambiar una sola línea.
//
// Piezas clave de este adaptador:
//   1. rowToCamel / paramsToSnake — Postgres devuelve snake_case
//      (company_id, min_stock, ...) y toda la UI espera camelCase
//      (companyId, minStock, ...), igual que los devolvía Firestore. Este
//      archivo hace esa conversión automáticamente en cada lectura/escritura
//      para que el resto del código no note la diferencia.
//   2. subscribeToCollection — mismo contrato que el onSnapshot de Firestore:
//      recibe (companyId, tabla, onData, orderField) y devuelve una función
//      `unsubscribe`. Internamente hace un SELECT inicial + un canal de
//      Realtime (postgres_changes) que vuelve a pedir los datos ante
//      cualquier INSERT/UPDATE/DELETE de esa tabla para esa empresa.
// ─────────────────────────────────────────────────────────────────────────────
import { supabase } from "../../lib/supabaseClient";
import { logError } from "../../utils/logger";

export { supabase };

// ── camelCase ⇄ snake_case (solo llaves de primer nivel — los campos jsonb
//    como `billing` o `permissions` se guardan y devuelven TAL CUAL, sin
//    tocar sus llaves internas, porque son objetos opacos para la capa de
//    datos, no columnas). ─────────────────────────────────────────────────
const snakeToCamelStr = (s) => s.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
const camelToSnakeStr = (s) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

export function rowToCamel(row) {
  if (!row || typeof row !== "object") return row;
  const out = {};
  for (const k of Object.keys(row)) out[snakeToCamelStr(k)] = row[k];
  // Compatibilidad con el shape que usaba Firestore: { id, ...datos }.
  // Postgres ya devuelve "id" tal cual, así que no hace falta nada extra.
  return out;
}

export function rowsToCamel(rows) {
  return (rows || []).map(rowToCamel);
}

export function paramsToSnake(obj) {
  if (!obj || typeof obj !== "object") return obj;
  const out = {};
  for (const k of Object.keys(obj)) out[camelToSnakeStr(k)] = obj[k];
  return out;
}

/** Lanza si Supabase devolvió error — mismo patrón que un throw de Firestore. */
export function assertNoError(error, context) {
  if (error) {
    logError(`[supabase] ${context}:`, error);
    throw new Error(error.message || `Error en ${context}`);
  }
}

// ── Nombres de canal ÚNICOS por suscripción ─────────────────────────────
// BUG QUE ESTO EVITA: si dos canales se crean con el MISMO nombre de topic
// mientras el anterior todavía no terminó de cerrarse (ej. React StrictMode
// desmonta y remonta un componente muy rápido, o dos componentes distintos
// se suscriben a la misma tabla a la vez), el cliente de Supabase Realtime
// detecta el topic repetido y devuelve el canal VIEJO ya suscrito en vez de
// crear uno nuevo. Llamar `.on()` sobre un canal ya suscrito lanza:
// "cannot add `postgres_changes` callbacks ... after `subscribe()`" — un
// error no capturado que tira abajo el render de React (pantalla blanca).
// La solución recomendada por Supabase es simple: que el nombre del topic
// sea único por cada suscripción activa, no solo por tabla+empresa.
let channelSeq = 0;
export const uniqueChannelName = (base) => `${base}:${Date.now()}:${channelSeq++}`;

// ═══════════════════════════════════════════════════════════════════════════
// Resiliencia ante bfcache (Back/Forward Cache)
//
// PROBLEMA: cuando el usuario navega hacia atrás/adelante, el navegador
// puede congelar la página entera en memoria (bfcache) en vez de destruirla
// — y para poder hacerlo, CIERRA el WebSocket de Supabase Realtime por su
// cuenta (es una restricción del propio bfcache, no un bug nuestro: una
// página con un socket abierto puede quedar excluida del bfcache a menos
// que el socket se cierre al congelarla). El componente de React NO se
// desmonta en este proceso — la página completa queda pausada tal cual
// estaba — así que el cleanup normal de useEffect (el `return () => ...`
// de cada subscribeTo*) NUNCA se dispara. El canal queda "vivo" en el
// estado de JS pero con el socket ya muerto: el cliente deja de recibir
// actualizaciones en tiempo real sin ningún aviso, y si el navegador lo
// mata de forma abrupta en vez de un cierre limpio, Supabase puede tardar
// en notar la desconexión del lado del servidor (la "conexión fantasma"
// que se ve en el dashboard de Supabase).
//
// SOLUCIÓN: los eventos `pagehide`/`pageshow` del navegador SÍ se disparan
// en el ciclo de vida del bfcache (a diferencia del unmount de React), y
// `event.persisted === true` distingue "la página va/viene del bfcache" de
// un cierre de pestaña real:
//   • pagehide (persisted): se cierra el canal A PROPÓSITO, antes de que
//     el navegador lo mate solo — así el servidor recibe un cierre limpio
//     en vez de dejar una conexión fantasma.
//   • pageshow (persisted): la página se restauró desde el bfcache con el
//     canal ya cerrado — se crea uno NUEVO. Nunca hay duplicados porque
//     (a) el viejo ya se removió explícitamente en pagehide, y (b)
//     uniqueChannelName() igual garantiza un topic distinto por canal. Se
//     dispara además un refetch inmediato, porque cualquier cambio
//     ocurrido mientras la página estuvo congelada se perdió por completo
//     (no había conexión para recibirlo).
//
// subscribeToChannel() envuelve ese ciclo para que cada suscripción del
// proyecto lo tenga gratis, sin repetir esta lógica en cada archivo.
// `buildChannel` crea y suscribe un canal nuevo (debe devolverlo ya
// `.subscribe()`ado); `refetch` es la función que vuelve a pedir los datos
// actuales cuando se restaura desde bfcache.
export function subscribeToChannel({ buildChannel, refetch }) {
  let channel = buildChannel();

  function handlePageHide(event) {
    if (event.persisted && channel) {
      supabase.removeChannel(channel);
      channel = null;
    }
  }

  function handlePageShow(event) {
    if (event.persisted) {
      if (!channel) channel = buildChannel();
      refetch();
    }
  }

  window.addEventListener("pagehide", handlePageHide);
  window.addEventListener("pageshow", handlePageShow);
  window.addEventListener("online", refetch);

  // Limpieza real: se llama tanto en un unmount normal de React como desde
  // pagehide cuando la página NO va al bfcache (persisted === false, ej.
  // cierre de pestaña) — en ese caso el propio removeChannel de más abajo
  // en cada subscribeTo*() ya se encarga; acá solo se retiran los
  // listeners y se cierra el canal si seguía abierto.
  return function cleanup() {
    window.removeEventListener("pagehide", handlePageHide);
    window.removeEventListener("pageshow", handlePageShow);
    window.removeEventListener("online", refetch);
    if (channel) {
      supabase.removeChannel(channel);
      channel = null;
    }
  };
}

// ── Timestamps: Postgres pone `now()` solo. Para nuevos inserts, dejamos que
//    la columna default/trigger lo genere; NO mandamos created_at/updated_at
//    en los payloads de insert/update (a diferencia de Firestore, donde
//    serverTimestamp() se pasaba explícito en cada escritura).

/**
 * Suscripción en tiempo real a una colección de la empresa — mismo contrato
 * que el subscribeToCollection original de Firestore: (companyId, colName,
 * onData, orderField) → unsubscribe().
 */
// La política en el servidor decide qué columnas se devuelven para cada sesión.
// Nunca sustituir una vista por la tabla original si la consulta falla.
const protectedTables = new Set([
  "products", "warehouse_products", "transactions", "suppliers", "supplier_sales",
  "assorted_lots", "assorted_lot_items", "product_history",
]);

export function subscribeToCollection(companyId, table, onData, orderField = "createdAt", limit = null) {
  const purchases = table === "purchases";
  const alerts = table === "pendingSupplierSales";
  const tableName = alerts ? "supplier_sales" : purchases ? "transactions" : camelToSnakeStr(table);
  const orderCol = camelToSnakeStr(orderField);
  const projected = protectedTables.has(tableName);
  const paged = projected || ["warehouse_stock","warehouse_locations","warehouse_movements"].includes(tableName);
  const source = projected ? "vf_read_" + tableName : tableName;
  let cancelled = false, running = false, full = true, pending, currentData = null;
  const changed = new Set();

  function query() {
    const q = supabase.from(source).select(alerts ? "id,status,product,supplier,created_at" : "*").eq("company_id", companyId);
    if (alerts) return q.eq("status","Pendiente");
    return purchases ? q.eq("type","compra") : q;
  }

  async function readPages() {
    const rows = [];
    while (!cancelled) {
      let q = query().order(orderCol, {ascending:false});
      const size = Math.min(500, (limit ?? Infinity) - rows.length);
      if (paged) q = q.order("id").range(rows.length, rows.length + size - 1);
      else if (limit) q = q.limit(limit);
      const {data,error} = await q;
      if (error) throw error;
      rows.push(...rowsToCamel(data));
      if (!paged || data.length < size || rows.length === limit) break;
    }
    return rows;
  }

  async function refresh(ids) {
    // El evento solo identifica filas. Los datos siempre pasan por la vista autorizada.
    const {data,error} = await query().in("id",ids);
    if (error) throw error;
    const patch = new Map(rowsToCamel(data).map(row => [row.id,row]));
    const deleted = new Set(ids.filter(id => !patch.has(id)));
    let reorder = false;
    const rows = [];
    for (const row of currentData) {
      if (deleted.has(row.id)) continue;
      const next = patch.get(row.id) || row;
      if (next[orderField] !== row[orderField]) reorder = true;
      rows.push(next);
      patch.delete(row.id);
    }
    rows.push(...patch.values());
    if (reorder || patch.size) rows.sort((a,b) =>
      String(b[orderField] ?? "").localeCompare(String(a[orderField] ?? ""),"es") ||
      String(a.id).localeCompare(String(b.id)));
    return rows;
  }

  async function flush() {
    if (running || cancelled) return;
    clearTimeout(pending);
    pending = null;
    running = true;
    const ids = [...changed];
    const reload = full || !currentData || !paged || limit || ids.length > 80;
    changed.clear();
    full = false;
    try {
      const rows = reload ? await readPages() : await refresh(ids);
      if (!cancelled && !full) {
        currentData = rows;
        onData(rows);
      }
    } catch (error) {
      if (cancelled) return;
      logError("[supabase] " + source, error);
      currentData = null;
      if (projected || paged) onData([]);
      if (!reload) full = true;
    } finally {
      running = false;
      if (!cancelled && (full || changed.size)) schedule();
    }
  }

  function schedule() {
    if (!pending && !running) pending = setTimeout(() => { pending = null; flush(); }, 180);
  }
  function fetchAll() { full = true; flush(); }
  function handleRealtimeEvent(payload) {
    if (cancelled) return;
    const id = payload.new?.id ?? payload.old?.id;
    if (id == null || changed.size >= 80) full = true;
    else if (!full) changed.add(id);
    schedule();
  }
  fetchAll();

  function buildChannel() {
    let subscribed = false;
    return supabase
      .channel(uniqueChannelName(`${tableName}:${companyId}`))
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: tableName, filter: `company_id=eq.${companyId}` },
        handleRealtimeEvent
      )
      .subscribe(status => {
        if (status !== "SUBSCRIBED" || cancelled) return;
        if (subscribed) fetchAll();
        subscribed = true;
      });
  }
  const unsubscribeChannel = subscribeToChannel({ buildChannel, refetch: fetchAll });

  return () => {
    cancelled = true;
    clearTimeout(pending);
    unsubscribeChannel();
  };
}

/**
 * Suscripción en tiempo real a UNA fila (equivalente a onSnapshot de un
 * doc() de Firestore) — usada para companies/{id} y meta/subscription.
 */
export function subscribeToRow(table, matchColumn, matchValue, onData) {
  let cancelled = false;

  async function fetchOne() {
    const { data, error } = await supabase
      .from(table)
      .select("*")
      .eq(matchColumn, matchValue)
      .maybeSingle();
    if (error) {
      logError(`[supabase] subscribeToRow(${table}):`, error);
      return;
    }
    if (!cancelled) onData(data ? rowToCamel(data) : null);
  }

  fetchOne();

  let debounceTimer = null;
  const scheduleFetch = () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(fetchOne, 300);
  };

  function buildChannel() {
    return supabase
      .channel(uniqueChannelName(`${table}:${matchColumn}:${matchValue}`))
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table, filter: `${matchColumn}=eq.${matchValue}` },
        scheduleFetch
      )
      .subscribe();
  }
  const unsubscribeChannel = subscribeToChannel({ buildChannel, refetch: fetchOne });

  return () => {
    cancelled = true;
    if (debounceTimer) clearTimeout(debounceTimer);
    unsubscribeChannel();
  };
}
