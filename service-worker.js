const CACHE_NAME = "rota-facil-v8";

const ARQUIVOS = [
 "./",
 "./index.html",
 "./localizacao.html",
 "./manifest.json",
 "./icon-192.png",
 "./icon-512.png"
];

self.addEventListener("install", event => {
 event.waitUntil(
  caches.open(CACHE_NAME).then(cache => cache.addAll(ARQUIVOS))
 );
 self.skipWaiting();
});

self.addEventListener("activate", event => {
 event.waitUntil(
  caches.keys().then(keys =>
   Promise.all(
    keys
     .filter(key => key !== CACHE_NAME)
     .map(key => caches.delete(key))
   )
  )
 );
 self.clients.claim();
});

self.addEventListener("fetch", event => {
 if(event.request.method !== "GET") return;

 const url = new URL(event.request.url);

 if(url.origin !== self.location.origin) return;

 if(event.request.mode === "navigate"){
  const paginaLocalizacao =
   url.pathname.endsWith("/localizacao.html");

  if(paginaLocalizacao){
   event.respondWith(
    fetch(event.request).then(response => {
     if(response.ok){
      const copia = response.clone();
      caches.open(CACHE_NAME).then(cache =>
       cache.put("./localizacao.html", copia)
      );
     }
     return response;
    }).catch(() =>
     caches.match("./localizacao.html")
    )
   );
   return;
  }

  event.respondWith(
   fetch(event.request).then(response => {
    if(response.ok){
     const copia = response.clone();
     caches.open(CACHE_NAME).then(cache =>
      cache.put("./index.html", copia)
     );
    }
    return response;
   }).catch(() => caches.match("./index.html"))
  );
 }
});
