// Guarda a "casca" do app no aparelho para abrir instantaneamente.
// Busca a versão nova em segundo plano (stale-while-revalidate).
const CACHE = 'ponte-v25';
const COMPARTILHADO = 'ponte-compartilhado';
const ARQUIVOS = ['./', './index.html', './app.js', './style.css', './vendor/peerjs.min.js', './vendor/ristretto.js', './pake.js', './manifest.webmanifest', './icone.svg', './icone-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARQUIVOS.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k !== COMPARTILHADO).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// "Compartilhar → Ponte" no Android: o sistema manda os arquivos aqui (POST).
// Guardamos temporariamente e abrimos o app, que pega tudo e apaga em seguida.
async function receberCompartilhado(request) {
  const base = self.registration.scope;
  try {
    const fd = await request.formData();
    const arquivos = fd.getAll('arquivos').filter((f) => f && typeof f !== 'string');
    const texto = [...new Set(['title', 'text', 'url'].map((k) => fd.get(k)).filter(Boolean))].join('\n').trim();
    await caches.delete(COMPARTILHADO);
    const c = await caches.open(COMPARTILHADO);
    await Promise.all(arquivos.map((f, i) => c.put(base + 'compartilhado/' + i, new Response(f))));
    await c.put(base + 'compartilhado/meta', new Response(JSON.stringify({ texto, arquivos: arquivos.map((f) => ({ nome: f.name, tipo: f.type })) })));
  } catch (err) { console.warn(err); }
  return Response.redirect(base + '?compartilhado=1', 303);
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  if (e.request.method === 'POST' && url.pathname.endsWith('/compartilhar')) { e.respondWith(receberCompartilhado(e.request)); return; }
  if (e.request.method !== 'GET') return;
  e.respondWith(
    caches.open(CACHE).then(async (c) => {
      const chave = url.pathname.endsWith('/') ? './' : e.request;
      const salvo = await c.match(chave, { ignoreSearch: true });
      const rede = fetch(e.request).then((r) => { if (r.ok) c.put(chave, r.clone()); return r; }).catch(() => salvo);
      return salvo || rede;
    })
  );
});
