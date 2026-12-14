// EUROWORK – App di cantiere.
// Usa lo stesso database del gestionale EdilGest (tabelle cantieri, lavoratori,
// timbrature, ore_mezzi, giornale, documenti): quello che il capocantiere
// registra qui compare subito in ufficio, nelle sezioni Presenze, Rapportino dei lavori e Documenti.
(function () {
  'use strict';

  // ---------- Strumenti ----------
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const app = () => $('#app');

  const FUSO = 'Europe/Rome';
  // accesso completo (lo sceglie l'ufficio): senza, si vedono solo le cose caricate da sé (lo decide anche il database)
  const nomeUtente = id => (id && S.nomi[id]) || 'Un altro capocantiere';
  const completo = () => !!S.profilo && (S.profilo.ruolo === 'admin' || S.profilo.accesso_completo !== false);
  const VERSIONE_APP = 'cantiere-v18';   // uguale a VERSIONE in sw.js: quando cambi l'app, aumentale tutte e due
  const fmt = {
    oggi: () => new Intl.DateTimeFormat('en-CA', { timeZone: FUSO }).format(new Date()),
    piuGiorni(d, n) { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); },
    dataLunga: d => new Date(d + 'T12:00:00Z').toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }),
    data: d => new Date(d + 'T12:00:00Z').toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }),
    ora: v => new Date(v).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: FUSO }),
    ore: n => (Math.round((Number(n) || 0) * 100) / 100).toLocaleString('it-IT'),
    euro: n => (Number(n) || 0).toLocaleString('it-IT', { style: 'currency', currency: 'EUR' }),
    maiuscola: s => s.charAt(0).toUpperCase() + s.slice(1)
  };
  const leggiNumero = s => { const n = Number(String(s || '').trim().replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')); return isFinite(n) ? n : NaN; };
  const nomeSicuro = n => n.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '_').slice(-80);

  // Riduce le foto prima di caricarle (meno attesa con poco campo) e le salva SEMPRE in JPG:
  // anche le foto iPhone (HEIC), PNG o WebP diventano .jpg, così si aprono su ogni PC e nell'archivio.
  const IMMAGINE = /^image\/(jpeg|jpg|png|webp|heic|heif)$/i, EST_IMG = /\.(jpe?g|png|webp|heic|heif)$/i;
  async function comprimi(file, lato = 1800) {
    const img = IMMAGINE.test(file.type || '') || (!file.type && EST_IMG.test(file.name || ''));
    if (!img) return file;
    const jpg = /^image\/jpe?g$/i.test(file.type || '');
    try {
      const bmp = await createImageBitmap(file);
      const s = Math.min(1, lato / Math.max(bmp.width, bmp.height));
      if (jpg && s === 1 && file.size < 900e3) return file;
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);   // sfondo bianco per i PNG trasparenti
      x.drawImage(bmp, 0, 0, c.width, c.height);
      const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', .82));
      if (!blob) return file;
      if (jpg && blob.size >= file.size) return file;
      const base = (file.name || 'foto').replace(/\.[^.]*$/, '') || 'foto';
      return new File([blob], base + '.jpg', { type: 'image/jpeg' });
    } catch { return file; }
  }

  const memo = {
    leggi(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    scrivi(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch {} }
  };

  // ---------- Avvisi e finestre ----------
  function avviso(testo, { errore = false, annulla = null, durata } = {}) {
    const el = document.createElement('div');
    el.className = 'avviso' + (errore ? ' errore' : '');
    el.innerHTML = `<span>${esc(testo)}</span>${annulla ? '<button type="button">Annulla</button>' : ''}`;
    $('#avvisi').append(el);
    const via = () => el.remove();
    if (annulla) el.querySelector('button').onclick = () => { via(); annulla(); };
    setTimeout(via, durata || (annulla ? 7000 : errore ? 6000 : 3000));
  }
  const errore = e => avviso((e && e.message) || String(e), { errore: true });

  function foglio(html) {
    const velo = document.createElement('div');
    velo.className = 'velo';
    velo.innerHTML = `<div class="foglio" role="dialog" aria-modal="true">${html}</div>`;
    document.body.append(velo);
    const chiudi = () => velo.remove();
    velo.addEventListener('click', e => { if (e.target === velo) chiudi(); });
    const primo = velo.querySelector('button, input, select'); if (primo) primo.focus();
    return { el: velo.firstElementChild, chiudi };
  }
  function conferma(testo, si = 'Conferma') {
    return new Promise(ok => {
      const f = foglio(`<h2>${esc(testo)}</h2><button class="btn rosso grande" data-si>${esc(si)}</button><button class="btn vuoto grande" data-no>Annulla</button>`);
      $('[data-si]', f.el).onclick = () => { f.chiudi(); ok(true); };
      $('[data-no]', f.el).onclick = () => { f.chiudi(); ok(false); };
    });
  }

  // ---------- Icone ----------
  const svg = (d, n = 30) => `<svg width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICONE = {
    presenze: '<circle cx="9" cy="7" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 11-4.7"/><circle cx="17.5" cy="16.5" r="4"/><path d="M17.5 14.5v2l1.3 1.2"/>',
    mezzi: '<rect x="2" y="12" width="13" height="5" rx="1"/><path d="M5 12V8h5l2 4"/><path d="M15 14l4-6 3 1-2 5"/><circle cx="5" cy="19" r="1.6"/><circle cx="12" cy="19" r="1.6"/>',
    meteo: '<circle cx="8" cy="8" r="3"/><path d="M8 2v1.5M2 8h1.5M3.8 3.8l1 1M12.2 3.8l-1 1"/><path d="M7 20h10a4 4 0 0 0 0-8 5 5 0 0 0-9.6 1.5A3.3 3.3 0 0 0 7 20z"/>',
    lavorazioni: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/>',
    materiali: '<path d="M12 2l9 5v10l-9 5-9-5V7z"/><path d="M3 7l9 5 9-5"/><path d="M12 12v10"/>',
    foto: '<path d="M3 8a2 2 0 0 1 2-2h2.5l1.5-2h6l1.5 2H19a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="4"/>',
    documenti: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>',
    pasti: '<path d="M7 2v20"/><path d="M4 2v6a3 3 0 0 0 6 0V2"/><path d="M17 22V2c-2.6 1.4-4 4.2-4 8.5h4"/>',
    spese: '<path d="M6 2h12v20l-3-2-3 2-3-2-3 2z"/><path d="M9 7h6M9 11h6M9 15h3"/>',
    squadra: '<circle cx="8" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M2.5 20a5.5 5.5 0 0 1 11 0"/><path d="M14 20a4 4 0 0 1 7.5-2"/>',
    posizioni: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
    avanzamento: '<path d="M3 20h18"/><path d="M6 16v-5M11 16V8M16 16v-3M21 16V5"/>',
    dotazioni: '<path d="M12 3 5 6v5c0 4.4 3 8.4 7 10 4-1.6 7-5.6 7-10V6z"/><path d="m9 12 2 2 4-4"/>',
    caricadoc: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M12 18v-6M9 15l3-3 3 3"/>',
    note: '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>',
    cantiere: '<path d="M3 21h18"/><path d="M5 21v-4a7 7 0 0 1 14 0v4"/><path d="M12 10V7"/><path d="M9 7h6"/>',
    giu: '<path d="M6 9l6 6 6-6"/>',
    indietro: '<path d="M15 18l-6-6 6-6"/>',
    aggiorna: '<path d="M21 12a9 9 0 1 1-2.6-6.4L21 8"/><path d="M21 3v5h-5"/>'
  };

  const METEO = [['Sereno', '☀️'], ['Nuvoloso', '☁️'], ['Pioggia', '🌧️'], ['Vento forte', '💨'], ['Nebbia', '🌫️'], ['Neve', '❄️']];
  const CATEGORIE_DOC = ['DDT', 'Verbale', 'POS e sicurezza', 'Disegni', 'Certificati', 'Contratto', 'Corrispondenza', 'Altro'];
  const CAT_SPESE = 'Spese';
  const CAT_PASTI = 'Pasti';   // categoria dello scontrino di un pranzo o di una cena

  // ---------- Stato dell'app ----------
  const S = {
    profilo: null, cantieri: [], lavoratori: [], mezzi: [],
    squadre: [], docScad: [], gps: [], docPer: null,
    cantiereId: null, giorno: null,
    giornale: null, giornaliAltri: [], nomi: {}, timb: [], oreMezzi: [], docs: [],
    voci: [], registrazioni: [], inviate: [],
    dotazioni: [], mieSegnalazioni: [], verificheOggi: [], kit: [], dotMancante: false,
    offline: false
  };
  const cantiere = () => S.cantieri.find(c => c.id === S.cantiereId) || null;
  const oggi = () => fmt.oggi();
  const eOggi = () => S.giorno === oggi();
  const modificabile = () => S.giorno >= fmt.piuGiorni(oggi(), -3) && S.giorno <= oggi();
  const io = () => (S.profilo && S.profilo.id) || (db.utente && db.utente.id);

  // Legge dal database; se manca il campo usa l'ultima copia salvata sul telefono.
  async function conCopia(chiave, carica) {
    try {
      const v = await carica();
      memo.scrivi('copia:' + chiave, v);
      S.offline = false;
      return v;
    } catch (e) {
      if (e && e.codice === 'rete') {
        const v = memo.leggi('copia:' + chiave);
        if (v !== null) { S.offline = true; return v; }
      }
      throw e;
    }
  }

  // ---------- Avvio ----------
  async function avvio() {
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
    controllaVersione();
    // Quando si torna sull'app (era aperta in sottofondo) controlla di nuovo: i telefoni spesso non la riaprono da capo
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') controllaVersione(true); });
    window.addEventListener('online', () => { S.offline = false; aggiornaChip(); setTimeout(() => svuotaCoda(), 1500); });
    setInterval(() => { if (S.coda.length && navigator.onLine) svuotaCoda(); }, 45000);
    window.addEventListener('offline', aggiornaChip);
    window.addEventListener('hashchange', disegna);
    window.addEventListener('sessione-scaduta', () => accesso('La sessione è scaduta: accedi di nuovo.'));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden || !S.profilo) return;
      if (S.giorno && S.giorno < oggi() && memo.leggi('giorno-auto', true)) S.giorno = oggi();
      ricarica(false);
    });
    setInterval(async () => {
      if (document.hidden || !S.profilo || location.hash || $('.velo')) return;
      try { await caricaElenchi(); await Promise.all([caricaGiornata(), caricaSquadre(), caricaDotazioni().catch(() => {})]); if (!location.hash && !$('.velo')) home(); } catch {}
    }, 15000);
    window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); S.installa = e; if (!S.profilo) aggiornaInstalla(); else if (!location.hash) disegna(); });
    window.addEventListener('appinstalled', () => { S.installa = null; aggiornaInstalla(); avviso('App installata: la trovi tra le app del telefono'); });

    if (!db.configurato) { app().innerHTML = '<div class="accesso"><form><h1>App non configurata</h1><p>Inserisci indirizzo e chiave di Supabase nel file config.js.</p></form></div>'; return; }
    if (!db.collegato) return accesso();
    entra();
  }

  // ---------- invito a installare l'app (anche prima di entrare) ----------
  function comeInstallare() {
    const ua = navigator.userAgent || '';
    if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) return null;           // è già l'app installata
    if (/FBAN|FBAV|Instagram|WhatsApp|Line\/|Telegram|; wv\)/i.test(ua)) return 'interno';              // browser dentro WhatsApp & co.
    if (S.installa) return 'pulsante';                                                                   // Chrome, Edge, Samsung…
    if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
    if (/Android/i.test(ua)) return 'android';
    return null;
  }
  function aggiornaInstalla() {
    const box = $('#installa-accesso'); if (!box) return;
    const modo = comeInstallare(), ios = /iPhone|iPad|iPod/i.test(navigator.userAgent) && !/CriOS|FxiOS|EdgiOS/i.test(navigator.userAgent);
    const testi = {
      pulsante: '<b>Installa l\'app sul telefono</b><span>Si apre con un tocco dall\'icona, a schermo intero, come le altre app.</span><button type="button" class="btn rosso" id="b-installa-acc">Installa l\'app</button>',
      ios: `<b>Installa l'app sull'iPhone</b><span>${ios ? 'Tocca <b>Condividi</b> <span class="ico-cond">⬆︎</span> in basso, poi <b>Aggiungi alla schermata Home</b> e <b>Aggiungi</b>.' : 'Apri questa pagina con <b>Safari</b>, poi tocca <b>Condividi</b> ⬆︎ → <b>Aggiungi alla schermata Home</b>.'}</span>`,
      android: '<b>Installa l\'app sul telefono</b><span>Tocca il menu <b>⋮</b> del browser in alto a destra, poi <b>Installa app</b> (o <b>Aggiungi a schermata Home</b>).</span>',
      interno: '<b>Apri l\'app nel browser</b><span>Sei dentro WhatsApp (o un\'altra app): tocca <b>⋮</b> o <b>…</b> e scegli <b>Apri in Chrome</b> / <b>Apri in Safari</b>, così puoi installarla.</span>'
    };
    box.innerHTML = modo ? `<div class="installa-acc">${testi[modo]}</div>` : '';
    const b = $('#b-installa-acc');
    if (b) b.onclick = async () => { const ev = S.installa; if (!ev) return; ev.prompt(); await ev.userChoice.catch(() => {}); S.installa = null; aggiornaInstalla(); };
  }

  function accesso(messaggio) {
    S.profilo = null;
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
    app().innerHTML = `<div class="accesso"><form id="f-accesso" novalidate>
        <div class="marchio"><i>E</i>EUROWORK</div>
        <h1>App di cantiere</h1>
        <p>Accedi con lo stesso account del gestionale EdilGest.</p>
        ${messaggio ? `<p style="color:#FFD38A">${esc(messaggio)}</p>` : ''}
        <div class="campo"><label for="a-email">Email</label><input id="a-email" type="email" autocomplete="username" inputmode="email" required></div>
        <div class="campo"><label for="a-pw">Password</label><input id="a-pw" type="password" autocomplete="current-password" required></div>
        <button class="btn rosso grande" type="submit">Accedi</button>
        <p class="nota" style="color:#9A9A9A">Non hai un account? Chiedilo all'ufficio: viene creato e attivato dal gestionale.</p>
        <div id="installa-accesso"></div>
      </form></div>`;
    aggiornaInstalla();
    $('#f-accesso').addEventListener('submit', async e => {
      e.preventDefault();
      const b = $('button[type=submit]', e.target);
      const email = $('#a-email').value.trim(), pw = $('#a-pw').value;
      if (!email || !pw) return avviso('Scrivi email e password.', { errore: true });
      b.disabled = true; b.textContent = 'Accesso…';
      try { await db.accedi(email, pw); entra(); }
      catch (err) { errore(err); b.disabled = false; b.textContent = 'Accedi'; }
    });
  }

  async function entra() {
    app().innerHTML = '<div class="caricamento">Caricamento dei cantieri…</div>';
    try {
      const [p] = await conCopia('profilo', () => db.lista('profili', { eq: { id: db.utente.id }, limite: 1 }));
      if (!p || !p.attivo) {
        app().innerHTML = `<div class="accesso"><form><div class="marchio"><i>E</i>EUROWORK</div><h1>Accesso non abilitato</h1>
          <p>Il tuo account non è abilitato all'App Cantiere. Chiedi all'ufficio di mettere la spunta "App Cantiere" sul tuo account (gestionale, sezione Utenti).</p>
          <button class="btn vuoto grande" type="button" id="b-esci">Esci</button></form></div>`;
        $('#b-esci').onclick = async () => { await db.esci(); accesso(); };
        return;
      }
      S.profilo = p;
      await caricaElenchi();
      await caricaSquadre();
      const salvato = Number(memo.leggi('cantiere'));
      S.cantiereId = (S.cantieri.find(c => c.id === salvato) || S.cantieri[0] || {}).id || null;
      S.giorno = oggi();
      await caricaGiornata();
      await caricaDotazioni().catch(() => {});
      await aggiornaCoda().catch(() => {});
      disegna();
      setTimeout(() => svuotaCoda(), 2000);
    } catch (e) {
      if (e && e.codice === 'sessione') return;
      app().innerHTML = `<div class="accesso"><form><h1>Impossibile caricare</h1><p>${esc(e.message || e)}</p>
        <button class="btn rosso grande" type="button" id="b-riprova">Riprova</button><button class="btn vuoto grande" type="button" id="b-esci">Esci</button></form></div>`;
      $('#b-riprova').onclick = entra;
      $('#b-esci').onclick = async () => { await db.esci(); accesso(); };
    }
  }

  // Cantieri aperti, dipendenti e mezzi (li manda il gestionale dell'ufficio: si ricaricano a ogni aggiornamento)
  async function caricaElenchi() {
    const p = S.profilo;
    const [cantieri, lavoratori, mezzi] = await Promise.all([
      conCopia('cantieri', () => db.lista('cantieri', { sel: 'id,codice,nome,comune,indirizzo,responsabile_id,stato', eq: { stato: 'aperto' }, ordina: 'nome' })),
      conCopia('lavoratori', () => db.lista('lavoratori_base', { eq: { attivo: true }, ordina: 'cognome,nome' })),
      conCopia('mezzi', () => db.lista('mezzi_base', { eq: { attivo: true }, ordina: 'nome' }))
    ]);
    // I cantieri di cui sono responsabile vengono per primi.
    S.cantieri = [...cantieri].sort((a, b) => (b.responsabile_id === p.id) - (a.responsabile_id === p.id) || a.nome.localeCompare(b.nome));
    S.lavoratori = lavoratori; S.mezzi = mezzi;
    if (!S.cantieri.some(c => c.id === S.cantiereId)) {
      const salvato = Number(memo.leggi('cantiere'));
      S.cantiereId = (S.cantieri.find(c => c.id === salvato) || S.cantieri[0] || {}).id || null;
    }
  }

  // Squadre, scadenze dei documenti e posizione dei mezzi: le manda il gestionale dell'ufficio.
  const facoltativo = (k, f) => conCopia(k, f).catch(e => { if (e && e.codice === 'sessione') throw e; return memo.leggi('copia:' + k) || []; });
  async function caricaSquadre() {
    const [sq, dc] = await Promise.all([
      facoltativo('squadre', () => db.lista('squadre_cantiere', { sel: 'cantiere_id,lavoratore_id,caposquadra' })),
      facoltativo('docscad', () => db.lista('documenti_scadenze', { sel: 'lavoratore_id,tipo,rilasciato_il,scadenza' }))
    ]);
    S.squadre = sq; S.docScad = dc;
  }

  // Dati della giornata scelta, per il cantiere scelto.
  async function caricaGiornata() {
    if (!S.cantiereId) { S.giornale = null; S.timb = []; S.oreMezzi = []; S.docs = []; return; }
    const c = S.cantiereId, g = S.giorno, k = `${c}:${g}`;
    const [gior, timb, ore, docs] = await Promise.all([
      conCopia('giornale:' + k, () => db.lista('giornale', { eq: { cantiere_id: c, giorno: g }, ordina: 'id' })),
      conCopia('timb:' + g, () => db.lista('v_timbrature', { eq: { giorno: g, annullata: false }, ordina: 'ora' })),
      conCopia('ore:' + k, () => db.lista('ore_mezzi', { eq: { cantiere_id: c, giorno: g }, ordina: 'id' })),
      conCopia('docs:' + k, () => db.lista('documenti', { eq: { cantiere_id: c, giorno: g }, ordina: 'creato_il' }))
    ]);
    // il rapportino è di ciascuno: si scrive il proprio; chi ha l'accesso completo vede anche quelli degli altri
    const mio = gior.find(x => x.compilato_da === io()) || null;
    S.giornale = mio || null; S.giornaliAltri = gior.filter(x => x !== mio); S.timb = timb;
    const ignoti = [...new Set(S.giornaliAltri.map(x => x.compilato_da).filter(x => x && !S.nomi[x]))];
    if (ignoti.length) { try { for (const r of await db.rpc('app_nomi', { p_ids: ignoti }) || []) S.nomi[r.id] = r.nome; } catch {} } S.oreMezzi = ore; S.docs = docs;
    // pranzi e cene segnati da me in questo cantiere e giorno (se nel cloud manca la tabella: nessuno)
    S.pasti = await facoltativo('pasti:' + k, () => db.lista('app_pasti', { sel: 'id,giorno,tipo,importo,pagata_da,note,foto_documento_id,creato_il', eq: completo() ? { cantiere_id: c, giorno: g } : { cantiere_id: c, giorno: g, creato_da: io() }, ordina: 'id' })).catch(() => []);
    await caricaAvanzamento();
  }
  // Voci del preventivo da eseguire in questo cantiere: SOLO descrizioni e quantità (nessun prezzo arriva al telefono).
  async function caricaAvanzamento() {
    const c = S.cantiereId;
    // se nel cloud manca ancora l'aggiornamento (colonne o tabella nuove) si legge come prima
    const nuovo = e => /42703|42P01|PGRST20|does not exist|Could not find|schema cache/i.test(`${e && e.codice} ${e && e.message}`);
    const REG = 'id,voce_id,giorno,quantita,tipo,stato,origine,nota,annullata,chi,creato_il';
    const [voci, reg, mie, mod] = await Promise.all([
      facoltativo('voci:' + c, () => db.lista('app_voci_cantiere', { sel: 'id,cantiere_id,ordine,codice,descrizione,um,quantita_prevista,quantita_eseguita,quantita_in_attesa', eq: { cantiere_id: c }, ordina: 'ordine' })),
      facoltativo('reg:' + c, () => db.lista('app_registrazioni', { sel: REG + ',app_id,motivo,chiusa,esito_modifica', eq: { cantiere_id: c }, ordina: 'creato_il.desc', limite: 300 })
        .catch(e => nuovo(e) ? db.lista('app_registrazioni', { sel: REG, eq: { cantiere_id: c }, ordina: 'creato_il.desc', limite: 300 }) : Promise.reject(e))),
      facoltativo('inv:' + c, () => db.lista('app_avanzamenti', { sel: 'id,voce_id,giorno,quantita,nota,creato_il,registrato_da', eq: { cantiere_id: c }, ordina: 'id.desc', limite: 300 })),
      facoltativo('mod:' + c, () => db.lista('app_avanzamenti_modifiche', { sel: 'id,avanzamento_id,app_id,azione,quantita,creato_il', eq: { chiesto_da: io() }, ordina: 'id.desc', limite: 300 })
        .catch(e => { if (nuovo(e)) { S.modificheMancanti = true; return []; } throw e; }))
    ]);
    const arrivate = new Set(reg.map(r => r.id));
    S.voci = voci; S.registrazioni = reg; S.inviate = mie.filter(r => !arrivate.has(r.id));
    S.mieApp = new Set(mie.filter(r => r.registrato_da === io()).map(r => r.id));   // le registrazioni fatte da me (numero dell'app)
    S.modifiche = mod;
  }
  // Dotazioni (DPI, abbigliamento, attrezzi): cosa ha ognuno (SOLO nomi, quantità e stato), le mie segnalazioni, le verifiche di oggi
  async function caricaDotazioni() {
    const c = S.cantiereId;
    // se nel cloud mancano le tabelle delle dotazioni (script Supabase non ancora incollato) lo si dice chiaramente
    const manca = e => /PGRST20|Could not find|does not exist|schema cache|404/i.test(`${e && e.codice} ${e && e.message}`);
    S.dotMancante = false;
    S.kit = await conCopia('kit', () => db.lista('app_kit', { sel: 'id,nome,descrizione,contenuto', ordina: 'nome' })).catch(e => { if (e && e.codice === 'sessione') throw e; if (manca(e)) S.dotMancante = true; return memo.leggi('copia:kit') || []; });
    const [dot, mie, ver] = await Promise.all([
      facoltativo('dotazioni', () => db.lista('app_dotazioni', { sel: 'id,lavoratore_id,articolo_id,articolo,um,quantita,stato,kit,data_consegna', ordina: 'articolo' })),
      facoltativo('dot-mie', () => db.lista('app_dotazioni_segnalazioni', { sel: 'id,lavoratore_id,articolo_id,tipo,quantita,stato,esito_note,creato_il', eq: { creato_da: io() }, ordina: 'id.desc', limite: 40 })),
      c ? facoltativo('dot-ver:' + c, () => db.lista('app_dotazioni_verifiche', { sel: 'id,lavoratore_id,eseguita_il', eq: { cantiere_id: c }, gte: { eseguita_il: new Date(Date.now() - 86400e3).toISOString() } })) : []
    ]);
    S.dotazioni = dot; S.mieSegnalazioni = mie; S.verificheOggi = ver.filter(v => fmt.oggi() === new Date(v.eseguita_il).toLocaleDateString('sv-SE', { timeZone: FUSO }));
  }
  async function ricarica(avvisa = true) {
    try { await caricaElenchi(); await Promise.all([caricaGiornata(), caricaSquadre(), caricaDotazioni().catch(() => {})]); disegna(); if (avvisa) avviso(S.offline ? 'Senza rete: mostro gli ultimi dati salvati' : 'Dati aggiornati'); }
    catch (e) { errore(e); }
  }

  // ---------- Squadra e documenti ----------
  const inSquadra = id => S.squadre.some(q => q.cantiere_id === S.cantiereId && q.lavoratore_id === id);
  const squadraQui = () => S.lavoratori.filter(l => inSquadra(l.id));
  const capo = id => S.squadre.some(q => q.cantiere_id === S.cantiereId && q.lavoratore_id === id && q.caposquadra);
  const giorniA = d => Math.round((new Date(d + 'T12:00:00Z') - new Date(oggi() + 'T12:00:00Z')) / 864e5);
  // per ogni tipo vale l'ultimo documento caricato
  function documentiDi(id) {
    const per = new Map();
    for (const d of S.docScad) if (d.lavoratore_id === id) {
      const k = d.scadenza || d.rilasciato_il || '', v = per.get(d.tipo);
      if (!v || k > (v.scadenza || v.rilasciato_il || '')) per.set(d.tipo, d);
    }
    const lista = [...per.values()].filter(d => d.scadenza).map(d => ({ tipo: d.tipo, scadenza: d.scadenza, giorni: giorniA(d.scadenza) }));
    return { scaduti: lista.filter(d => d.giorni < 0), presto: lista.filter(d => d.giorni >= 0 && d.giorni <= 30), tutti: [...per.values()] };
  }
  const nomiDoc = a => a.map(d => d.tipo).join(', ');
  function badgeDoc(id) {
    const d = documentiDi(id);
    if (d.scaduti.length) return `<span class="stato scaduto">⚠ Scaduto: ${esc(nomiDoc(d.scaduti))}</span>`;
    if (d.presto.length) return `<span class="stato attenzione">Scade presto: ${esc(d.presto.map(x => `${x.tipo} (${fmt.data(x.scadenza)})`).join(', '))}</span>`;
    return '';
  }

  // ---------- Calcoli ----------
  const ultima = id => { const s = S.timb.filter(t => t.lavoratore_id === id); return s[s.length - 1] || null; };
  const dentroQui = () => S.lavoratori.filter(l => { const u = ultima(l.id); return u && u.tipo === 'entrata' && u.cantiere_id === S.cantiereId; });
  const timbQui = () => S.timb.filter(t => t.cantiere_id === S.cantiereId);
  const persone = () => new Set(timbQui().map(t => t.lavoratore_id)).size;
  const foto = () => S.docs.filter(d => d.categoria === 'Foto');
  const spese = () => S.docs.filter(d => d.categoria === CAT_SPESE);
  const altriDoc = () => S.docs.filter(d => d.categoria !== 'Foto' && d.categoria !== CAT_SPESE && d.categoria !== CAT_PASTI);
  const PAGATORI = ['Raffaele', 'Paolo', 'Ferdinando'];
  const importoSpesa = d => { const m = /€\s*([\d.,]+)/.exec(d.titolo || ''); return m ? leggiNumero(m[1]) || 0 : 0; };
  const gv = campo => (S.giornale && S.giornale[campo]) || '';
  function turni() {
    const per = {};
    for (const t of timbQui()) (per[t.lavoratore_id] = per[t.lavoratore_id] || []).push(t);
    const out = [];
    for (const lista of Object.values(per)) {
      let aperta = null;
      for (const t of lista) {
        if (t.tipo === 'entrata') { if (aperta) out.push({ t: aperta, e: aperta.ora_locale }); aperta = t; }
        else { out.push({ t: aperta || t, e: aperta ? aperta.ora_locale : null, u: t.ora_locale, ore: aperta ? (new Date(t.ora) - new Date(aperta.ora)) / 36e5 : null }); aperta = null; }
      }
      if (aperta) out.push({ t: aperta, e: aperta.ora_locale, inCorso: true });
    }
    return out.map(x => ({ nome: `${x.t.cognome} ${x.t.nome}`, entrata: x.e, uscita: x.u, ore: x.ore, inCorso: x.inCorso }))
      .sort((a, b) => a.nome.localeCompare(b.nome));
  }

  // ---------- Moduli della home ----------
  const MODULI = [
    { k: 'presenze', t: 'Presenze', s: () => { const n = persone(); return n ? { ok: true, x: `${n} ${n === 1 ? 'persona' : 'persone'} · ${dentroQui().length} dentro` } : { x: eOggi() ? 'Timbra entrate e uscite' : 'Nessuna' }; } },
    { k: 'mezzi', t: 'Mezzi', s: () => { const h = S.oreMezzi.reduce((a, o) => a + Number(o.ore), 0); return S.oreMezzi.length ? { ok: true, x: `${fmt.ore(h)} ore` } : { x: 'Ore di lavoro' }; } },
    { k: 'meteo', t: 'Meteo', s: () => gv('meteo') ? { ok: true, x: gv('meteo') } : { x: 'Da indicare' } },
    { k: 'avanzamento', t: 'Lavorazioni eseguite', s: () => { const n = S.registrazioni.filter(r => r.giorno === S.giorno && !r.annullata).length + S.inviate.filter(r => r.giorno === S.giorno).length; return n ? { ok: true, x: `${n} ${n === 1 ? 'registrazione' : 'registrazioni'}` } : { x: S.voci.length ? 'Pali, metri, pezzi…' : 'Nessuna voce' }; } },
    { k: 'materiali', t: 'Materiali e attrezzature', s: () => gv('materiali') ? { ok: true, x: 'Compilati' } : { x: 'Arrivati o usati' } },
    { k: 'foto', t: 'Foto', s: () => foto().length ? { ok: true, x: `${foto().length} foto` } : { x: 'Del cantiere' } },
    { k: 'documenti', t: 'DDT e documenti', s: () => altriDoc().length ? { ok: true, x: `${altriDoc().length} file` } : { x: 'Bolle, verbali' } },
    { k: 'spese', t: 'Spese', s: () => spese().length ? { ok: true, x: fmt.euro(spese().reduce((a, d) => a + importoSpesa(d), 0)) } : { x: 'Scontrini' } },
    { k: 'pasti', t: 'Pranzi e cene', extra: true, s: () => { const l = pastiOggi(); return l.length ? { ok: true, x: `${l.length} · ${fmt.euro(l.reduce((a, x) => a + Number(x.importo || 0), 0))}` } : { x: 'Importo e scontrino' }; } },
    { k: 'lavorazioni', t: 'Lavorazioni extra', s: () => gv('lavorazioni') ? { ok: true, x: 'Compilate' } : { x: 'Fuori preventivo' } },
    { k: 'note', t: 'Note e problemi', s: () => gv('note') ? { ok: true, x: 'Scritte' } : { x: 'Visite, guasti' } }
  ];

  const ALTRI = [
    { k: 'squadra', t: 'Squadra e documenti', s: () => { const sq = squadraQui(), n = sq.filter(l => documentiDi(l.id).scaduti.length).length; return n ? { allarme: true, x: `${n} con documenti scaduti` } : { x: sq.length ? `${sq.length} ${sq.length === 1 ? 'persona' : 'persone'}` : 'Chi lavora qui' }; } },
    { k: 'posizioni', t: 'Dove sono i mezzi', s: () => ({ x: 'Posizione GPS' }) },
    { k: 'caricadoc', t: 'Documento dipendente', s: () => ({ x: 'Foto, letta da sola' }) },
    { k: 'dotazioni', t: 'Dotazioni (DPI)', s: () => { const da = daVerificareOggi().length, e = S.mieSegnalazioni.filter(x => x.stato !== 'da_verificare' && !memo.leggi('esito-visto:' + x.id)).length;
      return e ? { allarme: true, x: `${e} ${e === 1 ? 'risposta' : 'risposte'} dall'ufficio` } : { x: da ? `${da} da verificare oggi` : 'Verifica e segnala' }; } }
  ];

  function disegna() {
    if (!S.profilo) return;
    const r = location.hash.slice(1);
    if (!S.cantiereId && r) { history.replaceState(null, '', location.pathname); return home(); }
    (PAGINE[r] || home)();
    window.scrollTo(0, 0);
  }

  function aggiornaChip() {
    const ch = $('#chip-rete'); if (!ch) return;
    const off = !navigator.onLine || S.offline;
    const n = (S.coda || []).length;
    ch.className = 'chip-rete' + (off ? ' spento' : '') + (n ? ' con-coda' : '');
    ch.textContent = n ? `Da inviare (${n})` : off ? 'Senza rete' : 'Collegato';
    ch.setAttribute('role', 'button'); ch.tabIndex = 0;
    ch.onclick = () => { location.hash = 'coda'; };
  }

  function home() {
    const c = cantiere(), p = S.profilo;
    const nome = (p.nome || '').split(' ')[0];
    const iniziali = (p.nome || p.email || '?').split(/[\s@.]+/).filter(Boolean).slice(0, 2).map(x => x[0].toUpperCase()).join('');
    const ora = new Date().toLocaleString('it-IT', { hour: 'numeric', hour12: false, timeZone: FUSO });
    const saluto = Number(ora) < 13 ? 'Buongiorno' : Number(ora) < 18 ? 'Buon pomeriggio' : 'Buonasera';
    const fatti = MODULI.filter(m => !m.extra && m.s().ok).length, quanti = MODULI.filter(m => !m.extra).length;   // i pasti non contano: non sempre ci sono
    const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
    const mostraInstalla = !standalone && !memo.leggi('installa-chiuso') && (S.installa || ios);

    app().innerHTML = `
      <header class="testa">
        <div class="testa-riga">
          <div class="marchio"><i>E</i>EUROWORK</div>
          <div style="display:flex;gap:8px;align-items:center">
            <span id="chip-rete" class="chip-rete">Collegato</span>
            <button class="tondo pieno" id="b-profilo" aria-label="Profilo e uscita">${esc(iniziali)}</button>
          </div>
        </div>
        <div class="saluto">
          <div><small>${saluto}${nome ? ', ' + esc(nome) : ''}</small>
            <button id="b-giorno" aria-label="Cambia giorno">${esc(fmt.maiuscola(fmt.dataLunga(S.giorno)))} ${svg(ICONE.giu, 20)}</button></div>
        </div>
      </header>
      <main class="contenuto">
        ${c ? `<button class="scheda-cantiere" id="b-cantiere" aria-label="Cambia cantiere">
          <span class="icona-tonda">${svg(ICONE.cantiere, 24)}</span>
          <span class="testi"><span class="etichetta">Cantiere${S.cantieri.length > 1 ? ' · tocca per cambiare' : ''}</span><b>${esc(c.nome)}</b>
            <span class="sotto">${esc([c.codice, c.comune].filter(Boolean).join(' · ') || ' ')}</span></span>
          ${S.cantieri.length > 1 ? svg(ICONE.giu, 20) : ''}</button>` :
          `<button class="scheda-cantiere" id="b-cantiere"><span class="testi"><b>Nessun cantiere aperto</b><span class="sotto">Tocca qui per proporne uno nuovo all'ufficio.</span></span></button>`}
        ${S.coda.length ? `<div class="banner banner-coda"><span>⏳ <b>${S.coda.length}</b> ${S.coda.length === 1 ? 'cosa registrata' : 'cose registrate'} senza rete ${S.coda.length === 1 ? 'è' : 'sono'} sul telefono: ${S.coda.length === 1 ? 'parte' : 'partono'} da sole appena c'è campo.</span><button data-vai="coda">Vedi</button></div>` : ''}
        ${S.giorno !== oggi() ? `<div class="banner">Stai compilando la giornata di ${esc(fmt.dataLunga(S.giorno))}.<button id="b-torna-oggi">Torna a oggi</button></div>` : ''}
        ${mostraInstalla ? `<div class="banner"><span>${S.installa ? 'Installa l\'app sul telefono per aprirla con un tocco.' : 'Per installarla: tocca <b>Condividi</b> e poi <b>Aggiungi alla schermata Home</b>.'}</span>
          ${S.installa ? '<button id="b-installa">Installa</button>' : ''}<button id="b-chiudi-installa" aria-label="Chiudi">✕</button></div>` : ''}
        ${c ? `<div class="titoletto"><h2>Rapportino del giorno</h2><span class="nota">${fatti} di ${quanti} compilati</span></div>
        <div class="griglia">${MODULI.map(m => { const s = m.s(); return `<button class="tassello ${s.ok ? 'fatto' : ''}" data-vai="${m.k}">
          ${svg(ICONE[m.k])}<b>${esc(m.t)}</b><small>${esc(s.x)}</small></button>`; }).join('')}</div>
        <div class="titoletto"><h2>Squadra e mezzi</h2></div>
        <div class="griglia">${ALTRI.map(m => { const s = m.s(); return `<button class="tassello ${s.allarme ? 'allarme' : ''}" data-vai="${m.k}">
          ${svg(ICONE[m.k])}<b>${esc(m.t)}</b><small>${esc(s.x)}</small></button>`; }).join('')}</div>
        <div class="azioni-home">
          <button class="btn rosso grande" data-vai="riepilogo">Riepilogo e invio all'ufficio</button>
          <button class="btn vuoto grande" id="b-aggiorna">${svg(ICONE.aggiorna, 20)} Aggiorna i dati</button>
        </div>
        <p class="firma-nota">✍ Tutto quello che invii arriva in ufficio firmato con il tuo nome: <b>${esc(p.nome || p.email)}</b>. Non usare l'account di un altro.</p>` : ''}
      </main>`;
    aggiornaChip();
    $$('[data-vai]').forEach(b => b.onclick = () => { location.hash = b.dataset.vai; });
    $('#b-profilo').onclick = profilo;
    $('#b-giorno').onclick = sceltaGiorno;
    const bc = $('#b-cantiere'); if (bc) bc.onclick = sceltaCantiere;
    const ba = $('#b-aggiorna'); if (ba) ba.onclick = () => ricarica();
    const bo = $('#b-torna-oggi'); if (bo) bo.onclick = () => cambiaGiorno(oggi());
    const bi = $('#b-installa'); if (bi) bi.onclick = async () => { S.installa.prompt(); await S.installa.userChoice.catch(() => {}); S.installa = null; home(); };
    const bci = $('#b-chiudi-installa'); if (bci) bci.onclick = () => { memo.scrivi('installa-chiuso', true); home(); };
  }

  function sceltaCantiere() {
    const f = foglio(`<h2>Scegli il cantiere</h2>${S.cantieri.map(c => `<button class="opzione ${c.id === S.cantiereId ? 'attiva' : ''}" data-id="${c.id}">
      <b>${esc(c.nome)}</b><small>${esc([c.codice, c.comune, c.responsabile_id === S.profilo.id ? 'sei il responsabile' : ''].filter(Boolean).join(' · '))}</small></button>`).join('')}
      <button class="btn vuoto grande" type="button" id="b-proponi">＋ Proponi un nuovo cantiere</button>
      <div id="mie-proposte"></div>`);
    $$('[data-id]', f.el).forEach(b => b.onclick = async () => {
      f.chiudi();
      S.cantiereId = Number(b.dataset.id); memo.scrivi('cantiere', S.cantiereId);
      await ricarica(false);
    });
    $('#b-proponi', f.el).onclick = () => { f.chiudi(); proponiCantiere(); };
    mieProposte($('#mie-proposte', f.el));
  }

  // ---------- nuovo cantiere proposto dal cantiere: lo approva l'ufficio nel gestionale ----------
  const STATO_PROP = { in_attesa: ['In attesa dell\'ufficio', 'giallo'], approvato: ['Approvato', 'verde'], rifiutato: ['Rifiutato', 'rosso'] };
  async function mieProposte(box) {
    if (!box) return;
    let l = [];
    try { l = await db.lista('app_cantieri_proposti', { eq: { proposto_da: io() }, ordina: 'creato_il.desc', limite: 10 }); } catch { return; }
    if (!l.length) return;
    box.innerHTML = `<h3 class="prop-tit">Le tue proposte</h3><ul class="lista prop-lista">${l.map(p => { const [t, col] = STATO_PROP[p.stato] || [p.stato, 'giallo'];
      return `<li><div class="chi"><b>${esc(p.nome)}</b><small>${esc(fmt.dataLunga(String(p.creato_il).slice(0, 10)))}${p.stato === 'rifiutato' && p.motivo ? ' · motivo: ' + esc(p.motivo) : ''}${p.stato === 'approvato' ? ' · lo trovi nell\'elenco dei cantieri' : ''}</small></div><span class="prop-stato ${col}">${esc(t)}</span></li>`; }).join('')}</ul>`;
  }
  function proponiCantiere() {
    let pos = null;
    const f = foglio(`<h2>Proponi un nuovo cantiere</h2>
      <p class="nota">L'ufficio lo controlla e lo approva: finché non è approvato non si possono registrare presenze o rapportini.</p>
      <form id="f-prop" novalidate>
        <div class="campo"><label for="pr-nome">Nome del cantiere *</label><input id="pr-nome" required maxlength="200" placeholder="es. Barriere SS 113 km 12"></div>
        <div class="campo"><label for="pr-comune">Comune</label><input id="pr-comune" maxlength="120"></div>
        <div class="campo"><label for="pr-ind">Indirizzo o località</label><input id="pr-ind" maxlength="300"></div>
        <div class="campo"><label for="pr-cli">Cliente / committente (se lo sai)</label><input id="pr-cli" maxlength="200"></div>
        <div class="campo"><label for="pr-note">Note per l'ufficio</label><textarea id="pr-note" rows="3" maxlength="1000" placeholder="Lavori da fare, chi l'ha chiesto, quando si inizia…"></textarea></div>
        <button class="btn vuoto grande" type="button" id="pr-gps">📍 Aggiungi la mia posizione</button>
        <p class="nota" id="pr-pos" hidden></p>
        <button class="btn rosso grande" type="submit">Manda all'ufficio</button>
        <button class="btn vuoto grande" type="button" data-no>Annulla</button>
      </form>`);
    $('[data-no]', f.el).onclick = f.chiudi;
    $('#pr-gps', f.el).onclick = e => {
      const b = e.currentTarget, out = $('#pr-pos', f.el);
      if (!navigator.geolocation) return errore(new Error('Questo telefono non dà la posizione'));
      b.disabled = true; b.textContent = 'Cerco la posizione…';
      navigator.geolocation.getCurrentPosition(p => {
        pos = { lat: p.coords.latitude, lng: p.coords.longitude };
        out.hidden = false; out.textContent = `Posizione aggiunta (precisione circa ${Math.round(p.coords.accuracy)} m).`;
        b.textContent = '📍 Posizione aggiunta'; b.disabled = false;
      }, err => { b.disabled = false; b.textContent = '📍 Aggiungi la mia posizione'; errore(new Error(err.code === 1 ? 'Permesso della posizione negato: puoi mandare la proposta anche senza' : 'Posizione non trovata: riprova all\'aperto o manda senza')); },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
    };
    $('#f-prop', f.el).onsubmit = async e => {
      e.preventDefault();
      const v = id => $(id, f.el).value.trim(), nome = v('#pr-nome');
      if (nome.length < 2) { $('#pr-nome', f.el).focus(); return errore(new Error('Scrivi il nome del cantiere')); }
      const b = $('[type=submit]', f.el); b.disabled = true; b.textContent = 'Invio…';
      try {
        await db.inserisci('app_cantieri_proposti', { nome, comune: v('#pr-comune'), indirizzo: v('#pr-ind'), cliente: v('#pr-cli'), note: v('#pr-note'),
          lat: pos ? pos.lat : null, lng: pos ? pos.lng : null, proposto_da: io(), proposto_da_nome: (S.profilo && (S.profilo.nome || S.profilo.email)) || '' });
        f.chiudi(); avviso('Proposta mandata all\'ufficio: quando la approvano il cantiere compare qui');
      } catch (x) {
        b.disabled = false; b.textContent = 'Manda all\'ufficio';
        errore(/fetch|network|rete/i.test(x.message || '') ? new Error('Serve internet per proporre un cantiere: riprova quando c\'è campo') : x);
      }
    };
  }

  function sceltaGiorno() {
    const g = [0, -1, -2, -3].map(n => fmt.piuGiorni(oggi(), n));
    const nomi = ['Oggi', 'Ieri', '2 giorni fa', '3 giorni fa'];
    const f = foglio(`<h2>Quale giornata compili?</h2><p class="nota">Puoi completare il rapportino fino a 3 giorni indietro. Le presenze si timbrano solo nel giorno stesso.</p>
      ${g.map((d, i) => `<button class="opzione ${d === S.giorno ? 'attiva' : ''}" data-g="${d}"><b>${nomi[i]}</b><small>${esc(fmt.maiuscola(fmt.dataLunga(d)))}</small></button>`).join('')}`);
    $$('[data-g]', f.el).forEach(b => b.onclick = () => { f.chiudi(); cambiaGiorno(b.dataset.g); });
  }
  async function cambiaGiorno(g) { S.giorno = g; memo.scrivi('giorno-auto', g === oggi()); await ricarica(false); }

  // L'app controlla da sola se sul server c'è una versione più nuova: se sì la scarica e si riapre (una volta sola).
  // Così anche i telefoni con l'app "installata" (che a volte tengono la copia vecchia) si aggiornano.
  let ultimoControllo = 0;
  async function controllaVersione(alRitorno) {
    try {
      if (!navigator.onLine) return;
      if (alRitorno) { if (Date.now() - ultimoControllo < 60000) return; ultimoControllo = Date.now(); }   // al massimo una volta al minuto
      const t = await (await fetch('./sw.js?c=' + Date.now(), { cache: 'no-store' })).text();
      const v = (/VERSIONE\s*=\s*'([^']+)'/.exec(t) || [])[1];
      if (!v || v === VERSIONE_APP) { sessionStorage.removeItem('aggiornata-a'); return; }
      if (sessionStorage.getItem('aggiornata-a') === v) return;       // già provato in questa apertura: niente giri
      const r = await navigator.serviceWorker.getRegistration(); if (r) await r.update();
      // Se si sta compilando qualcosa non si ricarica di colpo: compare una striscia da toccare
      const occupato = alRitorno && (location.hash || document.querySelector('.foglio'));
      if (occupato) {
        if (document.getElementById('nuova-versione')) return;
        const b = document.createElement('button'); b.id = 'nuova-versione'; b.className = 'nuova-versione';
        b.textContent = 'È uscita una nuova versione dell\'app: tocca qui per aggiornarla';
        b.onclick = () => { sessionStorage.setItem('aggiornata-a', v); location.reload(); };
        document.body.appendChild(b); return;
      }
      sessionStorage.setItem('aggiornata-a', v);
      location.reload();
    } catch {}
  }
  function profilo() {
    const p = S.profilo;
    const f = foglio(`<h2>${esc(p.nome || 'Profilo')}</h2>
      <p class="nota">${esc(p.email)}<br>Ruolo: ${p.ruolo === 'admin' ? 'ufficio (amministratore)' : 'capocantiere'}<br>Accesso: <b>${completo() ? 'completo' : 'vedi solo le cose che carichi tu'}</b><br>Versione dell'app: <b>${esc(VERSIONE_APP.replace('cantiere-', ''))}</b></p>
      <button class="btn vuoto grande" id="p-ricarica">Aggiorna l'app</button>
      <button class="btn rosso grande" id="p-esci">Esci</button>`);
    $('#p-ricarica', f.el).onclick = async () => {
      try { const r = await navigator.serviceWorker.getRegistration(); if (r) await r.update(); } catch {}
      location.reload();
    };
    $('#p-esci', f.el).onclick = async () => {
      f.chiudi();
      if (!await conferma('Vuoi uscire dall\'app?', 'Esci')) return;
      await db.esci();
      Object.keys(localStorage).filter(k => k.startsWith('copia:')).forEach(k => localStorage.removeItem(k));
      accesso();
    };
  }

  // ---------- Pagina generica ----------
  function pagina(titolo, corpo) {
    const c = cantiere();
    app().innerHTML = `<div class="barra"><button class="tondo" id="b-indietro" aria-label="Torna alla home">${svg(ICONE.indietro, 24)}</button>
      <h1>${esc(titolo)}<small>${esc(c ? c.nome : '')} · ${esc(fmt.dataLunga(S.giorno))}</small></h1></div>
      <main class="corpo">${corpo}</main>`;
    $('#b-indietro').onclick = () => { if (history.length > 1 && location.hash) history.back(); else location.hash = ''; };
    return $('.corpo');
  }
  const avvisoLettura = () => modificabile() ? '' : '<p class="sola-lettura">Questa giornata si può solo leggere.</p>';

  // ---------- Presenze ----------
  function presenze() {
    const el = pagina('Presenze', `
      ${eOggi() ? '' : '<p class="sola-lettura">Le presenze si timbrano solo nel giorno stesso. Qui vedi quelle registrate. Per correzioni chiedi all\'ufficio.</p>'}
      <div class="contatori"><div class="contatore"><b id="n-dentro">0</b><span>in cantiere adesso</span></div>
        <div class="contatore"><b>${squadraQui().length || S.lavoratori.length}</b><span>${squadraQui().length ? 'nella squadra' : 'lavoratori in elenco'}</span></div></div>
      ${eOggi() ? `<div class="carica"><button class="btn vuoto" id="b-tutti-entrata">Entrata ${squadraQui().length ? 'alla squadra' : 'a tutti'}</button><button class="btn vuoto" id="b-tutti-uscita">Uscita a tutti</button></div>
        <div class="campo"><label for="p-cerca">Cerca lavoratore</label><input id="p-cerca" type="search" placeholder="Cognome o nome" autocomplete="off"></div>
        <ul class="lista" id="p-lista"></ul>` : '<div id="p-turni"></div>'}`);

    function aggiornaConteggio() { $('#n-dentro', el).textContent = dentroQui().length; }
    aggiornaConteggio();

    if (!eOggi()) {
      const t = turni();
      $('#p-turni', el).innerHTML = t.length ? `<ul class="lista">${t.map(x => `<li><div class="chi"><b>${esc(x.nome)}</b>
        <span class="stato">${x.entrata || '?'} – ${x.uscita || (x.inCorso ? 'senza uscita' : '?')}</span></div><b>${x.ore != null ? fmt.ore(x.ore) + ' h' : ''}</b></li>`).join('')}</ul>`
        : '<p class="vuota">Nessuna presenza registrata in questo cantiere.</p>';
      return;
    }

    async function ricaricaTimb() {
      S.timb = await conCopia('timb:' + S.giorno, () => db.lista('v_timbrature', { eq: { giorno: S.giorno, annullata: false }, ordina: 'ora' }));
      lista(); aggiornaConteggio();
    }

    let tutti = false;
    function lista() {
      const q = ($('#p-cerca', el).value || '').trim().toLowerCase();
      const trova = l => !q || `${l.cognome} ${l.nome} ${l.nome} ${l.cognome}`.toLowerCase().includes(q);
      const ul = $('#p-lista', el);
      if (!S.lavoratori.length) { ul.innerHTML = '<li class="vuota">Nessun lavoratore. L\'ufficio li aggiunge nel gestionale, sezione Personale.</li>'; return; }
      // prima la squadra del cantiere, poi (cercando o con "mostra tutti") gli altri; chi è entrato qui resta sempre in vista
      const squadra = S.lavoratori.filter(l => inSquadra(l.id) && trova(l));
      const conSquadra = squadraQui().length > 0;
      const altri = S.lavoratori.filter(l => !inSquadra(l.id) && trova(l) && (!conSquadra || q || tutti || (ultima(l.id) && ultima(l.id).cantiere_id === S.cantiereId)));
      if (!squadra.length && !altri.length) { ul.innerHTML = `<li class="vuota">${q ? `Nessuno corrisponde a "${esc(q)}".` : 'Nessuno.'}</li>`; }
      else ul.innerHTML = (conSquadra && squadra.length ? `<li class="sezione">Squadra di questo cantiere</li>` : '') + squadra.map(riga).join('')
        + (conSquadra && altri.length ? `<li class="sezione">Altri dipendenti</li>` : '') + altri.map(riga).join('');
      if (conSquadra && !q) ul.insertAdjacentHTML('beforeend', `<li class="piede"><button class="btn testo" id="p-tutti">${tutti ? 'Mostra solo la squadra' : 'Mostra anche gli altri dipendenti'}</button></li>`);
      const bt = $('#p-tutti', el); if (bt) bt.onclick = () => { tutti = !tutti; lista(); };
    }
    function riga(l) {
      {
        const u = ultima(l.id), dentro = u && u.tipo === 'entrata', altrove = dentro && u.cantiere_id !== S.cantiereId;
        let st = '<span class="stato">Non ancora entrato oggi</span>';
        if (dentro) st = `<span class="stato ${altrove ? '' : 'dentro'}">Entrato alle ${esc(u.ora_locale)}${altrove ? ' · ' + esc(u.cantiere) : ''}</span>`;
        else if (u) st = `<span class="stato">Uscito alle ${esc(u.ora_locale)}</span>`;
        const tipo = dentro && !altrove ? 'uscita' : 'entrata';
        return `<li><div class="chi"><b>${esc(l.cognome)} ${esc(l.nome)}${capo(l.id) ? ' <span class="capo">caposquadra</span>' : ''}</b>${l.mansione || l.qualifica ? `<span class="stato">${esc(l.mansione || l.qualifica)}</span>` : ''}${st}${badgeDoc(l.id)}</div>
          <button class="btn ${tipo === 'uscita' ? 'vuoto' : 'rosso'} piccolo" data-lav="${l.id}" data-tipo="${tipo}">${tipo === 'entrata' ? 'Entrata' : 'Uscita'}</button></li>`;
      }
    }

    async function timbra(righe, messaggio) {
      if (!navigator.onLine) return avviso('Serve la rete: l\'ora della timbratura la registra il server, per legge deve essere quella reale.', { errore: true, durata: 7000 });
      const r = await db.inserisci('timbrature', righe);
      await ricaricaTimb();
      const ids = r.map(x => x.id);
      avviso(messaggio(r[0]), {
        annulla: async () => {
          try { for (const id of ids) await db.rpc('annulla_timbratura', { p_id: id }); await ricaricaTimb(); avviso('Timbratura annullata'); }
          catch (e) { errore(e); }
        }
      });
    }

    $('#p-cerca', el).addEventListener('input', lista);
    $('#p-lista', el).addEventListener('click', async e => {
      const b = e.target.closest('button[data-lav]'); if (!b) return;
      const id = Number(b.dataset.lav), tipo = b.dataset.tipo;
      const l = S.lavoratori.find(x => x.id === id), u = ultima(id);
      if (tipo === 'entrata' && u && u.tipo === 'entrata' && u.cantiere_id !== S.cantiereId &&
          !await conferma(`${l.cognome} ${l.nome} risulta entrato in ${u.cantiere}. Registrare l'entrata qui?`, 'Registra entrata')) return;
      const sc = documentiDi(id).scaduti;
      if (tipo === 'entrata' && sc.length && !await conferma(`Attenzione: ${l.cognome} ${l.nome} ha documenti scaduti (${sc.map(d => d.tipo + ' dal ' + fmt.data(d.scadenza)).join(', ')}). Non dovrebbe lavorare finché non sono rinnovati. Registrare comunque l'entrata?`, 'Sì, registra lo stesso')) return;
      if (tipo === 'entrata' && squadraQui().length && !inSquadra(id) && !await conferma(`${l.cognome} ${l.nome} non è nella squadra di questo cantiere. Registrare l'entrata qui?`, 'Registra entrata')) return;
      b.disabled = true;
      try { await timbra([{ lavoratore_id: id, cantiere_id: S.cantiereId, tipo }], r => `${tipo === 'entrata' ? 'Entrata' : 'Uscita'} di ${l.cognome} ${l.nome} alle ${fmt.ora(r.ora)}`); }
      catch (err) { b.disabled = false; errore(err); }
    });
    $('#b-tutti-entrata', el).onclick = async () => {
      const base = squadraQui().length ? squadraQui() : S.lavoratori;
      const fuori = base.filter(l => { const u = ultima(l.id); return !u || u.tipo === 'uscita'; });
      const bloccati = fuori.filter(l => documentiDi(l.id).scaduti.length), da = fuori.filter(l => !documentiDi(l.id).scaduti.length);
      if (!da.length) return avviso(bloccati.length ? 'Chi manca ha documenti scaduti: registralo uno per uno se deve lavorare.' : 'Sono già tutti entrati.', { durata: 6000 });
      if (!await conferma(`Registrare l'entrata di ${da.length} ${da.length === 1 ? 'lavoratore' : 'lavoratori'} in questo cantiere, adesso?${bloccati.length ? ` Esclusi perché hanno documenti scaduti: ${bloccati.map(l => l.cognome + ' ' + l.nome).join(', ')}.` : ''}`, 'Registra entrate')) return;
      try { await timbra(da.map(l => ({ lavoratore_id: l.id, cantiere_id: S.cantiereId, tipo: 'entrata' })), r => `${da.length} entrate registrate alle ${fmt.ora(r.ora)}`); } catch (e) { errore(e); }
    };
    $('#b-tutti-uscita', el).onclick = async () => {
      const da = dentroQui();
      if (!da.length) return avviso('Nessuno risulta dentro questo cantiere.');
      if (!await conferma(`Registrare l'uscita di ${da.length} lavoratori, adesso?`, 'Registra uscite')) return;
      try { await timbra(da.map(l => ({ lavoratore_id: l.id, cantiere_id: S.cantiereId, tipo: 'uscita' })), r => `${da.length} uscite registrate alle ${fmt.ora(r.ora)}`); } catch (e) { errore(e); }
    };
    lista();
  }

  // ---------- Ore dei mezzi ----------
  function mezzi() {
    const ed = modificabile();
    const nome = id => { const m = S.mezzi.find(x => x.id === id); return m ? m.nome + (m.targa ? ` (${m.targa})` : '') : 'Mezzo #' + id; };
    const tot = S.oreMezzi.reduce((a, o) => a + Number(o.ore), 0);
    const el = pagina('Mezzi', `${avvisoLettura()}
      ${ed && S.mezzi.length ? `<form class="pannello" id="m-form">
        <h2>Aggiungi ore di lavoro</h2>
        <div class="campo"><label for="m-mezzo">Mezzo o attrezzatura</label><select id="m-mezzo">${S.mezzi.map(m => `<option value="${m.id}">${esc(m.nome)}${m.targa ? ' (' + esc(m.targa) + ')' : ''}${m.tipo === 'attrezzatura' ? ' · attrezzatura' : ''}</option>`).join('')}</select></div>
        <div class="campo"><label for="m-ore">Ore</label><input id="m-ore" inputmode="decimal" placeholder="es. 6,5" required>
          <div class="veloci">${[1, 2, 4, 6, 8].map(n => `<button type="button" data-ore="${n}">${n} h</button>`).join('')}</div></div>
        <div class="campo"><label for="m-note">Nota (facoltativa)</label><input id="m-note" placeholder="es. scavo per plinti barriera"></div>
        <button class="btn rosso grande" type="submit">Aggiungi</button></form>` : ''}
      ${!S.mezzi.length ? '<p class="vuota">Nessun mezzo in elenco. L\'ufficio li aggiunge nel gestionale, sezione Mezzi.</p>' : ''}
      <h2 style="font-size:16px">Registrate oggi${S.oreMezzi.length ? ` · ${fmt.ore(tot)} ore` : ''}</h2>
      ${S.oreMezzi.length ? `<ul class="lista">${S.oreMezzi.map(o => `<li><div class="chi"><b>${esc(nome(o.mezzo_id))}</b>${o.note ? `<span class="stato">${esc(o.note)}</span>` : ''}</div>
        <b>${fmt.ore(o.ore)} h</b>${ed && o.registrato_da === io() ? `<button class="btn vuoto piccolo" data-togli="${o.id}" aria-label="Togli">Togli</button>` : ''}</li>`).join('')}</ul>`
        : '<p class="vuota">Nessuna ora registrata per questo cantiere.</p>'}
      ${codaDi('ore').length ? `<ul class="lista">${codaDi('ore').map(v => `<li><div class="chi"><b>${esc(nome(v.dati.mezzo_id))}</b><span class="stato">⏳ in attesa di rete</span></div><b>${fmt.ore(v.dati.ore)} h</b></li>`).join('')}</ul>` : ''}`);

    const f = $('#m-form', el);
    if (f) {
      $$('[data-ore]', f).forEach(b => b.onclick = () => { $('#m-ore', f).value = b.dataset.ore; });
      f.onsubmit = async e => {
        e.preventDefault();
        const o = leggiNumero($('#m-ore', f).value);
        if (!o || o <= 0 || o > 24) return avviso('Scrivi le ore come numero tra 0 e 24, es. 6,5.', { errore: true });
        const b = $('button[type=submit]', f); b.disabled = true;
        try {
          const r = await oraOInCoda({ tipo: 'ore', dati: { mezzo_id: Number($('#m-mezzo', f).value), cantiere_id: S.cantiereId, giorno: S.giorno, ore: o, note: $('#m-note', f).value.trim() }, cantiereId: S.cantiereId, giorno: S.giorno });
          if (!(r && r.inCoda)) await caricaGiornata();
          mezzi(); avviso(r && r.inCoda ? 'Ore salvate sul telefono: partono appena c\'è campo' : 'Ore registrate');
        } catch (err) { b.disabled = false; errore(err); }
      };
    }
    $$('[data-togli]', el).forEach(b => b.onclick = async () => {
      if (!await conferma('Togliere queste ore?', 'Togli')) return;
      try { await db.elimina('ore_mezzi', b.dataset.togli); await caricaGiornata(); mezzi(); } catch (e) { errore(e); }
    });
  }

  // ---------- Rapportino dei lavori (meteo, lavorazioni extra, materiali, note) ----------
  // per la coda: il giornale di un altro giorno/cantiere si cerca e si aggiorna (o si crea)
  async function salvaGiornaleSu(campi, cantiereId, giorno) {
    if (cantiereId === S.cantiereId && giorno === S.giorno) return salvaGiornaleOra(campi);
    const [g] = await db.lista('giornale', { eq: { cantiere_id: cantiereId, giorno, compilato_da: io() }, limite: 1 });
    if (g) return db.aggiorna('giornale', g.id, { ...campi, aggiornato_il: new Date().toISOString() });
    try { return await db.inserisci('giornale', { ...campi, cantiere_id: cantiereId, giorno }); }
    catch (e) { if (e.codice !== '23505') throw e; const [g2] = await db.lista('giornale', { eq: { cantiere_id: cantiereId, giorno, compilato_da: io() }, limite: 1 }); return db.aggiorna('giornale', g2.id, { ...campi, aggiornato_il: new Date().toISOString() }); }
  }
  async function salvaGiornale(campi) {
    const r = await oraOInCoda({ tipo: 'giornale', dati: campi, cantiereId: S.cantiereId, giorno: S.giorno });
    if (r && r.inCoda) {   // si vede subito sul telefono, anche se partirà dopo
      S.giornale = { ...(S.giornale || { cantiere_id: S.cantiereId, giorno: S.giorno }), ...campi };
      memo.scrivi(`copia:giornale:${S.cantiereId}:${S.giorno}`, [S.giornale]);
    }
    return r;
  }
  async function salvaGiornaleOra(campi) {
    if (S.giornale && S.giornale.id) {
      S.giornale = await db.aggiorna('giornale', S.giornale.id, { ...campi, aggiornato_il: new Date().toISOString() });
    } else {
      try { S.giornale = await db.inserisci('giornale', { ...(S.giornale || {}), ...campi, cantiere_id: S.cantiereId, giorno: S.giorno }); }
      catch (e) {
        if (e.codice !== '23505') throw e;
        // L'ufficio (o un collega) l'ha appena creata: aggiorno quella.
        const [g] = await db.lista('giornale', { eq: { cantiere_id: S.cantiereId, giorno: S.giorno, compilato_da: io() }, limite: 1 });
        S.giornale = await db.aggiorna('giornale', g.id, { ...campi, aggiornato_il: new Date().toISOString() });
      }
    }
    memo.scrivi(`copia:giornale:${S.cantiereId}:${S.giorno}`, [S.giornale]);
    return S.giornale;
  }

  function meteo() {
    const ed = modificabile();
    const el = pagina('Meteo', `${avvisoLettura()}
      <p class="nota">Tocca il tempo di oggi in cantiere: finisce nel rapportino dei lavori.</p>
      <div class="scelte">${METEO.map(([v, e]) => `<button class="scelta ${gv('meteo') === v ? 'attiva' : ''}" data-m="${esc(v)}" ${ed ? '' : 'disabled'} aria-pressed="${gv('meteo') === v}"><span aria-hidden="true">${e}</span>${esc(v)}</button>`).join('')}</div>
      ${ed && eOggi() ? '<button class="btn vuoto grande" id="b-gps">Rileva il meteo dalla posizione</button><p class="nota">Usa il GPS del telefono e il servizio gratuito Open-Meteo.</p>' : ''}`);
    async function scegli(v) {
      try { const r = await salvaGiornale({ meteo: v }); meteo(); avviso(r && r.inCoda ? `Meteo "${v}" salvato sul telefono: parte appena c'è campo` : 'Meteo salvato: ' + v); } catch (e) { errore(e); }
    }
    $$('[data-m]', el).forEach(b => b.onclick = () => scegli(b.dataset.m));
    const g = $('#b-gps', el);
    if (g) g.onclick = () => {
      if (!navigator.geolocation) return avviso('Questo telefono non dà la posizione.', { errore: true });
      g.disabled = true; g.textContent = 'Rilevo la posizione…';
      navigator.geolocation.getCurrentPosition(async pos => {
        try {
          const { latitude: la, longitude: lo } = pos.coords;
          const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${la.toFixed(3)}&longitude=${lo.toFixed(3)}&current=weather_code,wind_speed_10m,temperature_2m&timezone=Europe%2FRome`);
          const d = (await r.json()).current;
          const c = d.weather_code;
          let v = c <= 1 ? 'Sereno' : c <= 3 ? 'Nuvoloso' : (c === 45 || c === 48) ? 'Nebbia' : ((c >= 71 && c <= 77) || c === 85 || c === 86) ? 'Neve' : 'Pioggia';
          if (d.wind_speed_10m >= 40 && v !== 'Pioggia' && v !== 'Neve') v = 'Vento forte';
          if (await conferma(`Adesso: ${v}, ${Math.round(d.temperature_2m)}°C, vento ${Math.round(d.wind_speed_10m)} km/h. Salvo "${v}"?`, 'Salva')) scegli(v);
          else meteo();
        } catch { avviso('Meteo non disponibile ora: sceglilo a mano.', { errore: true }); meteo(); }
      }, () => { avviso('Posizione non disponibile: sceglilo a mano.', { errore: true }); meteo(); }, { timeout: 15000, maximumAge: 600000 });
    };
  }

  function testoGiornale(campo, titolo, aiuto, esempio) {
    return () => {
      const ed = modificabile();
      const kb = `bozza:${S.cantiereId}:${S.giorno}:${campo}`;
      const bozza = memo.leggi(kb);
      const el = pagina(titolo, `${avvisoLettura()}
        <form class="pannello" id="t-form"><div class="campo"><label for="t-testo">${esc(aiuto)}</label>
          <textarea id="t-testo" placeholder="${esc(esempio)}" ${ed ? '' : 'disabled'}></textarea></div>
          ${bozza != null && bozza !== gv(campo) ? '<p class="nota">Bozza non ancora salvata, recuperata da questo telefono.</p>' : ''}
          ${ed ? '<button class="btn rosso grande" type="submit">Salva</button>' : ''}</form>
        <p class="nota">Quello che scrivi compare nel rapportino dei lavori del gestionale, che l'ufficio stampa in PDF.</p>`);
      const ta = $('#t-testo', el);
      ta.value = bozza != null ? bozza : gv(campo);
      ta.addEventListener('input', () => memo.scrivi(kb, ta.value));
      $('#t-form', el).onsubmit = async e => {
        e.preventDefault();
        const b = $('button[type=submit]', e.target); b.disabled = true;
        try { const r = await salvaGiornale({ [campo]: ta.value.trim() }); memo.scrivi(kb, null); avviso(r && r.inCoda ? 'Salvato sul telefono: parte da solo appena c\'è campo' : 'Salvato'); location.hash = ''; }
        catch (err) { b.disabled = false; errore(err.codice === 'rete' ? new Error('Nessuna rete: il testo resta salvato sul telefono, riprova quando c\'è campo.') : err); }
      };
    };
  }

  // ---------- Coda "Da inviare": quello che si registra senza rete resta sul telefono e parte da solo ----------
  // Foto, documenti, DDT, spese, ore dei mezzi, quantità e testi del giornale. Le timbrature NO (serve l'ora reale del server).
  const CODA = (() => {
    let dbp = null;
    const apri = () => dbp || (dbp = new Promise((ok, ko) => {
      const r = indexedDB.open('eurowork-coda', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('voci', { keyPath: 'id', autoIncrement: true });
      r.onsuccess = () => ok(r.result); r.onerror = () => { dbp = null; ko(r.error); };
    }));
    const tx = async (modo, fai) => { const d = await apri(); return new Promise((ok, ko) => { const t = d.transaction('voci', modo); const st = t.objectStore('voci'); let ris; Promise.resolve(fai(st)).then(x => { ris = x; }); t.oncomplete = () => ok(ris); t.onerror = () => ko(t.error); }); };
    const req = r => new Promise((ok, ko) => { r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); });
    return {
      aggiungi: v => tx('readwrite', st => req(st.add({ ...v, creato: Date.now(), utente: io() }))),
      tutte: () => tx('readonly', st => req(st.getAll())).catch(() => []),
      togli: id => tx('readwrite', st => req(st.delete(id))),
      aggiorna: v => tx('readwrite', st => req(st.put(v)))
    };
  })();
  S.coda = [];
  const eRete = e => e && (e.codice === 'rete' || e.name === 'TypeError' || /failed to fetch|network|load failed/i.test(e.message || ''));
  const DESCR_CODA = v => v.tipo === 'doc' ? (v.categoria === 'Foto' ? 'Foto' : v.categoria === CAT_SPESE ? v.titolo : `${v.categoria}: ${v.titolo}`)
    : v.tipo === 'verifica' ? `Verifica dotazioni: ${v.chi || ''}` : v.tipo === 'segnalazione' ? `Segnalazione dotazioni: ${v.chi || ''}`
    : v.tipo === 'pasto' ? `${v.dati.tipo === 'cena' ? 'Cena' : 'Pranzo'} € ${String(v.dati.importo).replace('.', ',')}`
    : v.tipo === 'modavz' ? `${v.dati.azione === 'elimina' ? 'Eliminazione' : 'Modifica: ' + v.dati.quantita} (${v.voce || 'lavorazione'})`
    : v.tipo === 'ore' ? `Ore mezzo: ${fmt.ore(v.dati.ore)} h` : v.tipo === 'quantita' ? `Quantità: ${v.dati.quantita} (${v.voce || 'voce'})` : v.tipo === 'giornale' ? `Giornale: ${Object.keys(v.dati).join(', ')}` : v.tipo;
  async function aggiornaCoda() {
    S.coda = (await CODA.tutte()).filter(v => !v.utente || v.utente === io());
    aggiornaChip();
  }
  // invia una voce della coda (stessa funzione usata quando c'è rete)
  async function inviaVoce(v) {
    if (v.tipo === 'doc') return caricaDocumentoSu(v.blob, v.nome, { categoria: v.categoria, titolo: v.titolo, cantiereId: v.cantiereId, giorno: v.giorno });
    if (v.tipo === 'ore') return db.inserisci('ore_mezzi', v.dati);
    if (v.tipo === 'quantita') return db.inserisci('app_avanzamenti', v.dati);
    if (v.tipo === 'modavz') return db.inserisci('app_avanzamenti_modifiche', v.dati);
    if (v.tipo === 'pasto') {
      // prima lo scontrino (una volta sola: se poi manca la rete il numero resta salvato), poi il pasto
      if (v.blob && !v.dati.foto_documento_id) {
        const d = await caricaDocumentoSu(v.blob, v.nome, { categoria: CAT_PASTI, titolo: v.titolo || 'Scontrino pasto', cantiereId: v.cantiereId, giorno: v.giorno });
        v.dati.foto_documento_id = (Array.isArray(d) ? d[0] : d || {}).id || null;
        if (v.id) await CODA.aggiorna(v).catch(() => {});
      }
      try { return await db.inserisci('app_pasti', v.dati); }
      catch (e) { if (/PGRST20|42P01|Could not find|does not exist|schema cache/i.test(`${e.codice} ${e.message}`)) throw new Error('I pasti non sono ancora attivi: l\'ufficio deve aggiornare il collegamento dell\'app (script Supabase).'); throw e; }
    }
    if (v.tipo === 'giornale') return salvaGiornaleSu(v.dati, v.cantiereId, v.giorno);
    if (v.tipo === 'verifica') return db.inserisci('app_dotazioni_verifiche', v.dati);
    if (v.tipo === 'segnalazione') {
      const dati = { ...v.dati };
      if (v.blob && !dati.foto_documento_id) { const d = await caricaDocumentoSu(v.blob, v.nome, { categoria: 'Dotazioni', titolo: v.titolo || 'Foto segnalazione dotazioni', cantiereId: v.cantiereId, giorno: v.giorno }); dati.foto_documento_id = (Array.isArray(d) ? d[0] : d).id; v.dati.foto_documento_id = dati.foto_documento_id; }
      return db.inserisci('app_dotazioni_segnalazioni', dati);
    }
  }
  // prova subito; se manca la rete mette in coda e risponde { inCoda: true }
  async function oraOInCoda(v) {
    if (navigator.onLine) {
      try { return await inviaVoce(v); }
      catch (e) { if (!eRete(e)) throw e; }
    }
    await CODA.aggiungi(v); await aggiornaCoda();
    return { inCoda: true };
  }
  let svuotando = false;
  async function svuotaCoda({ avvisa = false } = {}) {
    if (svuotando || !S.profilo) return;
    await aggiornaCoda();
    if (!S.coda.length || !navigator.onLine) return;
    svuotando = true; let fatte = 0, problemi = 0;
    try {
      for (const v of S.coda.sort((a, b) => a.id - b.id)) {
        try { await inviaVoce(v); await CODA.togli(v.id); fatte++; }
        catch (e) {
          if (eRete(e)) break;          // la rete è caduta di nuovo: si riprova più tardi
          v.errore = e.message || String(e); await CODA.aggiorna(v); problemi++;
        }
      }
    } finally { svuotando = false; }
    await aggiornaCoda();
    if (fatte) {
      avviso(fatte === 1 ? '1 cosa registrata senza rete è stata inviata all\'ufficio' : `${fatte} cose registrate senza rete sono state inviate all'ufficio`);
      try { await caricaGiornata(); } catch {}
      if (!$('.velo')) disegna();
    } else if (avvisa && !problemi) avviso('Ancora senza rete: riprovo da solo appena c\'è campo.', { errore: true });
    if (problemi) avviso(`${problemi} ${problemi === 1 ? 'cosa non è stata accettata' : 'cose non sono state accettate'} dal gestionale: apri "Da inviare" per vedere il motivo.`, { errore: true, durata: 7000 });
  }
  const codaDi = (tipo, filtro = () => true) => S.coda.filter(v => v.tipo === tipo && v.cantiereId === S.cantiereId && v.giorno === S.giorno && filtro(v));
  const fotoLocali = new Map();
  const urlLocale = v => { if (!fotoLocali.has(v.id)) fotoLocali.set(v.id, URL.createObjectURL(v.blob)); return fotoLocali.get(v.id); };
  function codaPagina() {
    const el = pagina('Da inviare', `<p class="nota">Queste cose sono state registrate senza rete e sono salvate <b>su questo telefono</b>. Partono da sole appena c'è campo: non disinstallare l'app e non cancellare i dati del browser finché la lista non è vuota.</p>
      ${S.coda.length ? `<ul class="lista">${S.coda.map(v => { const c = S.cantieri.find(x => x.id === v.cantiereId); return `<li><div class="chi"><b>${esc(DESCR_CODA(v))}</b>
        <span class="stato">${esc(c ? c.nome : 'Cantiere')} · ${esc(fmt.data(v.giorno))}${v.errore ? ' · ⚠ ' + esc(v.errore) : ' · in attesa di rete'}</span></div>
        <button class="btn vuoto piccolo" data-via="${v.id}">Elimina</button></li>`; }).join('')}</ul>
        <button class="btn rosso grande" id="c-invia">Invia adesso</button>` : '<p class="vuota">Niente da inviare: è tutto arrivato in ufficio.</p>'}`);
    const bi = $('#c-invia', el); if (bi) bi.onclick = async () => { bi.disabled = true; bi.textContent = 'Invio…'; await svuotaCoda({ avvisa: true }); codaPagina(); };
    $$('[data-via]', el).forEach(b => b.onclick = async () => {
      if (!await conferma('Eliminare questa registrazione dal telefono? Non arriverà all\'ufficio.', 'Elimina')) return;
      await CODA.togli(Number(b.dataset.via)); await aggiornaCoda(); codaPagina();
    });
  }
  const notaCoda = (n, cosa) => n ? `<p class="in-coda">⏳ ${n} ${cosa} senza rete: ${n === 1 ? 'partirà' : 'partiranno'} da ${n === 1 ? 'sola' : 'sole'} appena c'è campo.</p>` : '';

  // ---------- File: foto, documenti, spese ----------
  async function caricaDocumentoSu(file, nomeOrig, { categoria, titolo, cantiereId, giorno }) {
    const percorso = `cantieri/${cantiereId}/${giorno}/${Date.now()}-${nomeSicuro(file.name || nomeOrig || 'file')}`;
    await db.caricaFile(percorso, file);
    return db.inserisci('documenti', { titolo, categoria, cantiere_id: cantiereId, giorno, percorso, nome_file: nomeOrig || file.name, dimensione: file.size, tipo_mime: file.type || '' });
  }
  // con la rete si carica subito; senza, la foto (già ridotta e in JPG) resta nel telefono e parte dopo
  async function caricaDocumento(file0, { categoria, titolo }) {
    const file = await comprimi(file0);
    const blob = new File([file], file.name || file0.name || 'file', { type: file.type || file0.type || '' });
    return oraOInCoda({ tipo: 'doc', blob, nome: file0.name || file.name, categoria, titolo, cantiereId: S.cantiereId, giorno: S.giorno });
  }
  const link = new Map();
  async function apriFile(percorso) {
    const w = window.open('', '_blank');
    try { const u = await db.linkFile(percorso); if (w) w.location = u; else location.href = u; }
    catch (e) { if (w) w.close(); errore(e); }
  }
  function miniature(el, lista) {
    for (const b of $$('[data-percorso]', el)) {
      const p = b.dataset.percorso, d = lista.find(x => x.percorso === p);
      b.onclick = () => apriFile(p);
      if (d && !/^image\//.test(d.tipo_mime)) continue;
      const usa = u => { const i = new Image(); i.alt = b.getAttribute('aria-label') || ''; i.loading = 'lazy'; i.src = u; b.textContent = ''; b.append(i); };
      if (link.has(p)) usa(link.get(p));
      else db.linkFile(p, 3600).then(u => { link.set(p, u); usa(u); }).catch(() => {});
    }
  }

  // ---------- eliminare un file caricato: solo i propri e solo entro 24 ore (poi lo elimina l'ufficio) ----------
  const puoEliminare = d => d && d.caricato_da === io() && Date.now() - new Date(d.creato_il).getTime() < 24 * 3600e3;
  async function eliminaDoc(id, cosa, poi) {
    if (!await conferma(`Eliminare ${cosa}? Sparisce anche dal gestionale (l'ufficio la ritrova nel Cestino).`, 'Elimina')) return;
    try { await db.rpc('app_elimina_documento', { p_id: Number(id) }); avviso({ 'la foto': 'Foto eliminata', 'il documento': 'Documento eliminato', 'la spesa': 'Spesa eliminata' }[cosa] || 'Eliminato'); await caricaGiornata(); poi(); }
    catch (e) { errore(/fetch|network|rete/i.test(e.message || '') ? new Error('Serve internet per eliminare: riprova quando c\'è campo') : e); }
  }
  const btnElimina = (d, testo = 'Elimina') => puoEliminare(d) ? `<button class="btn vuoto piccolo btn-elimina" data-elimina="${d.id}">${testo}</button>` : '';

  function fotoPagina() {
    const ed = modificabile(), lista = foto();
    const el = pagina('Foto', `${avvisoLettura()}
      ${ed ? `<div class="carica">
        <label class="btn rosso">Scatta foto<input id="f-scatta" type="file" accept="image/*" capture="environment" hidden></label>
        <label class="btn vuoto">Dalla galleria<input id="f-galleria" type="file" accept="image/*" multiple hidden></label></div>` : ''}
      <div class="miniature">${lista.length ? lista.map(d => `<span class="miniatura-box"><button class="miniatura" data-percorso="${esc(d.percorso)}" aria-label="${esc(d.titolo)}">foto</button>${puoEliminare(d) ? `<button class="miniatura-x" data-elimina="${d.id}" aria-label="Elimina questa foto">×</button>` : ''}</span>`).join('') : ''}</div>
      ${codaDi('doc', v => v.categoria === 'Foto').length ? `<div class="miniature">${codaDi('doc', v => v.categoria === 'Foto').map(v => `<span class="miniatura in-attesa-rete" title="In attesa di rete"><img src="${urlLocale(v)}" alt="Foto in attesa di rete"></span>`).join('')}</div>${notaCoda(codaDi('doc', v => v.categoria === 'Foto').length, 'foto salvate sul telefono')}` : ''}
      ${lista.length || codaDi('doc', v => v.categoria === 'Foto').length ? '' : '<p class="vuota">Nessuna foto per questa giornata.</p>'}
      <p class="nota">Le foto finiscono nell'archivio del cantiere e nel rapportino dei lavori del gestionale.${lista.some(puoEliminare) ? ' Le tue foto delle ultime 24 ore si eliminano con la <b>×</b>.' : ''}</p>`);
    miniature(el, lista);
    $$('[data-elimina]', el).forEach(b => b.onclick = () => eliminaDoc(b.dataset.elimina, 'la foto', fotoPagina));
    for (const inp of $$('input[type=file]', el)) inp.onchange = async () => {
      const files = [...inp.files]; inp.value = '';
      let ok = 0, inCoda = 0;
      for (const [i, f] of files.entries()) {
        avviso(`Carico la foto ${i + 1} di ${files.length}…`, { durata: 2000 });
        try { const r = await caricaDocumento(f, { categoria: 'Foto', titolo: `Foto ${fmt.data(S.giorno)}` }); if (r && r.inCoda) inCoda++; else ok++; }
        catch (e) { errore(e); break; }
      }
      if (inCoda) avviso(`${inCoda === 1 ? 'Foto salvata' : inCoda + ' foto salvate'} sul telefono: ${inCoda === 1 ? 'parte da sola' : 'partono da sole'} appena c'è campo`);
      else if (ok) avviso(ok === 1 ? 'Foto caricata' : `${ok} foto caricate`);
      if (ok || inCoda) { if (ok) await caricaGiornata(); fotoPagina(); }
    };
  }

  function documentiPagina() {
    const ed = modificabile(), lista = altriDoc();
    const el = pagina('DDT e documenti', `${avvisoLettura()}
      ${ed ? `<form class="pannello" id="d-form"><h2>Carica un documento</h2>
        <div class="campo"><label for="d-cat">Tipo</label><select id="d-cat">${CATEGORIE_DOC.map(c => `<option>${esc(c)}</option>`).join('')}</select></div>
        <div class="campo"><label for="d-titolo">Descrizione</label><input id="d-titolo" placeholder="es. DDT barriere fornitore, bolla n. 123" required></div>
        <div class="campo"><label for="d-file">File o foto del documento</label><input id="d-file" type="file" accept="image/*,application/pdf" required></div>
        <button class="btn rosso grande" type="submit">Carica</button></form>` : ''}
      <h2 style="font-size:16px">Caricati in questa giornata</h2>
      ${lista.length ? `<ul class="lista">${lista.map(d => `<li><div class="chi"><b>${esc(d.titolo)}</b><span class="stato">${esc(d.categoria)}</span></div>
        <button class="btn vuoto piccolo" data-apri="${esc(d.percorso)}">Apri</button>${btnElimina(d)}</li>`).join('')}</ul>` : (codaDi('doc', v => v.categoria !== 'Foto' && v.categoria !== CAT_SPESE).length ? '' : '<p class="vuota">Nessun documento.</p>')}
      ${codaDi('doc', v => v.categoria !== 'Foto' && v.categoria !== CAT_SPESE).length ? `<ul class="lista">${codaDi('doc', v => v.categoria !== 'Foto' && v.categoria !== CAT_SPESE).map(v => `<li><div class="chi"><b>${esc(v.titolo)}</b><span class="stato">⏳ ${esc(v.categoria)} · in attesa di rete</span></div></li>`).join('')}</ul>` : ''}`);
    $$('[data-apri]', el).forEach(b => b.onclick = () => apriFile(b.dataset.apri));
    $$('[data-elimina]', el).forEach(b => b.onclick = () => eliminaDoc(b.dataset.elimina, 'il documento', documentiPagina));
    const f = $('#d-form', el);
    if (f) f.onsubmit = async e => {
      e.preventDefault();
      const file = $('#d-file', f).files[0], titolo = $('#d-titolo', f).value.trim();
      if (!titolo || !file) return avviso('Scrivi una descrizione e scegli il file.', { errore: true });
      const b = $('button[type=submit]', f); b.disabled = true; b.textContent = 'Caricamento…';
      try { const r = await caricaDocumento(file, { categoria: $('#d-cat', f).value, titolo }); avviso(r && r.inCoda ? 'Documento salvato sul telefono: parte appena c\'è campo' : 'Documento caricato'); if (!(r && r.inCoda)) await caricaGiornata(); documentiPagina(); }
      catch (err) { b.disabled = false; b.textContent = 'Carica'; errore(err); }
    };
  }

  function spesePagina() {
    const ed = modificabile(), lista = spese();
    const tot = lista.reduce((a, d) => a + importoSpesa(d), 0);
    const el = pagina('Spese', `${avvisoLettura()}
      ${ed ? `<form class="pannello" id="s-form"><h2>Nuova spesa</h2>
        <div class="campo"><label for="s-importo">Importo in euro</label><input id="s-importo" inputmode="decimal" placeholder="es. 45,90" required></div>
        <div class="campo"><label for="s-cosa">Cosa hai pagato</label><input id="s-cosa" placeholder="es. gasolio generatore, bulloneria" required></div>
        <div class="campo" role="group" aria-labelledby="s-chi-t"><span class="campo-titolo" id="s-chi-t">Chi l'ha pagata? <small>(facoltativo)</small></span>
          <div class="scelte pagatori">${PAGATORI.map(n => `<button type="button" class="scelta" data-pagatore="${esc(n)}" aria-pressed="false">${esc(n)}</button>`).join('')}</div></div>
        <div class="campo"><label for="s-foto">Foto dello scontrino o della ricevuta</label><input id="s-foto" type="file" accept="image/*,application/pdf" required></div>
        <button class="btn rosso grande" type="submit">Registra spesa</button></form>` : ''}
      <h2 style="font-size:16px">Spese della giornata${lista.length ? ' · ' + fmt.euro(tot) : ''}</h2>
      ${lista.length ? `<ul class="lista">${lista.map(d => `<li><div class="chi"><b>${esc(d.titolo.replace(/^Spesa\s*/, ''))}</b></div>
        <button class="btn vuoto piccolo" data-apri="${esc(d.percorso)}">Scontrino</button>${btnElimina(d)}</li>`).join('')}</ul>` : (codaDi('doc', v => v.categoria === CAT_SPESE).length ? '' : '<p class="vuota">Nessuna spesa registrata.</p>')}
      ${codaDi('doc', v => v.categoria === CAT_SPESE).length ? `<ul class="lista">${codaDi('doc', v => v.categoria === CAT_SPESE).map(v => `<li><div class="chi"><b>${esc(v.titolo.replace(/^Spesa\s*/, ''))}</b><span class="stato">⏳ in attesa di rete</span></div></li>`).join('')}</ul>` : ''}
      <p class="nota">Lo scontrino arriva all'ufficio nei documenti del cantiere, che lo registra nei costi.</p>`);
    $$('[data-apri]', el).forEach(b => b.onclick = () => apriFile(b.dataset.apri));
    $$('[data-elimina]', el).forEach(b => b.onclick = () => eliminaDoc(b.dataset.elimina, 'la spesa', spesePagina));
    const f = $('#s-form', el);
    let pagatore = '';
    if (f) $$('[data-pagatore]', f).forEach(b => b.onclick = () => {
      pagatore = pagatore === b.dataset.pagatore ? '' : b.dataset.pagatore;   // ritocco = tolgo la scelta
      $$('[data-pagatore]', f).forEach(x => { const on = x.dataset.pagatore === pagatore; x.classList.toggle('attiva', on); x.setAttribute('aria-pressed', on); });
    });
    if (f) f.onsubmit = async e => {
      e.preventDefault();
      const imp = leggiNumero($('#s-importo', f).value), cosa = $('#s-cosa', f).value.trim(), file = $('#s-foto', f).files[0];
      if (!(imp > 0)) return avviso('Scrivi l\'importo, es. 45,90.', { errore: true });
      if (!cosa || !file) return avviso('Scrivi cosa hai pagato e aggiungi la foto dello scontrino.', { errore: true });
      const b = $('button[type=submit]', f); b.disabled = true; b.textContent = 'Caricamento…';
      const importo = imp.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      try { const r = await caricaDocumento(file, { categoria: CAT_SPESE, titolo: `Spesa € ${importo} – ${cosa}${pagatore ? ' · pagata da ' + pagatore : ''}` }); avviso(r && r.inCoda ? 'Spesa salvata sul telefono: parte appena c\'è campo' : 'Spesa registrata'); if (!(r && r.inCoda)) await caricaGiornata(); spesePagina(); }
      catch (err) { b.disabled = false; b.textContent = 'Registra spesa'; errore(err); }
    };
  }

  // ---------- Pranzi e cene: importo, chi ha pagato, scontrino → gestionale (Soldi → Pasti) ----------
  const pastiOggi = () => [...(S.pasti || []), ...codaDi('pasto').map(v => ({ ...v.dati, coda: true }))];
  function pastiPagina() {
    const ed = modificabile(), lista = pastiOggi();
    const tot = lista.reduce((a, x) => a + Number(x.importo || 0), 0);
    const ora = Number(new Date().toLocaleString('it-IT', { hour: 'numeric', hour12: false, timeZone: FUSO }));
    const el = pagina('Pranzi e cene', `${avvisoLettura()}
      ${ed ? `<form class="pannello" id="pa-form"><h2>Nuovo pasto</h2>
        <div class="campo" role="group" aria-labelledby="pa-t"><span class="campo-titolo" id="pa-t">Pranzo o cena?</span>
          <div class="scelte pagatori">${[['pranzo', '🍝 Pranzo'], ['cena', '🌙 Cena']].map(([k, t]) => `<button type="button" class="scelta" data-tipo="${k}" aria-pressed="false">${t}</button>`).join('')}</div></div>
        <div class="campo"><label for="pa-imp">Importo in euro</label><input id="pa-imp" inputmode="decimal" placeholder="es. 64,50" required></div>
        <div class="campo" role="group" aria-labelledby="pa-chi-t"><span class="campo-titolo" id="pa-chi-t">Chi ha pagato? <small>(facoltativo)</small></span>
          <div class="scelte pagatori">${PAGATORI.map(n => `<button type="button" class="scelta" data-pagatore="${esc(n)}" aria-pressed="false">${esc(n)}</button>`).join('')}</div></div>
        <div class="campo"><label for="pa-foto">Foto dello scontrino</label><input id="pa-foto" type="file" accept="image/*,application/pdf"></div>
        <div class="campo"><label for="pa-note">Note <small>(facoltative)</small></label><input id="pa-note" maxlength="300" placeholder="es. 6 persone, trattoria vicino al cantiere"></div>
        <button class="btn rosso grande" type="submit">Registra il pasto</button></form>` : ''}
      <h2 style="font-size:16px">Pasti della giornata${lista.length ? ' · ' + fmt.euro(tot) : ''}</h2>
      ${lista.length ? `<ul class="lista">${lista.map(x => { const d = x.foto_documento_id && S.docs.find(z => z.id === x.foto_documento_id); return `<li><div class="chi">
          <b>${x.tipo === 'cena' ? '🌙 Cena' : '🍝 Pranzo'} · ${fmt.euro(Number(x.importo))}</b>
          <span class="stato">${[x.pagata_da ? 'pagato da ' + esc(x.pagata_da) : '', esc(x.note || '')].filter(Boolean).join(' · ') || '&nbsp;'}</span>
          ${x.coda ? '<span class="stato">⏳ in attesa di rete</span>' : !x.foto_documento_id ? '<span class="stato fuori">senza scontrino</span>' : ''}</div>
          ${d ? `<button class="btn vuoto piccolo" data-apri="${esc(d.percorso)}">Scontrino</button>` : ''}</li>`; }).join('')}</ul>` : '<p class="vuota">Nessun pasto registrato in questa giornata.</p>'}
      <p class="nota">Arrivano in ufficio (Soldi → Pasti) con la tua firma. Per correggere un pasto già inviato avvisa l'ufficio.</p>`);
    $$('[data-apri]', el).forEach(b => b.onclick = () => apriFile(b.dataset.apri));
    const f = $('#pa-form', el); if (!f) return;
    let tipo = ora >= 17 || ora < 5 ? 'cena' : 'pranzo', pagatore = '';
    const segna = () => {
      $$('[data-tipo]', f).forEach(x => { const on = x.dataset.tipo === tipo; x.classList.toggle('attiva', on); x.setAttribute('aria-pressed', on); });
      $$('[data-pagatore]', f).forEach(x => { const on = x.dataset.pagatore === pagatore; x.classList.toggle('attiva', on); x.setAttribute('aria-pressed', on); });
    };
    $$('[data-tipo]', f).forEach(b => b.onclick = () => { tipo = b.dataset.tipo; segna(); });
    $$('[data-pagatore]', f).forEach(b => b.onclick = () => { pagatore = pagatore === b.dataset.pagatore ? '' : b.dataset.pagatore; segna(); });
    segna();
    f.onsubmit = async e => {
      e.preventDefault();
      const imp = leggiNumero($('#pa-imp', f).value), file0 = $('#pa-foto', f).files[0], note = $('#pa-note', f).value.trim();
      if (!(imp > 0)) return avviso('Scrivi l\'importo, es. 64,50.', { errore: true });
      if (!file0 && !await conferma('Registrare il pasto senza la foto dello scontrino?', 'Sì, senza scontrino')) return;
      const b = $('button[type=submit]', f); b.disabled = true; b.textContent = 'Invio…';
      try {
        let blob = null;
        if (file0) { if (/^image\//.test(file0.type)) { const fc = await comprimi(file0); blob = new File([fc], fc.name || file0.name || 'scontrino.jpg', { type: fc.type || file0.type || 'image/jpeg' }); } else blob = file0; }
        const importo = Math.round(imp * 100) / 100;
        const r = await oraOInCoda({ tipo: 'pasto', cantiereId: S.cantiereId, giorno: S.giorno, blob, nome: file0 ? file0.name : '',
          titolo: `Scontrino ${tipo} € ${importo.toLocaleString('it-IT', { minimumFractionDigits: 2 })}${pagatore ? ' · pagato da ' + pagatore : ''}`,
          dati: { cantiere_id: S.cantiereId, giorno: S.giorno, tipo, importo, pagata_da: pagatore, note } });
        avviso(r && r.inCoda ? 'Pasto salvato sul telefono: parte appena c\'è campo' : `${tipo === 'cena' ? 'Cena' : 'Pranzo'} registrato`);
        if (!(r && r.inCoda)) await caricaGiornata().catch(() => {});
        pastiPagina();
      } catch (err) { b.disabled = false; b.textContent = 'Registra il pasto'; errore(err); }
    };
  }

  // Lavorazioni eseguite nella giornata: quantità per voce (mai prezzi)
  function lavorazioniEseguiteOggi() {
    const tot = new Map();
    const aggiungi = (id, q) => tot.set(id, (tot.get(id) || 0) + (Number(q) || 0));
    S.registrazioni.filter(r => r.giorno === S.giorno && !r.annullata && r.stato !== 'rifiutata').forEach(r => aggiungi(r.voce_id, r.quantita));
    S.inviate.filter(r => r.giorno === S.giorno).forEach(r => aggiungi(r.voce_id, r.quantita));
    S.coda.filter(x => x.tipo === 'quantita' && x.cantiereId === S.cantiereId && x.dati.giorno === S.giorno).forEach(x => aggiungi(x.dati.voce_id, x.dati.quantita));
    return [...tot].map(([id, q]) => { const v = S.voci.find(x => x.id === id); return `${v ? v.descrizione : 'Voce'}: ${num(q)} ${v && v.um ? v.um : ''}`.trim(); });
  }

  // ---------- Riepilogo della giornata ----------
  function riepilogo() {
    const c = cantiere(), t = turni();
    const nomeMezzo = id => { const m = S.mezzi.find(x => x.id === id); return m ? m.nome : 'Mezzo #' + id; };
    const mancano = MODULI.filter(m => !m.s().ok && !m.extra && !['documenti', 'spese', 'lavorazioni', 'note'].includes(m.k) && !(m.k === 'avanzamento' && !S.voci.length)).map(m => m.t);
    const eseguite = lavorazioniEseguiteOggi();
    const testo = [
      `RAPPORTINO – ${c.nome}${c.comune ? ' (' + c.comune + ')' : ''}`,
      fmt.maiuscola(fmt.dataLunga(S.giorno)),
      '',
      `Meteo: ${gv('meteo') || '—'}`,
      `Personale (${t.length}):`, ...t.map(x => `- ${x.nome}: ${x.entrata || '?'}–${x.uscita || (x.inCorso ? 'in corso' : '?')}${x.ore != null ? ` (${fmt.ore(x.ore)} h)` : ''}`),
      `Mezzi: ${S.oreMezzi.length ? S.oreMezzi.map(o => `${nomeMezzo(o.mezzo_id)} ${fmt.ore(o.ore)} h`).join(', ') : '—'}`,
      `Lavorazioni eseguite: ${eseguite.length ? '' : '—'}`, ...eseguite.map(x => `- ${x}`),
      `Materiali e attrezzature: ${gv('materiali') || '—'}`,
      `Foto: ${foto().length} · DDT e documenti: ${altriDoc().length} · Spese: ${fmt.euro(spese().reduce((a, d) => a + importoSpesa(d), 0))}`,
      `Lavorazioni extra: ${gv('lavorazioni') || '—'}`,
      `Note e problemi: ${gv('note') || '—'}`,
      '',
      `Compilato da ${S.profilo.nome || S.profilo.email}`
    ].join('\n');

    const el = pagina('Riepilogo', `
      ${mancano.length ? `<p class="sola-lettura">Mancano: <b>${esc(mancano.join(', '))}</b>.</p>` : '<p class="sola-lettura" style="background:var(--verde-chiaro)">Rapportino completo.</p>'}
      <div class="pannello riepilogo"><dl>
        <dt>Meteo</dt><dd>${esc(gv('meteo')) || '<span class="mancante">non indicato</span>'}</dd>
        <dt>Personale</dt><dd>${t.length ? t.map(x => `${esc(x.nome)} · ${esc(x.entrata || '?')}–${esc(x.uscita || (x.inCorso ? 'in corso' : '?'))}${x.ore != null ? ' · ' + fmt.ore(x.ore) + ' h' : ''}`).join('<br>') : '<span class="mancante">nessuna presenza</span>'}</dd>
        <dt>Mezzi</dt><dd>${S.oreMezzi.length ? S.oreMezzi.map(o => `${esc(nomeMezzo(o.mezzo_id))} · ${fmt.ore(o.ore)} h`).join('<br>') : '—'}</dd>
        <dt>Lavorazioni eseguite</dt><dd>${eseguite.length ? eseguite.map(esc).join('<br>') : (S.voci.length ? '<span class="mancante">nessuna registrazione</span>' : '—')}</dd>
        <dt>Materiali e attrezzature</dt><dd>${esc(gv('materiali')) || '—'}</dd>
        <dt>Allegati</dt><dd>${foto().length} foto · ${altriDoc().length} DDT e documenti · ${spese().length} spese</dd>
        <dt>Lavorazioni extra</dt><dd>${esc(gv('lavorazioni')) || '—'}</dd>
        <dt>Note e problemi</dt><dd>${esc(gv('note')) || '—'}</dd>
      </dl></div>
      ${(S.giornaliAltri || []).length ? `<h2 style="font-size:16px;margin-top:18px">Rapportini scritti da altri</h2>${S.giornaliAltri.map(g => `<div class="pannello riepilogo"><dl>
        <dt>Scritto da</dt><dd><b>${esc(nomeUtente(g.compilato_da))}</b></dd>
        ${[['meteo', 'Meteo'], ['materiali', 'Materiali e attrezzature'], ['lavorazioni', 'Lavorazioni extra'], ['note', 'Note e problemi']].filter(([k]) => g[k]).map(([k, t]) => `<dt>${t}</dt><dd>${esc(g[k])}</dd>`).join('')}
      </dl></div>`).join('')}` : ''}
      <p class="nota">Tutto è già nel gestionale: l'ufficio lo trova nel Rapportino dei lavori. Se vuoi, avvisa l'ufficio con un messaggio.</p>
      <button class="btn rosso grande" id="b-invia">Invia il riepilogo (WhatsApp, email…)</button>`);
    $('#b-invia', el).onclick = async () => {
      try {
        if (navigator.share) await navigator.share({ title: 'Rapportino ' + c.nome, text: testo });
        else { await navigator.clipboard.writeText(testo); avviso('Riepilogo copiato: incollalo dove vuoi'); }
      } catch (e) { if (e && e.name !== 'AbortError') errore(e); }
    };
  }

  // ---------- Lavorazioni eseguite (avanzamento delle voci del preventivo) ----------
  // Qui si vedono e si registrano SOLO quantità: prezzi e importi restano in ufficio.
  const num = n => (Math.round((Number(n) || 0) * 100) / 100).toLocaleString('it-IT');
  function contiVoce(v) {
    const inViaggio = S.inviate.filter(r => r.voce_id === v.id).reduce((a, r) => a + Number(r.quantita), 0)
      + S.coda.filter(x => x.tipo === 'quantita' && x.dati.voce_id === v.id).reduce((a, x) => a + Number(x.dati.quantita), 0);
    const fatti = Number(v.quantita_eseguita) || 0, prev = Number(v.quantita_prevista) || 0;
    const attesa = (Number(v.quantita_in_attesa) || 0) + inViaggio;
    return { prev, fatti, attesa, residui: prev - fatti, perc: prev ? Math.min(100, Math.round(fatti / prev * 100)) : 0 };
  }
  function avanzamentoPagina() {
    const ed = modificabile();
    const voci = S.voci;
    const tot = voci.length, finite = voci.filter(v => contiVoce(v).residui <= 0).length;
    const el = pagina('Lavorazioni eseguite', `${avvisoLettura()}
      ${!voci.length ? `<p class="vuota">Per questo cantiere non ci sono ancora voci da eseguire.<br>L'ufficio le collega dal preventivo accettato, nel gestionale.</p>` : `
      <p class="nota" style="margin:0 0 12px">${completo() ? `${finite} di ${tot} ${tot === 1 ? 'voce completata' : 'voci completate'}. ` : ''}Tocca <b>Registra</b> per segnare quanto avete fatto ${eOggi() ? 'oggi' : 'in questa giornata'}: l'ufficio la controlla e la accetta.</p>
      <div class="voci">${voci.map(v => { const k = contiVoce(v); return `<section class="pannello voce ${k.residui <= 0 ? 'finita' : ''}">
        <div class="voce-testa"><b>${esc(v.descrizione)}</b>${v.codice ? `<span class="nota">${esc(v.codice)}</span>` : ''}</div>
        ${completo() ? `<div class="voce-numeri">
          <div><small>Previsti</small><b>${num(k.prev)}</b></div>
          <div><small>Eseguiti</small><b>${num(k.fatti)}</b></div>
          <div><small>Residui</small><b class="${k.residui < 0 ? 'oltre' : ''}">${num(k.residui)}</b></div>
          <div class="um">${esc(v.um || '')}</div>
        </div>
        <div class="barra-avanz"><i style="width:${k.perc}%"></i></div>
        ${k.attesa ? `<p class="in-attesa">⏳ ${num(k.attesa)} ${esc(v.um || '')} da accettare in ufficio</p>` : ''}` : `<p class="nota" style="margin:4px 0 0">Unità di misura: ${esc(v.um || '—')}</p>`}
        <div class="voce-azioni">${ed ? `<button class="btn rosso" data-registra="${v.id}">+ Registra</button>` : ''}<button class="btn vuoto" data-storia="${v.id}">Registrazioni</button></div>
      </section>`; }).join('')}</div>`}
      <h2 style="font-size:16px;margin-top:18px">Ultime registrazioni</h2>${elencoRegistrazioni(null, 15)}`);
    $$('[data-registra]', el).forEach(b => b.onclick = () => registraVoce(S.voci.find(v => v.id === Number(b.dataset.registra))));
    $$('[data-storia]', el).forEach(b => b.onclick = () => storiaVoce(S.voci.find(v => v.id === Number(b.dataset.storia))));
    collegaRegistrazioni(el);
  }
  function elencoRegistrazioni(voceId, max) {
    const nomeVoce = id => { const v = S.voci.find(x => x.id === id); return v ? v.descrizione : 'Voce'; };
    const umVoce = id => { const v = S.voci.find(x => x.id === id); return v ? v.um || '' : ''; };
    const righe = [
      ...S.coda.filter(x => x.tipo === 'quantita' && x.cantiereId === S.cantiereId).map(x => ({ ...x.dati, id: 'c' + x.id, creato_il: new Date(x.creato).toISOString(), stato: 'telefono', chi: (S.profilo && S.profilo.nome) || 'Tu' })),
      ...S.inviate.map(r => ({ ...r, stato: 'invio', app_id: r.id, chi: r.registrato_da && r.registrato_da !== io() ? 'Altro capocantiere' : (S.profilo && S.profilo.nome) || 'Tu' })),
      ...S.registrazioni
    ].filter(r => voceId == null || r.voce_id === voceId)
     .sort((a, b) => String(b.giorno).localeCompare(String(a.giorno)) || (new Date(b.creato_il).getTime() || 0) - (new Date(a.creato_il).getTime() || 0))
     .slice(0, max || 1e9);
    if (!righe.length) return '<p class="vuota">Nessuna registrazione.</p>';
    const etich = r => r.annullata ? [/^Eliminata dal cantiere/.test(r.motivo || '') ? 'Eliminata' : /^Modificata dal cantiere/.test(r.motivo || '') ? 'Modificata (vedi la riga nuova)' : 'Annullata dall\'ufficio', 'annullata']
      : r.esito_modifica ? [r.esito_modifica.replace(/^Non fatta/, 'Modifica non fatta'), 'annullata']
      : inModifica(r) ? [inModifica(r), 'attesa'] : r.stato === 'telefono' ? ['Sul telefono: parte appena c\'è campo', 'attesa'] : r.stato === 'invio' ? ['In invio all\'ufficio', 'attesa']
      : r.stato === 'da_approvare' ? ['Da accettare in ufficio', 'attesa'] : r.stato === 'rifiutata' ? ['Non accettata dall\'ufficio', 'annullata']
      : r.tipo === 'rettifica' ? ['Correzione dell\'ufficio', ''] : ['Confermata', 'ok'];
    const tocca = righe.some(modificabileReg);
    return `${tocca ? '<p class="nota" style="margin:0 0 8px">Tocca una tua registrazione per <b>modificarla</b> o <b>eliminarla</b>.</p>' : ''}<ul class="lista registrazioni">${righe.map(r => { const [t, c] = etich(r); const m = modificabileReg(r); return `<li class="${r.annullata || r.stato === 'rifiutata' ? 'barrata' : ''}${m ? ' toccabile' : ''}"${m ? ` data-reg="${esc(String(r.id))}" role="button" tabindex="0"` : ''}>
      <div class="chi"><b>${voceId == null ? esc(nomeVoce(r.voce_id)) + ' · ' : ''}${Number(r.quantita) > 0 && r.tipo === 'rettifica' ? '+' : ''}${num(r.quantita)} ${esc(umVoce(r.voce_id))}</b>
        <span class="stato">${esc(fmt.data(r.giorno))} · ${esc(r.chi || '')}${r.nota ? ' · ' + esc(r.nota) : ''}</span></div>
      <span class="etichetta-stato ${c}">${esc(t)}</span>${m ? '<span class="freccia-reg" aria-hidden="true">›</span>' : ''}</li>`; }).join('')}</ul>`;
  }
  // ---------- Modifica / elimina una registrazione (solo le proprie) ----------
  // Sul telefono (non ancora partita): si cambia o si toglie dalla coda.
  // Già inviata: parte una richiesta; il gestionale annulla la riga vecchia (resta nello storico) e, se è una modifica, registra quella nuova.
  const trovaReg = id => {
    if (String(id).startsWith('c')) { const x = S.coda.find(v => 'c' + v.id === String(id)); return x && { ...x.dati, id: 'c' + x.id, stato: 'telefono', coda: x }; }
    const n = Number(id);
    return S.registrazioni.find(r => r.id === n) || (S.inviate.find(r => r.id === n) && { ...S.inviate.find(r => r.id === n), stato: 'invio', app_id: n });
  };
  function inModifica(r) {
    if (r.stato === 'telefono' || r.annullata) return '';
    if (S.coda.some(x => x.tipo === 'modavz' && x.dati.avanzamento_id === r.id)) return 'Modifica sul telefono: parte appena c\'è campo';
    const m = (S.modifiche || []).find(x => x.avanzamento_id === r.id);
    return m ? (m.azione === 'elimina' ? 'Eliminazione inviata: l\'ufficio la riceve in 1-2 minuti' : 'Modifica inviata: l\'ufficio la riceve in 1-2 minuti') : '';
  }
  function modificabileReg(r) {
    if (r.stato === 'telefono') return true;
    if (S.modificheMancanti || r.annullata || r.stato === 'rifiutata' || r.chiusa || r.tipo === 'rettifica' || inModifica(r)) return false;
    const app = r.app_id != null ? Number(r.app_id) : (r.origine === 'app' && r.id >= 1e9 ? r.id : null);
    return app != null && S.mieApp && S.mieApp.has(app);
  }
  function apriModificaReg(id) {
    const r = trovaReg(id); if (!r || !modificabileReg(r)) return;
    const v = S.voci.find(x => x.id === r.voce_id) || {}, um = esc(v.um || '');
    const f = foglio(`<h2>${esc(v.descrizione || 'Lavorazione')}</h2>
      <p class="nota">Registrata per il <b>${esc(fmt.dataLunga(r.giorno))}</b>: ${num(r.quantita)} ${um}${r.stato === 'telefono' ? ' · ancora sul telefono' : ''}</p>
      <div class="campo"><label for="m-q">Quantità giusta${um ? ' (' + um + ')' : ''}</label>
        <div class="stepper"><button type="button" class="btn vuoto" data-d="-1" aria-label="Meno">−</button>
          <input id="m-q" inputmode="decimal" aria-label="Quantità"><button type="button" class="btn vuoto" data-d="1" aria-label="Più">+</button></div></div>
      <div class="campo"><label for="m-n">Nota (facoltativa)</label><input id="m-n"></div>
      <button class="btn rosso grande" id="m-ok">Salva la modifica</button>
      <button class="btn vuoto grande" id="m-el" style="color:var(--rosso)">Elimina questa registrazione</button>
      <button class="btn vuoto grande" id="m-no">Annulla</button>
      ${r.stato === 'telefono' ? '' : '<p class="nota">L\'ufficio vede la modifica con la tua firma: la registrazione vecchia resta nello storico, barrata.</p>'}`);
    const q = $('#m-q', f.el); q.value = String(Number(r.quantita)).replace('.', ','); $('#m-n', f.el).value = r.nota || '';
    $$('[data-d]', f.el).forEach(b => b.onclick = () => { const n = leggiNumero(q.value) || 0; q.value = String(Math.max(0, n + Number(b.dataset.d))).replace('.', ','); });
    $('#m-no', f.el).onclick = f.chiudi;
    const fatto = async msg => { f.chiudi(); await aggiornaCoda(); try { await caricaAvanzamento(); } catch {} avanzamentoPagina(); avviso(msg); };
    const invia = async dati => {
      const v0 = { tipo: 'modavz', voce: v.descrizione, dati: { avanzamento_id: r.id, app_id: Number(r.app_id != null ? r.app_id : r.id), ...dati }, cantiereId: S.cantiereId, giorno: r.giorno };
      return oraOInCoda(v0);
    };
    $('#m-ok', f.el).onclick = async () => {
      const n = leggiNumero(q.value), nota = $('#m-n', f.el).value.trim();
      if (!(n > 0)) return avviso('Scrivi una quantità maggiore di zero. Per toglierla del tutto usa "Elimina".', { errore: true });
      if (n === Number(r.quantita) && nota === (r.nota || '')) return f.chiudi();
      const b = $('#m-ok', f.el); b.disabled = true; b.textContent = 'Invio…';
      try {
        if (r.coda) { r.coda.dati = { ...r.coda.dati, quantita: n, nota }; await CODA.aggiorna(r.coda); return fatto('Registrazione cambiata (è ancora sul telefono)'); }
        const x = await invia({ azione: 'modifica', quantita: n, nota });
        fatto(x && x.inCoda ? 'Modifica salvata sul telefono: parte appena c\'è campo' : 'Modifica inviata all\'ufficio');
      } catch (err) { b.disabled = false; b.textContent = 'Salva la modifica'; errore(err); }
    };
    $('#m-el', f.el).onclick = async () => {
      f.chiudi();
      if (!await conferma(`Eliminare la registrazione di ${num(r.quantita)} ${v.um || ''} (${v.descrizione || 'lavorazione'})?`, 'Elimina')) return;
      try {
        if (r.coda) { await CODA.togli(r.coda.id); return fatto('Registrazione eliminata dal telefono'); }
        const x = await invia({ azione: 'elimina' });
        fatto(x && x.inCoda ? 'Eliminazione salvata sul telefono: parte appena c\'è campo' : 'Eliminazione inviata all\'ufficio');
      } catch (err) { errore(err); }
    };
  }
  // tocco o pressione lunga su una riga della lista (anche nelle finestre)
  function collegaRegistrazioni(dove, prima) {
    $$('[data-reg]', dove).forEach(li => {
      let timer = null, lungo = false;
      const apri = () => { if (prima) prima(); apriModificaReg(li.dataset.reg); };
      li.onclick = () => { if (lungo) { lungo = false; return; } apri(); };
      li.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); apri(); } };
      li.oncontextmenu = e => e.preventDefault();
      li.addEventListener('touchstart', () => { lungo = false; timer = setTimeout(() => { lungo = true; if (navigator.vibrate) navigator.vibrate(15); apri(); }, 550); }, { passive: true });
      ['touchend', 'touchmove', 'touchcancel'].forEach(ev => li.addEventListener(ev, () => clearTimeout(timer), { passive: true }));
    });
  }
  function storiaVoce(v) {
    if (!v) return;
    const k = contiVoce(v);
    const f = foglio(`<h2>${esc(v.descrizione)}</h2>${completo() ? `<p class="nota">Previsti ${num(k.prev)} · eseguiti ${num(k.fatti)} · residui ${num(k.residui)} ${esc(v.um || '')}</p>` : ''}
      ${elencoRegistrazioni(v.id)}<p class="nota">Le registrazioni di altri o dell'ufficio, e quelle di un mese già chiuso con il SAL, le corregge solo l'ufficio.</p>`);
    collegaRegistrazioni(f.el, f.chiudi);
  }
  function registraVoce(v) {
    if (!v) return;
    const k = contiVoce(v), um = esc(v.um || '');
    const f = foglio(`<h2>${esc(v.descrizione)}</h2>
      <p class="nota">Giornata: <b>${esc(fmt.dataLunga(S.giorno))}</b>${completo() ? ` · residui ${num(k.residui)} ${um}` : ''}</p>
      <div class="campo"><label for="r-q">Quanti ne avete fatti${um ? ' (' + um + ')' : ''}?</label>
        <div class="stepper"><button type="button" class="btn vuoto" data-d="-1" aria-label="Meno">−</button>
          <input id="r-q" inputmode="decimal" value="1" aria-label="Quantità"><button type="button" class="btn vuoto" data-d="1" aria-label="Più">+</button></div></div>
      <div class="campo"><label for="r-n">Nota (facoltativa)</label><input id="r-n" placeholder="es. tratto km 12+300 – 12+340"></div>
      <button class="btn rosso grande" id="r-ok">Salva</button><button class="btn vuoto grande" id="r-no">Annulla</button>`);
    const q = $('#r-q', f.el);
    $$('[data-d]', f.el).forEach(b => b.onclick = () => { const n = leggiNumero(q.value) || 0; q.value = String(Math.max(0, n + Number(b.dataset.d))).replace('.', ','); });
    $('#r-no', f.el).onclick = f.chiudi;
    $('#r-ok', f.el).onclick = async () => {
      const n = leggiNumero(q.value);
      if (!(n > 0)) return avviso('Scrivi una quantità maggiore di zero, es. 2 oppure 12,5.', { errore: true });
      const oltre = completo() && n > k.residui - k.attesa + 1e-9;
      if (oltre && !await conferma(`Così superate il previsto (residui ${num(Math.max(0, k.residui - k.attesa))} ${v.um || ''}). Mando la quantità all'ufficio come richiesta da approvare?`, 'Manda la richiesta')) return;
      const b = $('#r-ok', f.el); b.disabled = true; b.textContent = 'Invio…';
      try {
        const r = await oraOInCoda({ tipo: 'quantita', voce: v.descrizione, dati: { cantiere_id: S.cantiereId, voce_id: v.id, giorno: S.giorno, quantita: n, nota: $('#r-n', f.el).value.trim() }, cantiereId: S.cantiereId, giorno: S.giorno });
        f.chiudi();
        if (!(r && r.inCoda)) await caricaAvanzamento().catch(() => {});
        avanzamentoPagina();
        avviso(r && r.inCoda ? 'Quantità salvata sul telefono: parte appena c\'è campo' : 'Quantità mandata: l\'ufficio la controlla e la accetta');
      } catch (err) { b.disabled = false; b.textContent = 'Salva'; errore(err); }
    };
  }

  // ---------- Squadra del cantiere e documenti dei dipendenti ----------
  function squadraPagina() {
    const sq = squadraQui(), elenco = sq.length ? sq : S.lavoratori;
    const ordinati = [...elenco].sort((a, b) => (documentiDi(b.id).scaduti.length - documentiDi(a.id).scaduti.length) || (capo(b.id) - capo(a.id)) || `${a.cognome} ${a.nome}`.localeCompare(`${b.cognome} ${b.nome}`));
    const conScaduti = elenco.filter(l => documentiDi(l.id).scaduti.length).length;
    const el = pagina('Squadra e documenti', `
      ${sq.length ? '' : '<p class="sola-lettura">L\'ufficio non ha ancora composto la squadra di questo cantiere: vedi tutti i dipendenti.</p>'}
      <div class="contatori"><div class="contatore"><b>${elenco.length}</b><span>${sq.length ? 'nella squadra' : 'dipendenti'}</span></div>
        <div class="contatore ${conScaduti ? 'rosso' : ''}"><b>${conScaduti}</b><span>con documenti scaduti</span></div></div>
      ${conScaduti ? '<p class="nota">Chi ha documenti scaduti (visita medica, formazione, patentini…) non dovrebbe lavorare finché non li rinnova. Avvisa l\'ufficio o carica il documento nuovo.</p>' : ''}
      <ul class="lista">${ordinati.map(l => { const d = documentiDi(l.id); return `<li class="${d.scaduti.length ? 'riga-scaduta' : ''}"><div class="chi">
          <b>${esc(l.cognome)} ${esc(l.nome)}${capo(l.id) ? ' <span class="capo">caposquadra</span>' : ''}</b>
          ${l.mansione || l.qualifica ? `<span class="stato">${esc(l.mansione || l.qualifica)}</span>` : ''}
          ${badgeDoc(l.id) || (d.tutti.length ? '<span class="stato dentro">Documenti in regola</span>' : '<span class="stato">Nessun documento registrato</span>')}</div>
          <button class="btn vuoto piccolo" data-doc="${l.id}">Carica</button></li>`; }).join('') || '<li class="vuota">Nessun dipendente.</li>'}</ul>
      <p class="nota">Le scadenze arrivano dal gestionale dell'ufficio. Il documento che carichi arriva in ufficio e aggiorna le scadenze.</p>`);
    $$('[data-doc]', el).forEach(b => b.onclick = () => { S.docPer = Number(b.dataset.doc); location.hash = 'caricadoc'; });
  }

  // ---------- Dotazioni: verifica (presente / mancante) e segnalazioni ----------
  const TIPI_SEGN = [['smarrimento', 'Smarrimento', '❓'], ['furto', 'Furto', '🚨'], ['rottura', 'Rottura', '💥'], ['usura', 'Usura', '🧤'], ['mancanza', 'Mancanza', '➖'], ['sostituzione', 'Sostituzione necessaria', '🔁']];
  const ESITI = { da_verificare: ['In attesa dell\'ufficio', ''], approvata: ['Approvata', 'dentro'], respinta: ['Respinta', 'fuori'], completata: ['Completata: consegnato', 'dentro'] };
  const dotazioniDi = id => S.dotazioni.filter(d => d.lavoratore_id === id && d.stato === 'attivo');
  // i kit (o gli articoli singoli) di un dipendente, in una riga: "KIT OPERAIO STANDARD · Casco"
  const kitDi = id => { const d = S.dotazioni.filter(x => x.lavoratore_id === id && x.stato === 'attivo'); const kit = [...new Set(d.map(x => x.kit).filter(Boolean))]; return kit.length ? kit.join(' · ') : `${d.length} ${d.length === 1 ? 'articolo' : 'articoli'}`; };
  const verificatoOggi = id => S.verificheOggi.some(v => v.lavoratore_id === id) || S.coda.some(x => x.tipo === 'verifica' && x.dati.lavoratore_id === id && x.cantiereId === S.cantiereId && x.giorno === oggi());
  // chi c'è oggi in cantiere (ha timbrato qui) o è nella squadra: è chi si verifica
  const personeDotazioni = () => {
    const ids = new Set([...S.timb.filter(t => t.cantiere_id === S.cantiereId).map(t => t.lavoratore_id), ...squadraQui().map(l => l.id)]);
    const l = S.lavoratori.filter(x => ids.has(x.id));
    return (l.length ? l : S.lavoratori.filter(x => dotazioniDi(x.id).length)).sort((a, b) => `${a.cognome} ${a.nome}`.localeCompare(`${b.cognome} ${b.nome}`));
  };
  const daVerificareOggi = () => S.giorno === oggi() ? personeDotazioni().filter(l => dotazioniDi(l.id).length && !verificatoOggi(l.id)) : [];
  function dotazioniPagina() {
    const persone = personeDotazioni(), presentiOggi = new Set(S.timb.filter(t => t.cantiere_id === S.cantiereId).map(t => t.lavoratore_id));
    const nome = l => `${l.cognome} ${l.nome}`;
    S.mieSegnalazioni.filter(x => x.stato !== 'da_verificare').forEach(x => memo.scrivi('esito-visto:' + x.id, true));
    // chi ha dotazioni ma non è in questo cantiere: in fondo, in un elenco a parte (così ogni kit assegnato si trova)
    const qui = new Set(persone.map(l => l.id));
    const altri = S.lavoratori.filter(l => !qui.has(l.id) && S.dotazioni.some(x => x.lavoratore_id === l.id)).sort((a, b) => nome(a).localeCompare(nome(b)));
    const STATO_DOT = { attivo: '', smarrito: 'smarrito', rubato: 'rubato', rotto: 'rotto', usurato: 'usurato', mancante: 'mancante', restituito: 'restituito', sostituito: 'sostituito', da_sostituire: 'da sostituire' };
    // una scheda per dipendente: si apre e mostra, kit per kit, tutti gli articoli; su ognuno "Segnala"
    function schedaPersona(l) {
      const tutte = S.dotazioni.filter(x => x.lavoratore_id === l.id && !['restituito', 'sostituito'].includes(x.stato)), ok = verificatoOggi(l.id);
      const gruppi = new Map(); for (const x of tutte) { const k = x.kit || 'Articoli singoli'; if (!gruppi.has(k)) gruppi.set(k, []); gruppi.get(k).push(x); }
      const attesa = new Set(S.mieSegnalazioni.filter(x => x.stato === 'da_verificare' && x.lavoratore_id === l.id).map(x => x.articolo_id));
      return `<details class="dot-persona"${persone.length === 1 ? ' open' : ''}><summary><div class="chi">
          <b>${esc(nome(l))}</b>
          <span class="stato">${tutte.length ? esc(kitDi(l.id)) : 'nessuna dotazione registrata'}${presentiOggi.has(l.id) ? ' · presente oggi' : ''}</span>
          ${tutte.some(x => x.stato !== 'attivo') ? '<span class="stato fuori">pezzi da sostituire</span>' : ''}
          ${ok ? '<span class="stato dentro">✓ verificato oggi</span>' : ''}</div><span class="dot-apri" aria-hidden="true">›</span></summary>
        ${[...gruppi].map(([k, voci]) => `<div class="dot-gruppo"><h4>${k === 'Articoli singoli' ? esc(k) : '📦 ' + esc(k)}</h4><ul class="lista">${voci.map(x => `<li>
          <div class="chi"><b>${esc(x.articolo)}</b><span class="stato">${num(x.quantita)} ${esc(x.um || '')}${x.data_consegna ? ' · consegnato il ' + esc(fmt.data(String(x.data_consegna).slice(0, 10))) : ''}</span>
            ${x.stato !== 'attivo' ? `<span class="stato fuori">${esc(STATO_DOT[x.stato] || x.stato)}</span>` : ''}${attesa.has(x.articolo_id) ? '<span class="stato">⏳ segnalazione in attesa dell\'ufficio</span>' : ''}</div>
          <button class="btn vuoto piccolo" data-segv="${x.id}" data-l="${l.id}">Segnala</button></li>`).join('')}</ul></div>`).join('') || '<p class="vuota" style="padding:10px 0">Nessun articolo consegnato.</p>'}
        <div class="dot-azioni">${tutte.length ? `<button class="btn ${ok ? 'vuoto' : 'rosso'}" data-ver="${l.id}">Verifica tutto</button>` : ''}<button class="btn vuoto" data-seg="${l.id}">Altra segnalazione</button></div>
      </details>`;
    }
    const el = pagina('Dotazioni (DPI)', `
      ${S.dotMancante ? '<p class="sola-lettura">Le dotazioni non sono ancora attive su questo collegamento: l\'ufficio deve aggiornare il collegamento dell\'app (script Supabase). Intanto puoi comunque inviare le segnalazioni.</p>' : ''}
      ${S.kit.length ? `<details class="dot-kit"><summary><b>Kit dell'azienda</b> (${S.kit.length}) – cosa contiene ognuno</summary><ul class="lista">${S.kit.map(k => `<li><div class="chi"><b>📦 ${esc(k.nome)}</b>
          <span class="stato">${esc(k.contenuto || 'vuoto')}</span>${k.descrizione ? `<span class="stato">${esc(k.descrizione)}</span>` : ''}</div></li>`).join('')}</ul></details>` : ''}
      <p class="nota">Per ogni dipendente presente controlla che abbia casco, scarpe, guanti e il resto: <b>Presente</b> o <b>Mancante</b>. Se manca o si rompe qualcosa, <b>segnalalo</b>: l'ufficio lo sostituisce.</p>
      <div class="dot-persone">${persone.map(schedaPersona).join('') || '<p class="vuota">Nessun dipendente in questo cantiere.</p>'}</div>
      ${altri.length ? `<details class="dot-kit dot-altri"><summary><b>Altri dipendenti con dotazioni</b> (${altri.length})</summary><div class="dot-persone">${altri.map(schedaPersona).join('')}</div></details>` : ''}
      <button class="btn vuoto grande" id="dot-segnala" style="margin-top:12px">Nuova segnalazione</button>
      ${S.mieSegnalazioni.length ? `<h3 style="margin:18px 0 6px">Le tue segnalazioni</h3><ul class="lista">${S.mieSegnalazioni.slice(0, 15).map(x => { const l = S.lavoratori.find(z => z.id === x.lavoratore_id), a = S.dotazioni.find(z => z.articolo_id === x.articolo_id), e = ESITI[x.stato] || [x.stato, ''];
        return `<li><div class="chi"><b>${esc((TIPI_SEGN.find(t => t[0] === x.tipo) || [0, x.tipo])[1])}${a ? ' · ' + esc(a.articolo) : ''}</b><span class="stato">${l ? esc(nome(l)) + ' · ' : ''}${fmt.data(String(x.creato_il).slice(0, 10))}</span>
          <span class="stato ${e[1]}">${esc(e[0])}${x.esito_note ? ' – ' + esc(x.esito_note) : ''}</span></div></li>`; }).join('')}</ul>` : ''}
      <p class="nota">Tutto quello che invii arriva in ufficio con la tua firma, il cantiere, la data e l'ora.</p>`);
    $$('[data-ver]', el).forEach(b => b.onclick = () => verificaDotazioni(Number(b.dataset.ver)));
    $$('[data-seg]', el).forEach(b => b.onclick = () => segnalaDotazione(Number(b.dataset.seg)));
    $$('[data-segv]', el).forEach(b => b.onclick = () => segnalaDotazione(Number(b.dataset.l), Number(b.dataset.segv)));
    $('#dot-segnala', el).onclick = () => segnalaDotazione(null);
  }
  function verificaDotazioni(lavId) {
    const l = S.lavoratori.find(x => x.id === lavId), d = dotazioniDi(lavId);
    const f = foglio(`<h2>Verifica – ${esc(l.cognome)} ${esc(l.nome)}</h2>
      <p class="nota">Per ogni articolo tocca <b>Presente</b> o <b>Mancante</b>.</p>
      <ul class="lista dot-check">${d.map(x => `<li data-v="${x.id}"><div class="chi"><b>${esc(x.articolo)}</b><span class="stato">${num(x.quantita)} ${esc(x.um || '')}${x.kit ? ' · ' + esc(x.kit) : ''}</span></div>
        <div class="dot-scelta"><button type="button" class="scelta" data-p="1">○ Presente</button><button type="button" class="scelta" data-p="0">○ Mancante</button></div></li>`).join('')}</ul>
      <button type="button" class="btn vuoto piccolo" id="dv-tutti" style="margin:8px 0">Tutto presente</button>
      <div class="campo"><label for="dv-note">Note (facoltative)</label><input id="dv-note" maxlength="300"></div>
      <button class="btn rosso grande" id="dv-ok">Conferma la verifica</button><button class="btn vuoto grande" id="dv-no">Annulla</button>`);
    const scelte = new Map();
    const segna = (li, p) => { scelte.set(Number(li.dataset.v), p); $$('[data-p]', li).forEach(b => { const on = b.dataset.p === (p ? '1' : '0'); b.classList.toggle('attiva', on); b.textContent = (on ? '● ' : '○ ') + (b.dataset.p === '1' ? 'Presente' : 'Mancante'); }); };
    $$('li[data-v]', f.el).forEach(li => $$('[data-p]', li).forEach(b => b.onclick = () => segna(li, b.dataset.p === '1')));
    $('#dv-tutti', f.el).onclick = () => $$('li[data-v]', f.el).forEach(li => segna(li, true));
    $('#dv-no', f.el).onclick = f.chiudi;
    $('#dv-ok', f.el).onclick = async () => {
      if (scelte.size < d.length) return avviso(`Manca la scelta per ${d.length - scelte.size} ${d.length - scelte.size === 1 ? 'articolo' : 'articoli'}: tocca Presente o Mancante.`, { errore: true });
      const righe = d.map(x => ({ voce_id: x.id, articolo_id: x.articolo_id, articolo: x.articolo, quantita: Number(x.quantita), presente: scelte.get(x.id) }));
      const b = $('#dv-ok', f.el); b.disabled = true;
      try {
        const r = await oraOInCoda({ tipo: 'verifica', chi: `${l.cognome} ${l.nome}`, cantiereId: S.cantiereId, giorno: oggi(), utente: io(),
          dati: { cantiere_id: S.cantiereId, lavoratore_id: lavId, righe, note: $('#dv-note', f.el).value.trim() } });
        f.chiudi();
        const m = righe.filter(x => !x.presente).length;
        avviso(r && r.inCoda ? 'Senza rete: la verifica parte appena torna il campo' : m ? `Verifica inviata: ${m} ${m === 1 ? 'mancante segnalato' : 'mancanti segnalati'} all'ufficio` : 'Verifica inviata: tutto presente');
        if (!(r && r.inCoda)) S.verificheOggi.push({ lavoratore_id: lavId, eseguita_il: new Date().toISOString() });
        dotazioniPagina();
      } catch (e) { b.disabled = false; avviso(e.message || 'Non inviato', { errore: true }); }
    };
  }
  function segnalaDotazione(lavId, voceScelta) {
    const persone = personeDotazioni().length ? personeDotazioni() : S.lavoratori;
    const articoliDi = id => { const l = id ? dotazioniDi(id) : []; const tutti = [...new Map(S.dotazioni.map(x => [x.articolo_id, x])).values()];
      return [...l.map(x => ({ v: x.articolo_id, voce: x.id, t: x.articolo })), ...tutti.filter(x => !l.some(y => y.articolo_id === x.articolo_id)).map(x => ({ v: x.articolo_id, voce: null, t: x.articolo + ' (non in dotazione)' }))]; };
    const f = foglio(`<h2>Segnalazione dotazioni</h2>
      <div class="campo"><label for="sd-l">Dipendente</label><select id="sd-l"><option value="">— scegli —</option>${persone.map(l => `<option value="${l.id}" ${l.id === lavId ? 'selected' : ''}>${esc(l.cognome)} ${esc(l.nome)}</option>`).join('')}</select></div>
      <div class="campo"><label for="sd-a">Articolo</label><select id="sd-a"></select></div>
      <div class="campo"><span class="campo-titolo">Cosa è successo?</span><div class="scelte">${TIPI_SEGN.map(([k, t, i]) => `<button type="button" class="scelta" data-t="${k}"><span>${i}</span>${esc(t)}</button>`).join('')}</div></div>
      <div class="campo"><label for="sd-q">Quantità</label><input id="sd-q" type="number" inputmode="decimal" min="1" step="1" value="1"></div>
      <div class="campo"><label for="sd-m">Motivazione</label><input id="sd-m" maxlength="300" placeholder="es. caduto dal ponteggio"></div>
      <div class="campo"><label for="sd-n">Note (facoltative)</label><input id="sd-n" maxlength="300"></div>
      <div class="campo"><label for="sd-f">Foto (facoltativa)</label><input id="sd-f" type="file" accept="image/*" capture="environment"></div>
      <button class="btn rosso grande" id="sd-ok">Invia la segnalazione</button><button class="btn vuoto grande" id="sd-no">Annulla</button>`);
    let tipo = '';
    const art = () => { const id = Number($('#sd-l', f.el).value); const l = articoliDi(id); $('#sd-a', f.el).innerHTML = l.length ? '<option value="">— scegli —</option>' + l.map(x => `<option value="${x.v}" data-voce="${x.voce || ''}">${esc(x.t)}</option>`).join('') : '<option value="">Nessun articolo registrato</option>'; };
    art(); $('#sd-l', f.el).onchange = art;
    if (voceScelta) { const o = [...$('#sd-a', f.el).options].find(o => Number(o.dataset.voce) === voceScelta); if (o) o.selected = true;
      const d = S.dotazioni.find(x => x.id === voceScelta); if (d) { $('#sd-q', f.el).value = 1; $('#sd-q', f.el).max = Number(d.quantita) || ''; } }
    $$('[data-t]', f.el).forEach(b => b.onclick = () => { tipo = b.dataset.t; $$('[data-t]', f.el).forEach(x => x.classList.toggle('attiva', x === b)); });
    $('#sd-no', f.el).onclick = f.chiudi;
    $('#sd-ok', f.el).onclick = async () => {
      const l = Number($('#sd-l', f.el).value), sel = $('#sd-a', f.el), a = Number(sel.value) || null, q = Number(String($('#sd-q', f.el).value).replace(',', '.'));
      if (!l) return avviso('Scegli il dipendente.', { errore: true });
      if (!tipo) return avviso('Tocca cosa è successo (smarrimento, rottura…).', { errore: true });
      if (!(q > 0)) return avviso('Scrivi la quantità.', { errore: true });
      const b = $('#sd-ok', f.el); b.disabled = true;
      try {
        const file0 = $('#sd-f', f.el).files[0], lav = S.lavoratori.find(x => x.id === l);
        let blob = null; if (file0) { const fc = await comprimi(file0); blob = new File([fc], fc.name || file0.name || 'foto.jpg', { type: fc.type || file0.type || 'image/jpeg' }); }
        const voce = Number((sel.selectedOptions[0] || {}).dataset ? sel.selectedOptions[0].dataset.voce : '') || null;
        const r = await oraOInCoda({ tipo: 'segnalazione', chi: lav ? `${lav.cognome} ${lav.nome}` : '', cantiereId: S.cantiereId, giorno: oggi(), utente: io(), blob, nome: file0 ? file0.name : '',
          titolo: `Foto segnalazione ${tipo}${lav ? ' – ' + lav.cognome + ' ' + lav.nome : ''}`,
          dati: { cantiere_id: S.cantiereId, lavoratore_id: l, articolo_id: a, voce_id: voce, tipo, quantita: q, motivazione: $('#sd-m', f.el).value.trim(), note: $('#sd-n', f.el).value.trim() } });
        f.chiudi(); avviso(r && r.inCoda ? 'Senza rete: la segnalazione parte appena torna il campo' : 'Segnalazione inviata all\'ufficio');
        if (!(r && r.inCoda)) { try { await caricaDotazioni(); } catch {} }
        dotazioniPagina();
      } catch (e) { b.disabled = false; avviso(e.message || 'Non inviata', { errore: true }); }
    };
  }

  // ---------- Dove sono i mezzi (GPS SafeFleet, tramite il gestionale) ----------
  const minuti = v => v ? (Date.now() - new Date(v)) / 6e4 : Infinity;
  function durata(v) { const m = minuti(v); if (m < 60) return Math.max(1, Math.round(m)) + ' min'; if (m < 48 * 60) return Math.round(m / 60) + ' ore'; return Math.round(m / 1440) + ' giorni'; }
  function statoMezzo(p) {
    if (!p || p.lat == null) return { classe: 'nessuno', testo: 'Nessuna posizione' };
    const contatto = p.contatto_il || p.rilevato_il || p.aggiornato_il;
    if (Number(p.velocita) > 3 && minuti(contatto) <= 60) return { classe: 'mov', testo: `In movimento · ${Math.round(p.velocita)} km/h` };
    const da = p.rilevato_il && minuti(p.rilevato_il) >= 5 ? ' da ' + durata(p.rilevato_il) : '';
    if (minuti(contatto) > 60) return { classe: 'vecchio', testo: `Fermo${da} · ultima posizione nota` };
    return { classe: 'fermo', testo: 'Fermo' + da };
  }
  const distanzaKm = (a, b, c, d) => { const r = Math.PI / 180, x = (d - b) * r * Math.cos((a + c) / 2 * r), y = (c - a) * r; return Math.sqrt(x * x + y * y) * 6371; };
  async function posizioniPagina() {
    const el = pagina('Dove sono i mezzi', '<div class="caricamento" style="padding:30px 0">Carico le posizioni…</div>');
    try { S.gps = await facoltativo('gps', () => db.lista('mezzi_gps', { sel: 'mezzo_id,lat,lng,velocita,stato,rilevato_il,contatto_il,indirizzo,aggiornato_il' })); } catch (e) { return errore(e); }
    let io = null, cerca = '';
    const disegnaGps = () => {
      const perMezzo = new Map(S.gps.map(g => [g.mezzo_id, g]));
      let righe = S.mezzi.map(m => ({ m, p: perMezzo.get(m.id) })).filter(x => x.p && x.p.lat != null);
      const q = cerca.trim().toLowerCase();
      if (q) righe = righe.filter(x => `${x.m.nome} ${x.m.targa || ''} ${x.p.indirizzo || ''}`.toLowerCase().includes(q));
      if (io) righe.forEach(x => { x.km = distanzaKm(io.lat, io.lng, x.p.lat, x.p.lng); });
      righe.sort((a, b) => io ? a.km - b.km : a.m.nome.localeCompare(b.m.nome));
      const senza = S.mezzi.filter(m => m.tipo !== 'attrezzatura' && !(perMezzo.get(m.id) && perMezzo.get(m.id).lat != null)).length;
      $('#g-lista', el).innerHTML = righe.length ? righe.map(({ m, p, km }) => { const st = statoMezzo(p); return `<li><div class="chi">
          <b>${esc(m.nome)}${m.targa ? ` <span class="stato">${esc(m.targa)}</span>` : ''}</b>
          <span class="gps-stato ${st.classe}"><i></i>${esc(st.testo)}</span>
          ${p.indirizzo ? `<span class="stato">📍 ${esc(p.indirizzo)}</span>` : ''}
          <span class="stato">Rilevato ${esc(durata(p.rilevato_il || p.aggiornato_il))} fa${km != null ? ` · a ${km < 1 ? Math.round(km * 1000) + ' m' : km.toLocaleString('it-IT', { maximumFractionDigits: 1 }) + ' km'} da te` : ''}</span></div>
          <a class="btn vuoto piccolo" href="https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}" target="_blank" rel="noopener">Mappa</a></li>`; }).join('')
        : `<li class="vuota">${q ? 'Nessun mezzo corrisponde.' : 'Nessuna posizione: l\'ufficio deve collegare il GPS (SafeFleet) nel gestionale.'}</li>`;
      $('#g-nota', el).textContent = senza ? `${senza} mezzi senza GPS non compaiono.` : '';
    };
    el.innerHTML = `<div class="carica"><button class="btn vuoto" id="g-vicini">Ordina per distanza da me</button><button class="btn vuoto" id="g-agg">${svg(ICONE.aggiorna, 18)} Aggiorna</button></div>
      <div class="campo"><label for="g-cerca">Cerca mezzo</label><input id="g-cerca" type="search" placeholder="Nome, targa o luogo" autocomplete="off"></div>
      <ul class="lista" id="g-lista"></ul><p class="nota" id="g-nota"></p>
      <p class="nota">Posizioni dal GPS SafeFleet, aggiornate dal gestionale dell'ufficio circa ogni minuto. "Mappa" apre Google Maps sul punto.</p>`;
    disegnaGps();
    $('#g-cerca', el).oninput = e => { cerca = e.target.value; disegnaGps(); };
    $('#g-agg', el).onclick = () => posizioniPagina();
    $('#g-vicini', el).onclick = () => {
      if (!navigator.geolocation) return avviso('Questo telefono non dà la posizione.', { errore: true });
      const b = $('#g-vicini', el); b.disabled = true; b.textContent = 'Rilevo la tua posizione…';
      navigator.geolocation.getCurrentPosition(pos => { io = { lat: pos.coords.latitude, lng: pos.coords.longitude }; b.textContent = 'Ordinati per distanza'; disegnaGps(); },
        () => { b.disabled = false; b.textContent = 'Ordina per distanza da me'; avviso('Posizione non disponibile.', { errore: true }); }, { timeout: 15000, maximumAge: 300000 });
    };
  }

  // ---------- Carica un documento di un dipendente (letto da solo, gratis) ----------
  const TIPI_PERSONALI = ["Carta d'identità", 'Patente di guida', 'Permesso di soggiorno', 'Tessera sanitaria / codice fiscale'];
  const tipiDoc = () => [...new Set([...TIPI_PERSONALI, ...((window.App && App.TIPI_GRIGLIA) || ['UNILAV', 'Visita medica (idoneità)', 'Formazione art. 37 (rischio alto)']), 'Altro'])];
  // lettura delle foto sul telefono (Tesseract, gratuito): la prima volta scarica il dizionario italiano, poi resta sul telefono
  let tesseract = null;
  function caricaTesseract() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    if (tesseract) return tesseract;
    tesseract = new Promise((ok, ko) => {
      const sc = document.createElement('script'); sc.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
      sc.onload = () => ok(window.Tesseract); sc.onerror = () => { tesseract = null; ko(new Error('Lettore di testo non scaricato: serve internet.')); };
      document.head.appendChild(sc);
    });
    return tesseract;
  }
  if (window.App) App.ocrFoto = async blob => {
    const T = await caricaTesseract();
    const w = await T.createWorker('ita');
    try { const r = await w.recognize(blob); return String((r && r.data && r.data.text) || ''); } finally { w.terminate(); }
  };
  function caricaDocPagina() {
    const sq = squadraQui(), altri = S.lavoratori.filter(l => !inSquadra(l.id));
    const opz = l => `<option value="${l.id}" ${l.id === S.docPer ? 'selected' : ''}>${esc(l.cognome)} ${esc(l.nome)}</option>`;
    const el = pagina('Documento dipendente', `
      <form class="pannello" id="dl-form" novalidate>
        <div class="campo"><label for="dl-lav">Dipendente</label><select id="dl-lav" required><option value="">Scegli…</option>
          ${sq.length ? `<optgroup label="Squadra di questo cantiere">${sq.map(opz).join('')}</optgroup><optgroup label="Altri">${altri.map(opz).join('')}</optgroup>` : S.lavoratori.map(opz).join('')}</select></div>
        <div class="campo"><label for="dl-tipo">Tipo di documento</label><select id="dl-tipo"><option value="">Riconoscilo da solo</option>${tipiDoc().map(t => `<option>${esc(t)}</option>`).join('')}</select></div>
        <div class="carica"><label class="btn rosso">Scatta foto<input id="dl-scatta" type="file" accept="image/*" capture="environment" hidden></label>
          <label class="btn vuoto">Foto o PDF<input id="dl-file" type="file" accept="image/*,application/pdf" hidden></label></div>
        <p class="nota" id="dl-stato">Fotografa il documento dritto, vicino e con buona luce: data e scadenza si leggono da sole.</p>
        <div id="dl-dati" class="nascosto">
          <div class="campo"><label for="dl-num">Numero</label><input id="dl-num" autocomplete="off" style="text-transform:uppercase"></div>
          <div class="campo"><label for="dl-ril">Data del documento (rilascio, corso, visita)</label><input id="dl-ril" type="date"></div>
          <div class="campo"><label for="dl-scad">Scadenza</label><input id="dl-scad" type="date"></div>
          <div class="campo"><label for="dl-da">Rilasciato da</label><input id="dl-da" autocomplete="off" style="text-transform:uppercase"></div>
          <button class="btn rosso grande" type="submit">Invia all'ufficio</button>
        </div>
      </form>
      <p class="nota">Il documento arriva nel gestionale (scheda del dipendente) e aggiorna le scadenze. Dal cantiere si può solo caricare, non vedere i documenti già salvati.</p>`);
    let file = null, letti = {};
    const f = $('#dl-form', el), stato = $('#dl-stato', el);
    const scelto = async inp => {
      const x = inp.files[0]; inp.value = ''; if (!x) return;
      file = x; letti = {};
      $('#dl-dati', el).classList.remove('nascosto');
      stato.textContent = 'Leggo il documento… (la prima volta può volerci un minuto)';
      try {
        if (!window.App || !App.leggiDocumentoPersonale) throw new Error('lettura automatica non disponibile');
        letti = await App.leggiDocumentoPersonale(file, $('#dl-tipo', el).value) || {};
        if (letti.tipo && !$('#dl-tipo', el).value) $('#dl-tipo', el).value = tipiDoc().includes(letti.tipo) ? letti.tipo : 'Altro';
        if (letti.numero) $('#dl-num', el).value = letti.numero;
        if (letti.rilasciato_il) $('#dl-ril', el).value = letti.rilasciato_il;
        if (letti.scadenza) $('#dl-scad', el).value = letti.scadenza;
        if (letti.rilasciato_da) $('#dl-da', el).value = letti.rilasciato_da;
        const trovati = ['numero', 'rilasciato_il', 'scadenza'].filter(k => letti[k]).length;
        stato.textContent = trovati ? 'Letto: controlla i dati e premi "Invia all\'ufficio".' : 'Non sono riuscito a leggere i dati: scrivili tu (almeno la scadenza) e invia.';
      } catch (e) { stato.textContent = 'Lettura automatica non riuscita (' + (e.message || e) + '): scrivi tu i dati e invia.'; }
      if (!$('#dl-scad', el).value && $('#dl-ril', el).value && App.scadenzaDa) $('#dl-scad', el).value = App.scadenzaDa($('#dl-tipo', el).value, $('#dl-ril', el).value);
    };
    $('#dl-scatta', el).onchange = e => scelto(e.target);
    $('#dl-file', el).onchange = e => scelto(e.target);
    $('#dl-ril', el).onchange = () => { if (!$('#dl-scad', el).value && window.App && App.scadenzaDa) $('#dl-scad', el).value = App.scadenzaDa($('#dl-tipo', el).value, $('#dl-ril', el).value); };
    f.onsubmit = async e => {
      e.preventDefault();
      const lav = Number($('#dl-lav', el).value), tipo = $('#dl-tipo', el).value;
      if (!lav) return avviso('Scegli il dipendente.', { errore: true });
      if (!tipo) return avviso('Scegli il tipo di documento.', { errore: true });
      if (!file) return avviso('Fotografa o scegli il documento.', { errore: true });
      if (!navigator.onLine) return avviso('Serve la rete per inviare il documento.', { errore: true });
      const b = $('button[type=submit]', f); b.disabled = true; b.textContent = 'Invio…';
      try {
        const pronto = await comprimi(file, 2200);
        const percorso = `lavoratori/${lav}/cantiere-${Date.now()}-${nomeSicuro(pronto.name || 'documento')}`;
        await db.caricaFile(percorso, pronto);
        const dati = {}; for (const k of Object.keys(letti)) if (!['testo', 'incerti', 'esempio'].includes(k) && letti[k] !== '' && letti[k] != null) dati[k] = letti[k];
        dati.caricato_dal_cantiere = (S.profilo && (S.profilo.nome || S.profilo.email)) || '';
        const c = cantiere();
        await db.rpc('app_carica_documento', { p: { lavoratore_id: lav, tipo, numero: $('#dl-num', el).value.trim().toUpperCase(), rilasciato_il: $('#dl-ril', el).value || null,
          scadenza: $('#dl-scad', el).value || null, rilasciato_da: $('#dl-da', el).value.trim().toUpperCase(), percorso, nome_file: file.name || pronto.name || 'documento',
          tipo_mime: pronto.type || '', note: `Caricato dall'app di cantiere${c ? ' (' + c.nome + ')' : ''}`, dati } });
        // si aggiorna subito anche l'elenco delle scadenze sul telefono
        if ($('#dl-scad', el).value) { S.docScad.push({ lavoratore_id: lav, tipo, rilasciato_il: $('#dl-ril', el).value || null, scadenza: $('#dl-scad', el).value }); memo.scrivi('copia:docscad', S.docScad); }
        avviso('Documento inviato all\'ufficio'); S.docPer = null; history.back();
      } catch (err) { b.disabled = false; b.textContent = 'Invia all\'ufficio'; errore(err); }
    };
  }

  const PAGINE = {
    coda: codaPagina,
    presenze, mezzi, meteo,
    lavorazioni: testoGiornale('lavorazioni', 'Lavorazioni extra', 'Lavori fatti oggi in più, non previsti nel preventivo', 'es. Rimozione di 20 m di guardrail danneggiato non previsto'),
    materiali: testoGiornale('materiali', 'Materiali e attrezzature', 'Materiali e attrezzature arrivati o usati', 'es. Arrivati 40 paletti C120, usati 25 sacchi di cemento, noleggiato un generatore'),
    note: testoGiornale('note', 'Note e problemi', 'Visite, imprevisti, guasti, richieste all\'ufficio', 'es. Visita del direttore lavori alle 10. Escavatore perde olio.'),
    foto: fotoPagina, documenti: documentiPagina, spese: spesePagina, pasti: pastiPagina, riepilogo,
    avanzamento: avanzamentoPagina, squadra: squadraPagina, posizioni: posizioniPagina, caricadoc: caricaDocPagina, dotazioni: dotazioniPagina
  };

  avvio();
})();
