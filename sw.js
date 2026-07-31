/**
 * Service worker de "Muévete en casa".
 *
 * La versión anterior era cache-first para todo, sin expiración: una vez
 * cacheado el HTML, nadie volvía a ver una corrección de contenido hasta que se
 * cambiara a mano el nombre de la caché y se desplegara de nuevo. En un material
 * clínico, donde una corrección puede ser una señal de alarma reformulada, eso
 * no es un problema de frescura sino de contenido.
 *
 * Política por tipo de recurso:
 *
 *   documentos HTML y catalog.json  -> red primero, caché como respaldo
 *       Es el contenido que puede cambiar. Si hay red se sirve lo último; si no
 *       la hay, lo guardado. El objetivo local-first se conserva: offline sigue
 *       funcionando, pero deja de servir contenido viejo teniendo red.
 *
 *   assets con hash en el nombre    -> caché primero
 *       /assets/index-DCABh2dq.js y compañía son inmutables por definición: un
 *       cambio produce otro nombre. Cachearlos para siempre es correcto.
 *
 *   imágenes y fuentes              -> caché primero, con techo de entradas
 *       Sin límite, las ilustraciones llenaban la cuota del dispositivo y el
 *       navegador terminaba desalojando la caché entera sin avisar.
 */

const VERSION = "v2";
const SHELL = `mec-shell-${VERSION}`;
const CONTENT = `mec-content-${VERSION}`;
const MEDIA = `mec-media-${VERSION}`;

const CURRENT = new Set([SHELL, CONTENT, MEDIA]);

/** Lo mínimo para que la aplicación abra sin red. Corto a propósito: precargar
 *  las ilustraciones acá significaría descargar decenas de MB en la instalación,
 *  antes de que nadie las haya pedido. */
const CORE = ["/", "/manifest.webmanifest", "/catalog.json"];

/** Techo de imágenes y fuentes guardadas. 160 cubre las 24 fichas con sus
 *  fotogramas; por encima se desalojan las entradas más antiguas. */
const MEDIA_LIMIT = 160;

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL).then((cache) => cache.addAll(CORE)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => !CURRENT.has(key)).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

/** Deja la caché en su tamaño máximo descartando lo más antiguo primero. */
async function trim(cacheName, limit) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - limit; i += 1) await cache.delete(keys[i]);
}

async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    // Sin red y sin copia de esta ruta: se entrega la portada, que sí está
    // precargada, en vez del error del navegador.
    const shell = await caches.open(SHELL);
    const fallback = await shell.match("/");
    if (fallback) return fallback;
    throw new Error("offline");
  }
}

async function cacheFirst(request, cacheName, limit) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (response.ok) {
    await cache.put(request, response.clone());
    if (limit) await trim(cacheName, limit);
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  const isDocument = request.mode === "navigate" || request.destination === "document";
  const isContentData = url.pathname === "/catalog.json";
  const isMedia = ["image", "font"].includes(request.destination);
  // Los artefactos del bundler llevan un hash de 8+ caracteres en el nombre.
  const isImmutable = /-[A-Za-z0-9_-]{8,}\.(js|css|woff2?)$/.test(url.pathname);

  if (isDocument || isContentData) {
    event.respondWith(networkFirst(request, CONTENT));
    return;
  }
  if (isImmutable) {
    event.respondWith(cacheFirst(request, SHELL));
    return;
  }
  if (isMedia) {
    event.respondWith(cacheFirst(request, MEDIA, MEDIA_LIMIT));
  }
});
