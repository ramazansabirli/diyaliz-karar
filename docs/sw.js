// Çevrimdışı kullanım: uygulama dosyaları önce ağdan (güncel sürüm), ağ yoksa önbellekten;
// büyük okuma dosyaları (tess/, ocr-worker.js) önbellekten. Sürüm değişince CACHE adını değiştirin.
const CACHE = 'diyaliz-karar-1.2.0';
const CORE = ['./', 'index.html', 'app.js', 'engine.js', 'parse.js', 'pipeline.js', 'ocr.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  const heavy = url.pathname.includes('/tess/') || url.pathname.endsWith('/ocr-worker.js');
  e.respondWith(
    caches.open(CACHE).then(async (c) => {
      if (heavy) {
        const hit = await c.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) c.put(req, res.clone());
        return res;
      }
      try {
        const res = await fetch(req);
        if (res.ok) c.put(req, res.clone());
        return res;
      } catch {
        return (await c.match(req)) || (await c.match('index.html'));
      }
    }),
  );
});
