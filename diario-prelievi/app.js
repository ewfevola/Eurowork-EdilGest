// DIARIO PRELIEVI – app separata dal gestionale.
// Usa gli stessi account per entrare; i prelievi restano su Supabase (tabella dp_prelievi) e non vanno nel gestionale.
// Chi può usarla e chi vede i prelievi di tutti lo decide l'ufficio dalla pagina "Permessi".
(function () {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const euro = n => (Number(n) || 0).toLocaleString('it-IT', { style: 'currency', currency: 'EUR' });
  const oggi = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
  const isoDi = d => { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10); };
  const dataIt = iso => iso ? new Date(iso + 'T12:00:00').toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
  const dataLunga = iso => new Date(iso + 'T12:00:00').toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const leggiImporto = t => { const s = String(t || '').trim().replace(/[€\s]/g, ''); const n = Number(/,/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s); return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN; };
  const memo = { leggi(k, d) { try { const v = localStorage.getItem('dp-' + k); return v == null ? d : JSON.parse(v); } catch { return d; } }, scrivi(k, v) { try { localStorage.setItem('dp-' + k, JSON.stringify(v)); } catch {} } };

  const S = { io: null, permessi: null, periodo: memo.leggi('periodo', 'mese'), da: '', a: '', persona: memo.leggi('persona', ''), righe: [], nomi: new Map(), installa: null };

  // ---------- avvisi e finestre ----------
  function avviso(t, { errore = false, durata = 3500 } = {}) {
    const box = $('#avvisi'); const d = document.createElement('div');
    d.className = 'avviso' + (errore ? ' errore' : ''); d.textContent = t; box.append(d);
    setTimeout(() => d.remove(), durata);
  }
  const errore = e => avviso((e && e.message) || String(e), { errore: true, durata: 6000 });
  function foglio(html) {
    const velo = document.createElement('div'); velo.className = 'velo';
    velo.innerHTML = `<div class="foglio" role="dialog" aria-modal="true">${html}</div>`;
    document.body.append(velo);
    const chiudi = () => velo.remove();
    velo.addEventListener('click', e => { if (e.target === velo) chiudi(); });
    return { el: velo.firstElementChild, chiudi };
  }
  function conferma(testo, si = 'Conferma') {
    return new Promise(ok => {
      const f = foglio(`<h2>${esc(testo)}</h2><button class="btn rosso grande" data-si>${esc(si)}</button><button class="btn vuoto grande" data-no>Annulla</button>`);
      $('[data-si]', f.el).onclick = () => { f.chiudi(); ok(true); };
      $('[data-no]', f.el).onclick = () => { f.chiudi(); ok(false); };
    });
  }

  // ---------- periodo ----------
  const PERIODI = [['settimana', 'Questa settimana'], ['mese', 'Questo mese'], ['mesescorso', 'Mese scorso'], ['anno', 'Quest\'anno'], ['scelto', 'Scegli le date']];
  function intervallo() {
    const d = new Date(), y = d.getFullYear(), m = d.getMonth();
    if (S.periodo === 'settimana') { const l = new Date(d); l.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return [isoDi(l), oggi()]; }
    if (S.periodo === 'mesescorso') return [isoDi(new Date(y, m - 1, 1)), isoDi(new Date(y, m, 0))];
    if (S.periodo === 'anno') return [`${y}-01-01`, `${y}-12-31`];
    if (S.periodo === 'scelto' && S.da && S.a) return S.da <= S.a ? [S.da, S.a] : [S.a, S.da];
    return [isoDi(new Date(y, m, 1)), isoDi(new Date(y, m + 1, 0))];
  }

  // ---------- installazione dell'app (come per l'App Cantiere) ----------
  function boxInstalla() {
    const ua = navigator.userAgent || '';
    if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) return '';
    let t = '';
    if (/FBAN|FBAV|Instagram|WhatsApp|Line\/|Telegram|; wv\)/i.test(ua)) t = '<b>Apri l\'app nel browser</b><span>Sei dentro WhatsApp (o un\'altra app): tocca <b>⋮</b> o <b>…</b> e scegli <b>Apri in Chrome</b> / <b>Apri in Safari</b>.</span>';
    else if (S.installa) t = '<b>Installa l\'app sul telefono</b><span>Si apre con un tocco dall\'icona, come le altre app.</span><button type="button" class="btn rosso" id="b-installa">Installa l\'app</button>';
    else if (/iPhone|iPad|iPod/i.test(ua)) t = '<b>Installa l\'app sull\'iPhone</b><span>Tocca <b>Condividi</b> ⬆︎ in basso, poi <b>Aggiungi alla schermata Home</b>.</span>';
    else if (/Android/i.test(ua)) t = '<b>Installa l\'app sul telefono</b><span>Tocca il menu <b>⋮</b> del browser, poi <b>Installa app</b> (o <b>Aggiungi a schermata Home</b>).</span>';
    return t ? `<div class="installa">${t}</div>` : '';
  }
  function collegaInstalla() {
    const b = $('#b-installa');
    if (b) b.onclick = async () => { const ev = S.installa; if (!ev) return; ev.prompt(); await ev.userChoice.catch(() => {}); S.installa = null; b.closest('.installa').remove(); };
  }

  // ---------- accesso ----------
  // gli account del Diario sono separati da quelli dell'App Cantiere: su Supabase hanno l'email con "+diario" (es. mario+diario@eurowork.it)
  const emailDiario = e => String(e || '').trim().toLowerCase().replace(/^([^@+\s]+)(?:\+[^@]*)?@/, '$1+diario@');
  function accesso(msg) {
    $('#app').innerHTML = `<div class="accesso"><form id="f-acc" novalidate>
      <div class="marchio"><i>€</i> Diario Prelievi</div>
      <p>Accedi con la tua email e la <b>password del Diario</b> (è diversa da quella dell'App Cantiere: te la dà l'ufficio).</p>
      ${msg ? `<p class="msg-err">${esc(msg)}</p>` : ''}
      <label for="a-email">Email</label><input id="a-email" type="email" autocomplete="username" inputmode="email" required>
      <label for="a-pw">Password</label><input id="a-pw" type="password" autocomplete="current-password" required>
      <button class="btn rosso grande" type="submit">Accedi</button>
      ${boxInstalla()}
    </form></div>`;
    collegaInstalla();
    $('#f-acc').onsubmit = async e => {
      e.preventDefault();
      const b = $('button[type=submit]', e.target); b.disabled = true; b.textContent = 'Accesso…';
      try { await db.accedi(emailDiario($('#a-email').value), $('#a-pw').value); await avvio(); }
      catch (x) { b.disabled = false; b.textContent = 'Accedi'; errore(x); }
    };
  }

  async function avvio() {
    if (!db.configurato) { $('#app').innerHTML = '<div class="accesso"><form><h1>Configurazione mancante</h1><p>Manca il file config.js.</p></form></div>'; return; }
    if (!db.collegato) return accesso();
    try { S.permessi = await db.rpc('dp_io'); }
    catch (e) {
      if (e.codice === 'sessione') return accesso();
      if (/dp_io|Could not find|PGRST202/i.test(e.message)) return blocco('App non ancora pronta', 'Su Supabase manca lo script diario-prelievi.sql: chiedi all\'ufficio di lanciarlo.');
      return blocco('Nessuna connessione', 'Per il Diario Prelievi serve internet. Riprova quando c\'è campo.', true);
    }
    if (!S.permessi || !S.permessi.usa) return blocco('Accesso non abilitato', 'Il tuo account non è abilitato al Diario Prelievi. Chiedi all\'ufficio di abilitarlo (nel Diario, pagina "Permessi").');
    S.io = db.utente && db.utente.id;
    if (S.permessi.vede_tutti) { try { S.nomi = new Map((await db.rpc('dp_nomi')).map(x => [x.id, x.nome])); } catch {} }
    else S.persona = '';
    await home();
  }
  function blocco(titolo, testo, riprova) {
    $('#app').innerHTML = `<div class="accesso"><form onsubmit="return false"><div class="marchio"><i>€</i> Diario Prelievi</div><h1>${esc(titolo)}</h1><p>${esc(testo)}</p>
      ${riprova ? '<button type="button" class="btn rosso grande" id="b-riprova">Riprova</button>' : ''}<button type="button" class="btn vuoto grande chiaro" id="b-esci">Esci</button></form></div>`;
    $('#b-esci').onclick = async () => { await db.esci(); accesso(); };
    const r = $('#b-riprova'); if (r) r.onclick = avvio;
  }

  // ---------- pagina principale ----------
  async function carica() {
    const [da, a] = intervallo();
    const q = { gte: { data: da }, lte: { data: a }, ordina: 'data.desc,creato_il.desc' };
    if (!S.permessi.vede_tutti) q.eq = { utente_id: S.io };
    else if (S.persona) q.eq = { utente_id: S.persona };
    S.righe = await db.lista('dp_prelievi', q);
    return [da, a];
  }
  const nomeDi = id => id === S.io ? 'Tu' : (S.nomi.get(id) || 'Collega');

  async function home() {
    let da, a;
    try { [da, a] = await carica(); } catch (e) { if (e.codice === 'sessione') return accesso(); errore(e); [da, a] = intervallo(); S.righe = []; }
    const tot = S.righe.reduce((s, r) => s + Number(r.importo), 0);
    const tutti = S.permessi.vede_tutti && !S.persona;
    const perPersona = tutti ? [...S.righe.reduce((m, r) => m.set(r.utente_id, (m.get(r.utente_id) || 0) + Number(r.importo)), new Map())].sort((x, y) => y[1] - x[1]) : [];
    const giorni = [...new Set(S.righe.map(r => r.data))];
    const nome = (S.permessi.nome || '').split(' ')[0];
    $('#app').innerHTML = `
      <header class="testa"><div class="testa-riga"><div class="marchio"><i>€</i> Prelievi</div>
        <div class="azioni-testa">${S.permessi.gestore ? '<button class="tondo" id="b-permessi" aria-label="Permessi" title="Permessi">⚙︎</button>' : ''}<button class="tondo esci" id="b-esci" title="Esci">Esci</button></div></div>
        <p class="ciao">Ciao${nome ? ', ' + esc(nome) : ''}</p></header>
      <main class="contenuto">
        <section class="totale">
          <span class="etichetta">${esc((PERIODI.find(p => p[0] === S.periodo) || PERIODI[1])[1])} · ${dataIt(da)} – ${dataIt(a)}</span>
          <b>${euro(tot)}</b>
          <span>${S.righe.length} ${S.righe.length === 1 ? 'prelievo' : 'prelievi'}${S.permessi.vede_tutti ? (S.persona ? ' di ' + esc(nomeDi(S.persona)) : ' di tutti') : ''}</span>
        </section>
        <button class="btn rosso grande nuovo" id="b-nuovo">＋ Nuovo prelievo</button>
        <div class="filtri">
          <div class="chips" role="tablist">${PERIODI.map(([k, t]) => `<button role="tab" class="chip ${S.periodo === k ? 'attiva' : ''}" data-periodo="${k}" aria-selected="${S.periodo === k}">${t}</button>`).join('')}</div>
          ${S.periodo === 'scelto' ? `<div class="date"><label>Dal <input type="date" id="f-da" value="${esc(S.da || da)}"></label><label>Al <input type="date" id="f-a" value="${esc(S.a || a)}"></label></div>` : ''}
          ${S.permessi.vede_tutti ? `<label class="persona">Persona <select id="f-persona"><option value="">Tutti</option>${[[S.io, 'Io'], ...[...S.nomi].filter(([id]) => id !== S.io)].map(([id, n]) => `<option value="${esc(id)}" ${S.persona === id ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>` : ''}
        </div>
        ${perPersona.length > 1 ? `<section class="pannello"><h2>Per persona</h2><ul class="per-persona">${perPersona.map(([id, v]) => `<li><span>${esc(nomeDi(id))}</span><b>${euro(v)}</b></li>`).join('')}</ul></section>` : ''}
        ${S.righe.length ? giorni.map(g => { const r = S.righe.filter(x => x.data === g);
          return `<section class="giorno"><h3>${esc(dataLunga(g))}<span>${euro(r.reduce((s, x) => s + Number(x.importo), 0))}</span></h3><ul class="lista">${r.map(x => `<li><button class="riga" data-id="${x.id}">
            <span class="riga-t"><b>${euro(x.importo)}</b><small>${esc(x.nota || 'senza nota')}${tutti ? ' · ' + esc(nomeDi(x.utente_id)) : ''}</small></span><span class="freccia">›</span></button></li>`).join('')}</ul></section>`; }).join('')
          : '<p class="vuota">Nessun prelievo in questo periodo.</p>'}
        ${S.righe.length ? '<button class="btn vuoto grande" id="b-esporta">Scarica il periodo per Excel</button>' : ''}
        <p class="nota centro">I prelievi restano solo in questa app: non vanno nel gestionale.</p>
        ${boxInstalla()}
      </main>`;
    collegaInstalla();
    $('#b-esci').onclick = async () => { if (await conferma('Uscire dal Diario Prelievi?', 'Esci')) { await db.esci(); accesso(); } };
    const bp = $('#b-permessi'); if (bp) bp.onclick = permessi;
    $('#b-nuovo').onclick = () => modulo();
    $$('[data-periodo]').forEach(b => b.onclick = () => { S.periodo = b.dataset.periodo; memo.scrivi('periodo', S.periodo); home(); });
    const fda = $('#f-da'), fa = $('#f-a');
    if (fda) { const cambia = () => { S.da = fda.value; S.a = fa.value; if (S.da && S.a) home(); }; fda.onchange = cambia; fa.onchange = cambia; }
    const fp = $('#f-persona'); if (fp) fp.onchange = () => { S.persona = fp.value; memo.scrivi('persona', S.persona); home(); };
    $$('[data-id]').forEach(b => b.onclick = () => modulo(S.righe.find(r => String(r.id) === b.dataset.id)));
    const be = $('#b-esporta'); if (be) be.onclick = () => esporta(da, a);
  }

  // ---------- nuovo / modifica ----------
  function modulo(r) {
    const mio = !r || r.utente_id === S.io, puo = mio || S.permessi.gestore;
    const f = foglio(`<h2>${r ? (puo ? 'Modifica prelievo' : 'Prelievo') : 'Nuovo prelievo'}</h2>
      ${r && !mio ? `<p class="nota">Registrato da <b>${esc(nomeDi(r.utente_id))}</b></p>` : ''}
      <form id="f-prel" novalidate>
        <label for="p-imp">Importo prelevato (€)</label>
        <input id="p-imp" inputmode="decimal" placeholder="es. 250,00" value="${r ? esc(String(r.importo).replace('.', ',')) : ''}" ${puo ? '' : 'readonly'} required>
        <label for="p-data">Data del prelievo</label>
        <input id="p-data" type="date" value="${esc(r ? r.data : oggi())}" max="${oggi()}" ${puo ? '' : 'readonly'} required>
        <label for="p-nota">Nota (dove, per cosa…)</label>
        <input id="p-nota" maxlength="500" placeholder="es. bancomat Partinico, per gasolio" value="${r ? esc(r.nota) : ''}" ${puo ? '' : 'readonly'}>
        ${puo ? `<button class="btn rosso grande" type="submit">${r ? 'Salva le modifiche' : 'Salva il prelievo'}</button>` : ''}
        ${r && puo ? '<button class="btn vuoto grande btn-elimina" type="button" id="p-elimina">Elimina</button>' : ''}
        <button class="btn vuoto grande" type="button" data-no>${puo ? 'Annulla' : 'Chiudi'}</button>
      </form>`);
    if (!r) setTimeout(() => $('#p-imp', f.el).focus(), 50);
    $('[data-no]', f.el).onclick = f.chiudi;
    const el = $('#p-elimina', f.el);
    if (el) el.onclick = async () => {
      if (!await conferma(`Eliminare il prelievo di ${euro(r.importo)} del ${dataIt(r.data)}?`, 'Elimina')) return;
      try { await db.elimina('dp_prelievi', r.id); f.chiudi(); avviso('Prelievo eliminato'); home(); } catch (e) { errore(e); }
    };
    $('#f-prel', f.el).onsubmit = async e => {
      e.preventDefault();
      const imp = leggiImporto($('#p-imp', f.el).value), data = $('#p-data', f.el).value, nota = $('#p-nota', f.el).value.trim();
      if (!(imp > 0)) { $('#p-imp', f.el).focus(); return avviso('Scrivi l\'importo, es. 250,00', { errore: true }); }
      if (!data) return avviso('Scegli la data', { errore: true });
      const b = $('button[type=submit]', f.el); b.disabled = true;
      try {
        if (r) await db.aggiorna('dp_prelievi', r.id, { importo: imp, data, nota, modificato_il: new Date().toISOString() });
        else await db.inserisci('dp_prelievi', { importo: imp, data, nota });
        f.chiudi(); avviso(r ? 'Prelievo aggiornato' : `Prelievo di ${euro(imp)} salvato`); home();
      } catch (x) { b.disabled = false; errore(x); }
    };
  }

  // ---------- esporta (CSV che Excel apre) ----------
  function esporta(da, a) {
    const tutti = S.permessi.vede_tutti && !S.persona;
    const righe = [['Data', 'Importo', 'Nota', ...(S.permessi.vede_tutti ? ['Persona'] : [])],
      ...[...S.righe].reverse().map(r => [dataIt(r.data), String(Number(r.importo).toFixed(2)).replace('.', ','), r.nota || '', ...(S.permessi.vede_tutti ? [r.utente_id === S.io ? (S.permessi.nome || 'Io') : nomeDi(r.utente_id)] : [])]),
      [], ['Totale', String(S.righe.reduce((s, r) => s + Number(r.importo), 0).toFixed(2)).replace('.', ','), '', ...(tutti ? [''] : [])]];
    const csv = '﻿' + righe.map(r => r.map(c => /[";\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : c).join(';')).join('\r\n');
    const u = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const l = document.createElement('a'); l.href = u; l.download = `Prelievi ${dataIt(da).replace(/\//g, '-')} - ${dataIt(a).replace(/\//g, '-')}.csv`; l.click();
    setTimeout(() => URL.revokeObjectURL(u), 2000);
  }

  // ---------- permessi (solo ufficio) ----------
  async function permessi() {
    let l;
    try { l = await db.rpc('dp_utenti'); } catch (e) { return errore(e); }
    const f = foglio(`<h2>Permessi</h2>
      <p class="nota">Decidi chi può usare il Diario Prelievi e chi vede i prelievi di <b>tutti</b>. Gli account dell'ufficio possono sempre tutto. Le modifiche si salvano subito. Qui compare solo chi ha l'account del Diario: si crea dal gestionale, in Utenti → pulsante <b>App</b>.</p>
      <ul class="lista permessi">${l.map(u => `<li data-u="${esc(u.id)}"><div class="chi"><b>${esc(u.nome)}</b><small>${esc(u.email)}${u.admin ? ' · ufficio' : ''}</small></div>
        ${u.admin ? '<span class="sempre">Sempre</span>' : `<label class="sw"><input type="checkbox" data-k="usa" ${u.puo_usare ? 'checked' : ''}> Usa</label><label class="sw"><input type="checkbox" data-k="vede" ${u.vede_tutti ? 'checked' : ''} ${u.puo_usare ? '' : 'disabled'}> Vede tutti</label>`}</li>`).join('')}</ul>
      <button class="btn vuoto grande" data-no>Chiudi</button>`);
    $('[data-no]', f.el).onclick = () => { f.chiudi(); avvio(); };
    f.el.addEventListener('change', async e => {
      const li = e.target.closest('[data-u]'); if (!li) return;
      const usa = $('[data-k=usa]', li), vede = $('[data-k=vede]', li);
      if (!usa.checked) vede.checked = false;
      vede.disabled = !usa.checked;
      try { await db.rpc('dp_salva_permesso', { p_utente: li.dataset.u, p_usa: usa.checked, p_vede: vede.checked }); avviso('Permesso salvato', { durata: 1500 }); }
      catch (x) { errore(x); }
    });
  }

  // ---------- avvio ----------
  window.addEventListener('sessione-scaduta', () => accesso('Sessione scaduta: accedi di nuovo.'));
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); S.installa = e; if (!$('.installa')) { const box = $('#f-acc') || $('.contenuto'); if (box) { box.insertAdjacentHTML('beforeend', boxInstalla()); collegaInstalla(); } } });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
  avvio();
})();
