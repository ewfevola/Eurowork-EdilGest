// Lettura automatica e GRATUITA dei documenti dei dipendenti (carta d'identità, patente, permesso di soggiorno, UNILAV, ...).
// - PDF con testo (es. UNILAV scaricato dal portale): il testo si legge direttamente qui, con pdf.js.
// - Foto o PDF scansionati: il testo lo legge il PC server con il riconoscimento del testo di Windows (nessun costo, nessun servizio esterno).
// Poi i dati si cercano nel testo: zona MRZ delle carte elettroniche, codice fiscale, date, comune di rilascio, voci dell'UNILAV.
(function () {
  const pulisci = s => String(s || '').toUpperCase().replace(/[«‹]/g, '<').replace(/[’`´]/g, "'").replace(/[ \t]+/g, ' ');

  // ---------- 1) dal file al testo ----------
  let pdfjs = null;
  function caricaPdfJs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (pdfjs) return pdfjs;
    pdfjs = new Promise((ok, ko) => {
      const s = document.createElement('script'); const dir = App.PDFJS || 'js/lib/'; s.src = dir + 'pdf.min.js';
      s.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = dir + 'pdf.worker.min.js'; ok(window.pdfjsLib); };
      s.onerror = () => { pdfjs = null; ko(new Error('Lettore PDF non disponibile')); };
      document.head.appendChild(s);
    });
    return pdfjs;
  }
  const base64 = blob => new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = () => ko(new Error('File non leggibile')); r.readAsDataURL(blob); });
  async function ocrServer(blob) {
    if (App.ocrFoto) return App.ocrFoto(blob);   // app di cantiere: lettura sul telefono
    if (!db.server) throw new Error('Lettura non disponibile');
    const r = await db.server('/ocr', { file: await base64(blob), tipo: blob.type || 'image/png' });
    return String((r && r.testo) || '');
  }
  // foto: ridimensionata (il testo si legge meglio tra 1600 e 2600 px) e in PNG/JPEG
  async function preparaFoto(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ko(new Error('Foto non leggibile: usa JPG o PNG')); i.src = url; });
      const lato = Math.max(img.naturalWidth, img.naturalHeight), k = lato > 2600 ? 2600 / lato : lato < 1400 ? 1400 / lato : 1;
      const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
      return await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.92));
    } finally { URL.revokeObjectURL(url); }
  }
  async function testoDelFile(file) {
    if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '')) {
      const lib = await caricaPdfJs();
      const doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise;
      let testo = '';
      for (let n = 1; n <= Math.min(doc.numPages, 4); n++) {
        const pag = await doc.getPage(n), cont = await pag.getTextContent();
        // righe ricostruite dalla posizione verticale delle parole
        const righe = new Map();
        for (const it of cont.items) { const y = Math.round(it.transform[5] / 3); if (!righe.has(y)) righe.set(y, []); righe.get(y).push(it); }
        testo += [...righe.entries()].sort((a, b) => b[0] - a[0]).map(([, its]) => its.sort((a, b) => a.transform[4] - b.transform[4]).map(i => i.str).join(' ')).join('\n') + '\n';
      }
      if (testo.replace(/\s/g, '').length > 80) return { testo, come: 'pdf' };
      // PDF scansionato: si trasformano le prime pagine in immagini e le legge il server
      let t2 = '';
      for (let n = 1; n <= Math.min(doc.numPages, 2); n++) {
        const pag = await doc.getPage(n), vp = pag.getViewport({ scale: 2.2 });
        const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
        await pag.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
        t2 += await ocrServer(await new Promise(ok => c.toBlob(ok, 'image/png'))) + '\n';
      }
      return { testo: t2, come: 'ocr' };
    }
    if (!/^image\//.test(file.type || '')) throw new Error('Formato non supportato: usa una foto (JPG, PNG) o un PDF');
    return { testo: await ocrServer(await preparaFoto(file)), come: 'ocr' };
  }

  // ---------- 2) dal testo ai dati ----------
  const anno2 = (yy, futuro) => { const n = Number(yy), ora = new Date().getFullYear() % 100; return futuro ? 2000 + n : (n > ora ? 1900 : 2000) + n; };
  const dataIso = (g, m, a) => { g = String(g).padStart(2, '0'); m = String(m).padStart(2, '0'); a = String(a); if (a.length === 2) a = String(anno2(a)); const d = new Date(`${a}-${m}-${g}T12:00:00Z`); return isNaN(d) || d.getUTCDate() !== Number(g) ? '' : `${a}-${m}-${g}`; };
  const RE_DATA = /(?<!\d)(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4}|\d{2})(?!\d)/g;
  const tutteLeDate = t => [...t.matchAll(RE_DATA)].map(m => ({ iso: dataIso(m[1], m[2], m[3]), i: m.index })).filter(x => x.iso);
  // la prima data che compare dopo una delle etichette (entro 120 caratteri)
  function dataDopo(t, etichette) {
    for (const e of etichette) {
      const re = new RegExp(e, 'g'); let m;
      while ((m = re.exec(t))) { const d = tutteLeDate(t.slice(m.index, m.index + 140))[0]; if (d) return d.iso; }
    }
    return '';
  }
  // valore dopo un'etichetta, sulla stessa riga (dopo ":" o spazi) oppure sulla riga successiva
  function valoreDopo(t, etichette) {
    const righe = t.split('\n');
    for (const e of etichette) {
      const re = new RegExp(e);
      for (let i = 0; i < righe.length; i++) {
        const m = righe[i].match(re); if (!m) continue;
        // via la traduzione in inglese dell'etichetta ("/ SURNAME") e le note tra parentesi ("(ISTAT)")
        const resto = righe[i].slice(m.index + m[0].length).replace(/^[\s:.\-]+/, '').replace(/^\/\s*[A-Z ]+?(?=\s{2,}|$)/, '').replace(/^\([^)]*\)/, '').replace(/^[\s:.\-]+/, '').trim();
        if (resto.length > 1 && !/^\/?\s*[A-Z]+( [A-Z]+){0,3}$/.test(resto.replace(/^\//, '').trim()) || (resto.length > 1 && !resto.startsWith('/'))) return resto;
        if (righe[i + 1] && righe[i + 1].trim()) return righe[i + 1].trim();
      }
    }
    return '';
  }
  // codice fiscale, correggendo le confusioni tipiche della lettura (O/0, I/1, S/5, B/8, Z/2)
  function trovaCf(t) {
    const pezzi = t.replace(/[^A-Z0-9\n ]/g, ' ').split(/\s+/).concat(t.replace(/\s+/g, ' ').match(/[A-Z0-9]{16}/g) || []);
    const versoCifra = { O: '0', Q: '0', D: '0', I: '1', L: '1', Z: '2', S: '5', B: '8', G: '6' }, versoLettera = { 0: 'O', 1: 'I', 2: 'Z', 5: 'S', 8: 'B', 6: 'G' };
    const sch = 'LLLLLLNNLNNLNNNL';   // L = lettera, N = cifra (forma normale del codice fiscale)
    for (const p of pezzi) {
      if (p.length !== 16) continue;
      if (App.cfValido && App.cfValido(p)) return p;
      const c = p.split('').map((ch, i) => sch[i] === 'L' ? (versoLettera[ch] || ch) : (versoCifra[ch] || ch)).join('');
      if (App.cfValido && App.cfValido(c)) return c;
    }
    return '';
  }
  // zona MRZ (carta d'identità elettronica, permesso di soggiorno, passaporto)
  function leggiMrz(t) {
    const righe = t.split('\n').map(r => r.replace(/\s/g, '').replace(/[^A-Z0-9<]/g, '')).filter(r => r.length >= 28 && (r.match(/</g) || []).length >= 2);
    const d6 = (s, futuro) => /^\d{6}$/.test(s) ? dataIso(s.slice(4, 6), s.slice(2, 4), anno2(s.slice(0, 2), futuro)) : '';
    const nomi = s => { const [c, n] = s.split('<<'); return { cognome: (c || '').replace(/</g, ' ').trim(), nome: (n || '').replace(/</g, ' ').trim() }; };
    for (let i = 0; i + 2 < righe.length; i++) {          // TD1: 3 righe da 30 (carte d'identità, permessi)
      const [a, b, c] = righe.slice(i, i + 3);
      if (a.length >= 28 && b.length >= 28 && /^[AICP][A-Z<]/.test(a) && /^\d{6}/.test(b)) {
        return { tipoMrz: a.slice(0, 2), numero: a.slice(5, 14).replace(/</g, ''), data_nascita: d6(b.slice(0, 6)), sesso: b[7] === 'F' ? 'F' : b[7] === 'M' ? 'M' : '', scadenza: d6(b.slice(8, 14), true), cittadinanza: b.slice(15, 18).replace(/</g, ''), ...nomi(c || '') };
      }
    }
    for (let i = 0; i + 1 < righe.length; i++) {          // TD3/TD2: 2 righe (passaporti, alcuni permessi)
      const [a, b] = righe.slice(i, i + 2);
      if (/^P[A-Z<]/.test(a) && /\d{6}/.test(b.slice(13, 19))) return { tipoMrz: 'P', numero: b.slice(0, 9).replace(/</g, ''), cittadinanza: b.slice(10, 13).replace(/</g, ''), data_nascita: d6(b.slice(13, 19)), sesso: b[20] === 'F' ? 'F' : 'M', scadenza: d6(b.slice(21, 27), true), ...nomi(a.slice(5)) };
    }
    return null;
  }
  const CITT = { ITA: 'ITALIANA', ROU: 'RUMENA', ALB: 'ALBANESE', MAR: 'MAROCCHINA', TUN: 'TUNISINA', SEN: 'SENEGALESE', GMB: 'GAMBIANA', NGA: 'NIGERIANA', BGD: 'BENGALESE', PAK: 'PAKISTANA', IND: 'INDIANA', LKA: 'SINGALESE', UKR: 'UCRAINA', MDA: 'MOLDAVA', EGY: 'EGIZIANA', GHA: 'GHANESE', MLI: 'MALIANA', CIV: 'IVORIANA', BGR: 'BULGARA', POL: 'POLACCA', CHN: 'CINESE', PHL: 'FILIPPINA', DEU: 'TEDESCA', FRA: 'FRANCESE', ESP: 'SPAGNOLA', GBR: 'BRITANNICA' };
  function tipoDa(t, scelto) {
    if (/UNILAV|MODELLO\s+UNIFICATO|COMUNICAZIONE\s+OBBLIGATORIA|UNIFICATO\s+LAV/.test(t)) return 'UNILAV';
    if (/PERMESSO\s+DI\s+SOGGIORNO|RESIDENCE\s+PERMIT|TITRE\s+DE\s+S[EÉ]JOUR/.test(t)) return 'Permesso di soggiorno';
    if (/PATENTE\s+DI\s+GUIDA|DRIVING\s+LICEN|PERMIS\s+DE\s+CONDUIRE|MIT[\s-]*UCO|MOTORIZZAZIONE/.test(t)) return 'Patente di guida';
    if (/CARTA\s+D.?\s?IDENTIT|IDENTITY\s+CARD|CARTE\s+D.?IDENTIT/.test(t)) return "Carta d'identità";
    if (/TESSERA\s+SANITARIA|TEAM\b|CODICE\s+FISCALE\s+.{0,20}TESSERA/.test(t)) return 'Tessera sanitaria / codice fiscale';
    if (/IDONEIT|GIUDIZIO\s+DI|SORVEGLIANZA\s+SANITARIA|MEDICO\s+COMPETENTE/.test(t)) return 'Visita medica (idoneità)';
    if (/NOMINA|DESIGNAZIONE/.test(t)) return /RLS|RAPPRESENTANTE\s+DEI\s+LAVORATORI/.test(t) ? 'Nomina RLS' : /ANTINCENDIO|INCENDI/.test(t) ? 'Nomina addetto antincendio' : /PRIMO\s+SOCCORSO/.test(t) ? 'Nomina addetto primo soccorso' : /PREPOST/.test(t) ? 'Nomina preposto' : scelto || 'Altro';
    if (/ART\.?\s*36|INFORMAZIONE\s+AI\s+LAVORATORI/.test(t) && /VERBALE|INFORMAZIONE/.test(t)) return 'Verbale di informazione art. 36';
    if (/DPI/.test(t) && /CONSEGNA/.test(t)) return 'Consegna DPI';
    if (/DPI/.test(t) && /VERIFICA|III\s*CAT/.test(t)) return 'Verifica annuale DPI III cat.';
    if (/ATTESTATO|FORMAZIONE|CORSO\s+DI|ABILITAZIONE/.test(t)) {
      if (/RAPPRESENTANTE\s+DEI\s+LAVORATORI|\bRLS\b/.test(t)) return 'Attestato RLS';
      if (/PREPOST/.test(t)) return 'Attestato preposto';
      if (/ANTINCENDIO|INCENDI/.test(t)) return 'Attestato addetto antincendio';
      if (/PRIMO\s+SOCCORSO/.test(t)) return 'Attestato addetto primo soccorso (PSS)';
      if (/SEGNALETICA|CANTIERI\s+STRADALI|PRESENZA\s+DI\s+TRAFFICO/.test(t)) return 'Attestato segnaletica stradale';
      if (/TACHIGRAF/.test(t)) return 'Attestato tachigrafo';
      if (/TELESCOPIC/.test(t)) return 'Patentino carrelli semoventi a braccio telescopico';
      if (/\bGRU\b|GRU\s+PER|AUTOGRU/.test(t)) return 'Patentino conduzione gru';
      if (/ESCAVATOR|TERNE|PALE\s+CARICATRIC|MOVIMENTO\s+TERRA/.test(t)) return 'Patentino escavatori / terne';
      if (/BATTIPAL/.test(t)) return 'Patentino battipalo';
      if (/\bPLE\b|PIATTAFORM/.test(t)) return 'Patentino PLE';
      if (/ART\.?\s*37|LAVORATORI|RISCHIO\s+ALTO|FORMAZIONE\s+(GENERALE|SPECIFICA)/.test(t)) return 'Formazione art. 37 (rischio alto)';
      return scelto || 'Attestato corso sicurezza';
    }
    return scelto || 'Altro';
  }
  const CATEGORIE = ['AM', 'A1', 'A2', 'A', 'B1', 'B', 'BE', 'C1', 'C1E', 'C', 'CE', 'D1', 'D1E', 'D', 'DE'];

  App.estraiDatiDocumento = (testoOriginale, scelto) => {
    const t = pulisci(testoOriginale);
    const tipo = tipoDa(t, scelto);
    const out = { tipo, numero: '', rilasciato_il: '', scadenza: '', rilasciato_da: '', persona: {}, patenti: [], lavoro: {}, incerti: [] };
    const p = out.persona;
    // codice fiscale: dà anche data, luogo e provincia di nascita
    const cf = trovaCf(t);
    if (cf) {
      p.codice_fiscale = cf;
      const d = App.leggiCf ? App.leggiCf(cf) : null;
      if (d) { p.data_nascita = d.data; p.sesso = d.sesso; if (d.comune) { p.luogo_nascita = d.comune.nome; p.provincia_nascita = d.comune.sigla; p.stato_nascita = 'ITALIA'; } else if (d.estero) p.provincia_nascita = 'EE'; }
    }
    const mrz = leggiMrz(t);
    if (mrz && (out.tipo === 'Altro' || out.tipo === scelto) && !/UNILAV/.test(out.tipo)) {
      if (/^C/.test(mrz.tipoMrz)) out.tipo = "Carta d'identità";
      else if (/^I/.test(mrz.tipoMrz)) out.tipo = mrz.cittadinanza && mrz.cittadinanza !== 'ITA' ? 'Permesso di soggiorno' : "Carta d'identità";
    }
    if (mrz) {
      if (mrz.numero) out.numero = mrz.numero;
      if (mrz.scadenza) out.scadenza = mrz.scadenza;
      if (mrz.cognome) p.cognome = mrz.cognome; if (mrz.nome) p.nome = mrz.nome;
      if (mrz.data_nascita && !p.data_nascita) p.data_nascita = mrz.data_nascita;
      if (mrz.sesso && !p.sesso) p.sesso = mrz.sesso;
      if (mrz.cittadinanza) p.cittadinanza = CITT[mrz.cittadinanza] || mrz.cittadinanza;
    }
    if (!p.cognome) { const c = valoreDopo(t, ['COGNOME', '\\b1\\.\\s']); if (c && c.length < 40) p.cognome = c.replace(/[^A-Z' ]/g, '').trim(); }
    if (!p.nome) { const n = valoreDopo(t, ['(?<!CO)GNOME|\\bNOME\\b', '\\b2\\.\\s']); if (n && n.length < 40) p.nome = n.replace(/[^A-Z' ]/g, '').trim(); }
    if (!p.luogo_nascita) {
      const ln = valoreDopo(t, ['LUOGO E DATA DI NASCITA', 'LUOGO DI NASCITA', 'NATO A', 'NATA A', '\\b3\\.\\s']);
      const m = ln.match(/([A-Z' ]{2,40}?)\s*\(([A-Z]{2})\)/);
      if (m) { const c = App.comuneDaNome && App.comuneDaNome(m[1]); p.luogo_nascita = c ? c.nome : m[1].trim(); p.provincia_nascita = m[2]; if (c) p.stato_nascita = 'ITALIA'; }
    }
    // comune o ente che ha rilasciato il documento
    const com = t.match(/COMUNE\s+DI\s+([A-Z' ]{2,40}?)(?=\s*(?:\n|\(|$|\d|PROV|MUNICIPALITY|COGNOME|SURNAME))/);
    if (com) out.rilasciato_da = 'COMUNE DI ' + com[1].trim();
    else if (/MIT[\s-]*UCO|MINISTERO\s+DELLE\s+INFRASTRUTTURE|MOTORIZZAZIONE/.test(t)) out.rilasciato_da = 'MIT-UCO (MOTORIZZAZIONE)';
    else if (/QUESTURA\s+DI\s+([A-Z' ]+)/.test(t)) out.rilasciato_da = 'QUESTURA DI ' + t.match(/QUESTURA\s+DI\s+([A-Z' ]+)/)[1].trim();
    // date con l'etichetta accanto
    out.rilasciato_il = dataDopo(t, ['EMISSIONE', 'RILASCI', 'ISSUING', 'DATE OF ISSUE', 'DATA INVIO', '4A\\.?\\s', 'CONSEGUIT', 'SVOLT', 'IN DATA', 'DATA DEL CORSO', 'DATA DI NOMINA', 'DATA DI CONSEGNA']) || out.rilasciato_il;
    out.scadenza = out.scadenza || dataDopo(t, ['SCADENZA', 'EXPIRY', 'VALID[AO]? FINO', 'VALIDIT', 'PROSSIMA VISITA', '4B\\.?\\s']);
    if (!p.data_nascita) p.data_nascita = dataDopo(t, ['NASCITA', 'DATE OF BIRTH', 'NATO IL', 'NATA IL', '\\b3\\.?\\s']);

    if (tipo === "Carta d'identità") {
      if (!out.numero) { const m = t.replace(/\s/g, ' ').match(/\b([A-Z]{2}\s?\d{5}\s?[A-Z]{2})\b|\b([A-Z]{2}\s?\d{7})\b/); if (m) out.numero = (m[1] || m[2]).replace(/\s/g, ''); }
      // date rimaste: la più lontana nel futuro è la scadenza, quella prima la data di rilascio
      const date = tutteLeDate(t).map(d => d.iso).filter(d => d !== p.data_nascita).sort();
      if (!out.scadenza && date.length) out.scadenza = date[date.length - 1];
      if (!out.rilasciato_il && date.length > 1) out.rilasciato_il = date[0];
    }
    if (tipo === 'Patente di guida') {
      if (!out.numero) { const m = t.match(/\b5\.?\s*([A-Z]{2}\s?\d{7}\s?[A-Z])\b/) || t.match(/\b([A-Z]{2}\d{7}[A-Z])\b/); if (m) out.numero = m[1].replace(/\s/g, ''); }
      const r9 = t.match(/\b9\.?\s*([A-Z0-9 ,\/]{1,40})/);
      const cat = (r9 ? r9[1] : '').split(/[\s,\/]+/).filter(x => CATEGORIE.includes(x));
      out.patenti = [...new Set(cat)];
      if (/\bCQC\b/.test(t)) out.patenti.push(/PERSONE/.test(t) ? 'CQC PERSONE' : 'CQC MERCI');
    }
    if (tipo === 'Permesso di soggiorno') {
      const mot = valoreDopo(t, ['TIPO DI PERMESSO', 'TYPE OF PERMIT', 'MOTIVO']); if (mot) out.note = mot.slice(0, 60);
    }
    if (tipo === 'UNILAV') {
      out.numero = (valoreDopo(t, ['CODICE COMUNICAZIONE', 'CODICE DELLA COMUNICAZIONE']).match(/[A-Z0-9]{8,}/) || [''])[0];
      out.rilasciato_il = dataDopo(t, ['DATA INVIO', 'DATA DI INVIO', 'DATA COMUNICAZIONE', 'DATA PROTOCOLLO']) || out.rilasciato_il;
      const l = out.lavoro;
      l.data_inizio = dataDopo(t, ['DATA INIZIO', 'DATA DI INIZIO', 'DATA ASSUNZIONE']);
      l.data_fine = dataDopo(t, ['DATA FINE', 'DATA DI FINE', 'DATA CESSAZIONE', 'TERMINE']);
      const tip = valoreDopo(t, ['TIPOLOGIA CONTRATTUALE', 'TIPO CONTRATTO', 'TIPOLOGIA DEL CONTRATTO']);
      l.tipo_contratto = /DETERMINATO/.test(tip) && !/INDETERMINATO/.test(tip) ? 'Tempo determinato' : /INDETERMINATO/.test(tip) ? 'Tempo indeterminato' : /APPRENDIST/.test(tip) ? 'Apprendistato' : /SOMMINISTR/.test(tip) ? 'Somministrato' : /STAGION/.test(tip) ? 'Stagionale' : '';
      l.qualifica = valoreDopo(t, ['QUALIFICA PROFESSIONALE', 'QUALIFICA']).slice(0, 80);
      l.livello = valoreDopo(t, ['LIVELLO DI INQUADRAMENTO', 'LIVELLO']).slice(0, 40);
      l.ccnl = valoreDopo(t, ['CCNL APPLICATO', 'CCNL', 'CONTRATTO COLLETTIVO']).slice(0, 80);
      const ore = valoreDopo(t, ['ORE SETTIMANALI MEDIE', 'ORE SETTIMANALI', 'ORARIO SETTIMANALE']).match(/\d+([.,]\d+)?/); if (ore) l.ore_settimanali = Number(ore[0].replace(',', '.'));
      if (l.tipo_contratto === 'Tempo determinato' && l.data_fine) out.scadenza = l.data_fine;
      if (!out.numero) out.incerti.push('numero');
    }
    // residenza (carta d'identità cartacea e alcuni attestati)
    const res = valoreDopo(t, ['INDIRIZZO DI RESIDENZA', 'RESIDENZA', 'RESIDENTE IN', 'RESIDENCE']);
    if (res) {
      const v = res.match(/((?:VIA|VIALE|V\.LE|PIAZZA|P\.ZZA|CORSO|C\.SO|CONTRADA|C\.DA|VICOLO|LARGO|STRADA|LOCALIT[AÀ']|BORGO)\s+[A-Z' .]+?)\s*,?\s*(\d+[A-Z]?)\b/);
      if (v) { p.indirizzo = v[1].trim(); p.civico = v[2]; }
      const c = App.comuneDaNome && res.split(/[,\n]/).map(x => x.replace(/\(.*\)|\d+/g, '').trim()).map(x => App.comuneDaNome(x)).find(Boolean);
      if (c) { p.comune = c.nome; p.provincia = c.sigla; if (c.cap.length === 1) p.cap = c.cap[0]; }
      const cap = res.match(/\b(\d{5})\b/); if (cap) p.cap = cap[1];
    }
    if (!out.rilasciato_il && /^(Nomina|Attestato|Patentino|Formazione|Verbale|Consegna|Verifica)/.test(out.tipo)) { const d = tutteLeDate(t).map(x => x.iso).filter(x => x !== p.data_nascita); if (d.length) out.rilasciato_il = d[0]; }
    if (!out.scadenza && out.rilasciato_il && App.scadenzaDa) out.scadenza = App.scadenzaDa(out.tipo, out.rilasciato_il);
    if (!out.numero && tipo !== 'UNILAV' && !/^(Nomina|Attestato|Patentino|Formazione|Verbale|Consegna|Verifica)/.test(out.tipo)) out.incerti.push('numero');
    if (!out.scadenza && ["Carta d'identità", 'Patente di guida', 'Permesso di soggiorno', 'Visita medica (idoneità)'].includes(tipo)) out.incerti.push('scadenza');
    return out;
  };

  // ---------- 3) tutto insieme: file → dati ----------
  App.leggiDocumentoPersonale = async (file, scelto) => {
    const pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
    if ('DEMO_RUOLO' in window && !(window.CONFIG && CONFIG.LOCALE) && !pdf) {   // anteprima: per le foto dati di esempio (i PDF si leggono davvero)
      await new Promise(r => setTimeout(r, 700));
      return { esempio: true, ...App.estraiDatiDocumento(ESEMPIO, scelto) };
    }
    let r;
    try { r = await testoDelFile(file); }
    catch (e) { if (/solo sul PC server|Windows/i.test(e.message || '')) throw new Error('La lettura funziona dal gestionale installato sul PC server (Windows).'); throw e; }
    if (r.testo.replace(/\s/g, '').length < 15) throw new Error('Non trovo testo nel documento: rifai la foto più vicina, dritta e con buona luce.');
    const d = App.estraiDatiDocumento(r.testo, scelto);
    d.testo = r.testo.slice(0, 4000);
    return d;
  };
  // testo di esempio (come lo legge l'OCR dal retro di una carta d'identità elettronica)
  const ESEMPIO = `REPUBBLICA ITALIANA
COMUNE DI PARTINICO
CARTA DI IDENTITÀ / IDENTITY CARD
COGNOME / SURNAME ROSSI
NOME / NAME MARIO
LUOGO E DATA DI NASCITA SAN GIULIANO TERME (PI) 10.12.1985
EMISSIONE / ISSUING 15.03.2022
SCADENZA / EXPIRY 12.03.2033
CODICE FISCALE RSSMRA85T10A562S
INDIRIZZO DI RESIDENZA VIA ROMA, 12 PARTINICO (PA)
C<ITACA12345AB0<<<<<<<<<<<<<<<
8512106M3303128ITA<<<<<<<<<<<6
ROSSI<<MARIO<<<<<<<<<<<<<<<<<<`;
})();
