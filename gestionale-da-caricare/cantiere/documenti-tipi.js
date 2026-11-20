// Griglia "Documentazione risorse umane": la stessa tabella che l'ufficio usava in Excel,
// con i documenti di ogni dipendente divisi in Documentazione generica, Nomine, Attestati e patentini.
// mostra: 'scadenza' (data di scadenza), 'data' (data del documento), 'contratto' (UNILAV: scadenza o "indeterminato"), 'campo' (testo dell'anagrafica)
(function () {
  const { $, esc, fmt, avviso, errore } = window.ui || {};   // (anche nell'app di cantiere, che usa solo l'elenco dei documenti)
  App.GRIGLIA_DOC = [
    ['Documentazione generica', 'gen', [
      { tipo: "Carta d'identità", et: "Doc. identità", mostra: 'scadenza' },
      { tipo: 'UNILAV', et: 'UNILAV', mostra: 'contratto' },
      { campo: 'azienda_distacco', et: 'Azienda in subappalto / distacco', mostra: 'campo' },
      { tipo: 'UNILAV distacco', et: 'UNILAV distacco', mostra: 'scadenza' },
      { tipo: 'Visita medica (idoneità)', et: 'Idoneità medica', mostra: 'scadenza' },
      { tipo: 'Consegna DPI', et: 'Ultimo DPI', mostra: 'data' },
      { tipo: 'Verifica annuale DPI III cat.', et: 'Verifica annuale DPI III cat.', anni: 1, mostra: 'scadenza' }
    ]],
    ['Nomine', 'nom', [
      { tipo: 'Nomina RLS', et: 'RLS', mostra: 'data' },
      { tipo: 'Nomina addetto antincendio', et: 'Antincendio', mostra: 'data' },
      { tipo: 'Nomina addetto primo soccorso', et: 'Primo soccorso', mostra: 'data' },
      { tipo: 'Nomina preposto', et: 'Preposto', mostra: 'data' },
      { tipo: 'Verbale di informazione art. 36', et: 'Verbale informazione art. 36', mostra: 'data' }
    ]],
    ['Attestati e patentini', 'att', [
      { tipo: 'Attestato RLS', et: 'RLS', anni: 1, mostra: 'scadenza' },
      { tipo: 'Attestato preposto', et: 'Preposto', anni: 2, mostra: 'scadenza' },
      { tipo: 'Formazione art. 37 (rischio alto)', et: 'Formazione art. 37 (alto)', anni: 5, mostra: 'scadenza' },
      { tipo: 'Attestato addetto antincendio', et: 'Addetto antincendio', anni: 5, mostra: 'scadenza' },
      { tipo: 'Attestato addetto primo soccorso (PSS)', et: 'Addetto primo soccorso (PSS)', anni: 3, mostra: 'scadenza' },
      { tipo: 'Attestato segnaletica stradale', et: 'Segnaletica', anni: 5, mostra: 'scadenza' },
      { tipo: 'Attestato tachigrafo', et: 'Tachigrafo', anni: 5, mostra: 'scadenza' },
      { tipo: 'Patentino carrelli semoventi a braccio telescopico', et: 'Carrelli semoventi a braccio telescopico', anni: 5, mostra: 'scadenza' },
      { tipo: 'Patentino conduzione gru', et: 'Conduzione gru', anni: 5, mostra: 'scadenza' },
      { tipo: 'Patentino escavatori / terne', et: 'Escav. / terne', anni: 5, mostra: 'scadenza' },
      { tipo: 'Patentino battipalo', et: 'Battipalista', mostra: 'scadenza' },
      { tipo: 'Patentino PLE', et: 'PLE', anni: 5, mostra: 'scadenza' }
    ]]
  ];
  App.TIPI_GRIGLIA = App.GRIGLIA_DOC.flatMap(g => g[2]).filter(c => c.tipo).map(c => c.tipo);
  App.ANNI_DOC = Object.fromEntries(App.GRIGLIA_DOC.flatMap(g => g[2]).filter(c => c.anni).map(c => [c.tipo, c.anni]));
  // scadenza calcolata dalla data del documento + gli anni di validità
  App.scadenzaDa = (tipo, data) => {
    const a = App.ANNI_DOC[tipo]; if (!a || !data) return '';
    const d = new Date(data + 'T12:00:00Z'); d.setUTCFullYear(d.getUTCFullYear() + a);
    return d.toISOString().slice(0, 10);
  };

  const ultimo = (docs, tipo) => docs.filter(d => d.tipo === tipo).sort((a, b) => String(b.scadenza || b.rilasciato_il || '').localeCompare(String(a.scadenza || a.rilasciato_il || '')))[0];
  const giorni = d => fmt.giorniTra(fmt.oggi(), d);
  const statoData = d => !d ? '' : giorni(d) < 0 ? 'scaduto' : giorni(d) <= 60 ? 'in-scadenza' : 'valido';

  function cella(l, docs, c) {
    if (c.mostra === 'campo') return { testo: l[c.campo] || '', classe: '' };
    const d = ultimo(docs, c.tipo);
    if (!d) return { testo: '', classe: 'manca', doc: null };
    if (c.mostra === 'data') return { testo: fmt.data(d.rilasciato_il) || '✓', classe: 'ok', doc: d };
    if (c.mostra === 'contratto' && !d.scadenza) return { testo: /indeterminato/i.test(l.tipo_contratto || '') || !l.tipo_contratto ? 'indeterminato' : '✓', classe: 'ok', doc: d };
    const scad = d.scadenza || App.scadenzaDa(c.tipo, d.rilasciato_il);
    return { testo: scad ? fmt.data(scad) : (d.rilasciato_il ? fmt.data(d.rilasciato_il) : '✓'), classe: statoData(scad) || 'ok', doc: d, scad };
  }

  App.grigliaDocumenti = async function (el) {
    const [lav, docs] = await Promise.all([
      db.lista('lavoratori', { eq: { attivo: true }, ordina: 'cognome,nome' }),
      db.lista('documenti_lavoratore', { sel: '*' })
    ]);
    const perLav = new Map(lav.map(l => [l.id, []])); for (const d of docs) if (perLav.has(d.lavoratore_id)) perLav.get(d.lavoratore_id).push(d);
    let filtro = '', soloProblemi = false;
    try { soloProblemi = sessionStorage.getItem('griglia-problemi') === '1'; } catch {}
    el.innerHTML = `<div class="gd-barra"><input type="search" id="gd-cerca" placeholder="Cerca dipendente o mansione…" aria-label="Cerca">
        <label class="spunta"><input type="checkbox" id="gd-prob" ${soloProblemi ? 'checked' : ''}> Solo chi ha documenti scaduti o in scadenza</label>
        <span class="gd-legenda"><i class="scaduto"></i>scaduto <i class="in-scadenza"></i>scade entro 60 giorni <i class="manca"></i>manca</span>
        <span class="azioni"><button class="btn vuoto piccolo" id="gd-xls">Excel</button><button class="btn vuoto piccolo" id="gd-stampa">Stampa</button></span></div>
      <p class="nota" style="margin:0 0 8px">Clicca una casella per aggiungere o aggiornare il documento. Tra parentesi gli anni di validità: inserendo la data dell'attestato la scadenza si calcola da sola.</p>
      <div class="gd-scorri" id="gd-tab"></div>`;
    const disegna = () => {
      const q = filtro.trim().toLowerCase();
      const righe = lav.filter(l => (!q || `${l.cognome} ${l.nome} ${l.mansione || ''} ${l.qualifica || ''}`.toLowerCase().includes(q)))
        .filter(l => !soloProblemi || App.GRIGLIA_DOC.some(g => g[2].some(c => ['scaduto', 'in-scadenza'].includes(cella(l, perLav.get(l.id), c).classe))));
      $('#gd-tab', el).innerHTML = `<table class="gd-tab"><thead>
        <tr><th colspan="2" class="gd-fermo"></th>${App.GRIGLIA_DOC.map(g => `<th colspan="${g[2].length}" class="gd-gr ${g[1]}">${esc(g[0])}</th>`).join('')}</tr>
        <tr><th class="gd-fermo gd-nome">Nominativo</th><th class="gd-fermo gd-mans">Mansione</th>${App.GRIGLIA_DOC.map(g => g[2].map(c => `<th class="${g[1]}">${esc(c.et)}${c.anni ? ` <small>(${c.anni})</small>` : ''}</th>`).join('')).join('')}</tr></thead>
        <tbody>${righe.map(l => `<tr data-l="${l.id}"><th class="gd-fermo gd-nome"><a href="#lavoratore-${l.id}">${esc(l.cognome)} ${esc(l.nome)}</a></th><td class="gd-fermo gd-mans">${esc(l.mansione || l.qualifica || '')}</td>
          ${App.GRIGLIA_DOC.map(g => g[2].map((c, i) => { const x = cella(l, perLav.get(l.id), c); return `<td class="gd-c ${x.classe}" data-g="${g[1]}" data-i="${i}" title="${esc(c.et)}${x.doc && x.doc.numero ? ' · n. ' + esc(x.doc.numero) : ''}">${esc(x.testo)}</td>`; }).join('')).join('')}</tr>`).join('') || `<tr><td colspan="40" class="nota" style="padding:16px">Nessun dipendente${soloProblemi ? ' con documenti scaduti o in scadenza' : ''}.</td></tr>`}</tbody></table>`;
    };
    disegna();
    $('#gd-cerca', el).oninput = e => { filtro = e.target.value; disegna(); };
    $('#gd-prob', el).onchange = e => { soloProblemi = e.target.checked; try { sessionStorage.setItem('griglia-problemi', soloProblemi ? '1' : ''); } catch {} disegna(); };
    $('#gd-tab', el).addEventListener('click', async e => {
      const td = e.target.closest('td.gd-c'); if (!td) return;
      const l = lav.find(x => x.id == td.closest('tr').dataset.l), c = App.GRIGLIA_DOC.find(g => g[1] === td.dataset.g)[2][td.dataset.i];
      const ricarica = () => App.grigliaDocumenti(el);
      if (c.mostra === 'campo') {
        const w = ui.finestra(`<h2>${esc(c.et)}</h2><p class="nota">${esc(l.cognome)} ${esc(l.nome)}</p><form class="campi"><div class="largo"><label for="gd-v">Azienda (lascia vuoto se lavora direttamente per voi)</label><input id="gd-v" value="${esc(l[c.campo] || '')}" style="text-transform:uppercase"></div></form><div class="azioni"><button class="btn vuoto" data-no>Annulla</button><button class="btn rosso" data-si>Salva</button></div>`);
        w.el.querySelector('[data-no]').onclick = w.chiudi;
        w.el.querySelector('[data-si]').onclick = async () => { try { await db.aggiorna('lavoratori', l.id, { [c.campo]: w.el.querySelector('#gd-v').value.trim().toUpperCase() }); w.chiudi(); avviso('Salvato'); ricarica(); } catch (err) { errore(err); } };
        return;
      }
      const d = ultimo(perLav.get(l.id), c.tipo);
      App.nuovoDocumento({ tabella: 'documenti_lavoratore', chiave: 'lavoratore_id', id: l.id, cartella: 'lavoratori', tipi: App.TIPI_DOC_LAVORATORE, valori: d ? { ...d } : { tipo: c.tipo }, dopo: ricarica });
    });
    const tabellaExcel = () => lav.map(l => { const o = { Nominativo: `${l.cognome} ${l.nome}`, Mansione: l.mansione || l.qualifica || '' }; for (const g of App.GRIGLIA_DOC) for (const c of g[2]) o[`${g[0] === 'Nomine' ? 'Nomina ' : g[0] === 'Attestati e patentini' ? 'Attestato ' : ''}${c.et}${c.anni ? ' (' + c.anni + ')' : ''}`] = cella(l, perLav.get(l.id), c).testo; return o; });
    $('#gd-xls', el).onclick = () => ui.excel('Documentazione risorse umane', [{ nome: 'Documenti dipendenti', righe: tabellaExcel() }]);
    $('#gd-stampa', el).onclick = () => window.print();
  };
})();
