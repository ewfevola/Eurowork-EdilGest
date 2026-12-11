// Fa funzionare l'app anche quando il campo è debole: tiene una copia dei file
// dell'app sul telefono. I dati (Supabase) non passano di qui.
// Quando modifichi l'app, aumenta il numero di VERSIONE: i telefoni scaricano la nuova.
const VERSIONE = 'cantiere-v16';
const FILE = ['./', './index.html', './app.css', './app.js', '../js/db.js', '../config.js', './manifest.webmanifest', './documenti-tipi.js', './lettura-documenti.js',
  './icone/icona-192.png', './icone/icona-512.png', './icone/apple-touch-icon.png'];

self.addEventListener('install', e => {
  // "reload": i file nuovi si prendono dal server, mai dalla copia vecchia del browser
  e.waitUntil(caches.open(VERSIONE).then(c => c.addAll(FILE.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(chiavi => Promise.all(chiavi.filter(k => k !== VERSIONE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// File dell'app: prima la rete (così prende gli aggiornamenti), se non c'è campo la copia salvata.
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== location.origin) return;
  e.respondWith(
    // "no-cache": chiede sempre al server se il file è cambiato (senza, il browser può tenere la copia vecchia fino a 10 minuti)
    // (per l'apertura della pagina la richiesta si rifà da capo: quella del browser non accetta opzioni)
    fetch(r.mode === 'navigate' ? new Request(r.url, { cache: 'no-cache', credentials: 'same-origin' }) : new Request(r, { cache: 'no-cache' })).then(risp => {
      if (risp.ok) { const copia = risp.clone(); caches.open(VERSIONE).then(c => c.put(r, copia)); }
      return risp;
    }).catch(() => caches.match(r, { ignoreSearch: true }).then(c => c || caches.match('./index.html')))
  );
});
