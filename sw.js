// Guarda a "casca" do app no aparelho para abrir instantaneamente.
// Busca a versão nova em segundo plano (stale-while-revalidate).
const CACHE = 'ponte-v5';
const ARQUIVOS = ['./', './index.html', './vendor/peerjs.min.js', './manifest.webmanifest', './icone.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARQUIVOS.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    caches.open(CACHE).then(async (c) => {
      const chave = url.pathname.endsWith('/') ? './' : e.request;
      const salvo = await c.match(chave, { ignoreSearch: true });
      const rede = fetch(e.request).then((r) => { if (r.ok) c.put(chave, r.clone()); return r; }).catch(() => salvo);
      return salvo || rede;
    })
  );
});
