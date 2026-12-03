// Service worker de Agenda Diaria del Asesor. RED PRIMERO con respaldo en caché que NUNCA se pierde.
// Reglas (aprendidas por las malas):
//  1) Una versión nueva solo reemplaza a la vieja si TODO su caché quedó completo; si falla la descarga
//     (señal mala) la instalación se aborta y sigue funcionando la copia anterior.
//  2) Nunca se guarda una respuesta mala (error, página de "inicia sesión en el wifi", archivo cortado).
//  3) Con copia guardada, si la red tarda más de 4 s se abre ya la copia (la red sigue en segundo plano y la actualiza).
//  4) Los cachés se limpian SOLO con el prefijo de esta app (los repos de GitHub Pages comparten dominio).
const CACHE_VERSION = 'v11';
const PREFIX = 'agenda-asesor-';
const CACHE_NAME = PREFIX + CACHE_VERSION;
const CORE_ASSETS = ['./', './index.html', './manifest.json'];       // obligatorios: si alguno falla, no se instala
const OPTIONAL_ASSETS = ['./icons/icon-192.png?v=2', './icons/icon-512.png?v=2'];    // nice-to-have: si fallan, no pasa nada
const ESPERA_MS = 4000;

const esBuena = async (r, req) => {
  if (!r || r.status !== 200 || r.type !== 'basic') return false;
  const ct = (r.headers.get('content-type') || '');
  if (req && (req.mode === 'navigate' || /text\/html/.test(ct))) {   // un portal cautivo devuelve un HTML chiquito con 200
    try { const b = await r.clone().blob(); if (b.size < 20000) return false; } catch (e) { return false; }
  }
  return true;
};

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    for (const u of CORE_ASSETS) {
      const r = await fetch(u, { cache: 'reload' });
      if (!(await esBuena(r, { mode: /\.html$|\/$/.test(u) ? 'navigate' : 'no-cors' }))) throw new Error('descarga incompleta: ' + u);
      await cache.put(u, r);
    }
    await Promise.all(OPTIONAL_ASSETS.map((u) => fetch(u, { cache: 'reload' }).then((r) => r.ok ? cache.put(u, r) : null).catch(() => null)));
    self.skipWaiting();   // solo cuando el caché nuevo está completo
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    if (await cache.match('./index.html')) {   // no se borra lo viejo si lo nuevo no está completo
      const names = await caches.keys();
      await Promise.all(names.filter((n) => n.startsWith(PREFIX) && n !== CACHE_NAME).map((n) => caches.delete(n)));
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.searchParams.has('chk')) return;   // revisión de versión: directo a la red
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const guardada = async () => (await cache.match(req, { ignoreSearch: true }))
      || (await caches.match(req, { ignoreSearch: true }))
      || (req.mode === 'navigate' ? (await cache.match('./index.html')) || (await cache.match('./')) : null);
    let buena = false;
    const red = fetch(req.url, { cache: 'no-store', credentials: 'same-origin', redirect: req.redirect })
      .then(async (r) => { if (await esBuena(r, req)) { buena = true; await cache.put(req, r.clone()); } return r; });
    const copia = await guardada();
    if (!copia) return red;                                   // nada guardado: esperar a la red
    event.waitUntil(red.catch(() => {}));                     // que siga y actualice el caché aunque ya hayamos respondido
    const espera = new Promise((res) => setTimeout(() => res('timeout'), ESPERA_MS));
    try {
      const r = await Promise.race([red, espera]);
      if (r !== 'timeout' && (buena || r.type === 'opaqueredirect')) return r;
    } catch (e) {}
    return copia;
  })());
});
