// Tiene una copia dei file dell'app sul telefono (così si apre anche con poco campo).
// I prelievi NON passano di qui: stanno su Supabase.
// Quando modifichi l'app, aumenta il numero di VERSIONE.
const VERSIONE = 'prelievi-v1';
const FILE = ['./', './index.html', './app.css', './app.js', './js/db.js', './config.js', './manifest.webmanifest',
  './icone/icona-192.png', './icone/icona-512.png', './icone/apple-touch-icon.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(VERSIONE).then(c => c.addAll(FILE)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== VERSIONE).map(x => caches.delete(x)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== location.origin) return;
  e.respondWith(fetch(r, { cache: 'no-cache' }).then(risp => {
    if (risp.ok) { const copia = risp.clone(); caches.open(VERSIONE).then(c => c.put(r, copia)); }
    return risp;
  }).catch(() => caches.match(r, { ignoreSearch: true }).then(c => c || caches.match('./index.html'))));
});
