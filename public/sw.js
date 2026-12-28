// Solo la pantalla pública sin conexión. Las sesiones y las API siempre usan la red.
const cacheName="vestiflow-offline-1";
self.addEventListener("install",event=>{
  event.waitUntil(caches.open(cacheName).then(cache=>cache.add("/offline.html")));
});
self.addEventListener("activate",event=>{
  event.waitUntil(caches.keys().then(names=>Promise.all(names
    .filter(name=>name.startsWith("vestiflow-offline-") && name!==cacheName)
    .map(name=>caches.delete(name)))).then(()=>self.clients.claim()));
});
self.addEventListener("fetch",event=>{
  const r=event.request;
  const url=new URL(r.url);
  if (r.method!=="GET" || r.mode!=="navigate" || url.origin!==self.location.origin ||
      url.pathname!=="/" || (url.search && url.search!=="?caja=1")) return;
  event.respondWith(fetch(r,{cache:"no-store"}).catch(async()=> (await caches.open(cacheName)).match("/offline.html")));
});
