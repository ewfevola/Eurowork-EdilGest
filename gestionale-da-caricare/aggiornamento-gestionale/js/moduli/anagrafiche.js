// Clienti, fornitori, subappaltatori, enti. E gestione degli utenti dell'app.
(function () {
  const { $, esc, fmt, avviso, errore } = ui;
  const TIPI = [['cliente', 'Cliente'], ['ente', 'Ente pubblico'], ['fornitore', 'Fornitore'], ['subappaltatore', 'Subappaltatore']];

  ui.pagina('anagrafiche', async el => {
    el.innerHTML = App.testata('Clienti e fornitori') + '<div id="el-anag"></div>';
    ui.elenco($('#el-anag', el), {
      tabella: 'anagrafiche', esporta: 'Clienti e fornitori', nuovo: 'Nuovo', ordina: 'ragione_sociale',
      cerca: ['ragione_sociale', 'piva', 'comune', 'referente'],
      filtri: [
        { k: 'tipo', label: 'Tipo', opzioni: [['', 'Tutti'], ...TIPI] },
        { k: 'attivo', label: 'Stato', predef: 'true', opzioni: [['true', 'Attivi'], ['false', 'Archiviati'], ['', 'Tutti']] }
      ],
      campi: [
        { k: 'ragione_sociale', label: 'Ragione sociale', richiesto: true, largo: true },
        { k: 'tipo', label: 'Tipo', tipo: 'select', opzioni: TIPI, richiesto: true },
        { k: 'piva', label: 'Partita IVA' }, { k: 'codice_fiscale', label: 'Codice fiscale' },
        { k: 'referente', label: 'Referente' },
        { k: 'indirizzo', label: 'Indirizzo', largo: true }, { k: 'comune', label: 'Comune' }, { k: 'provincia', label: 'Provincia' },
        { k: 'telefono', label: 'Telefono', tipo: 'tel' }, { k: 'email', label: 'Email', tipo: 'email' }, { k: 'pec', label: 'PEC', tipo: 'email' },
        { k: 'attivo', label: 'Attivo (compare negli elenchi)', tipo: 'bool' },
        { k: 'note', label: 'Note', tipo: 'area' }
      ],
      predefiniti: { tipo: 'cliente', attivo: true },
      dopoSalva: () => ui.dimentica('anagrafiche'),
      colonne: [
        { k: 'ragione_sociale', t: 'Ragione sociale', f: r => `<b>${esc(r.ragione_sociale)}</b>` },
        { k: 'tipo', t: 'Tipo', f: r => esc((TIPI.find(t => t[0] === r.tipo) || [, r.tipo])[1]) },
        { k: 'piva', t: 'P.IVA' }, { k: 'comune', t: 'Comune' }, { k: 'telefono', t: 'Telefono' }, { k: 'email', t: 'Email' }
      ],
      classeRiga: r => r.attivo ? '' : 'spento'
    });
  });

  ui.pagina('utenti', async el => {
    const linkApp = new URL('cantiere/', location.href.split('#')[0]).href;
    el.innerHTML = App.testata('Utenti', { azioni: '<button class="btn rosso" id="u-nuovo">Nuovo utente</button>' }) + `<p class="nota" style="margin:-10px 0 20px;max-width:75ch">Crea qui gli account per l'app di cantiere e per l'ufficio: scegli email e password e comunicale alla persona. L'app di cantiere si apre da <a href="${esc(linkApp)}" target="_blank" rel="noopener">${esc(linkApp)}</a>. Per togliere l'accesso a qualcuno mettilo su <b>bloccato</b>.</p>
      <div class="scorri pannello"><table class="tabella" id="u-tab"></table></div>`;
    async function disegna() {
      const p = await db.lista('profili', { ordina: 'attivo.desc,nome' });
      $('#u-tab', el).innerHTML = `<thead><tr><th>Nome</th><th>Email</th><th>Ruolo</th><th>Stato</th><th></th></tr></thead><tbody>${p.map(u => {
        const io = u.id === App.profilo.id;
        return `<tr data-id="${u.id}" data-email="${esc(u.email)}" class="${u.attivo ? '' : 'spento'}">
          <td><input data-c="nome" value="${esc(u.nome)}" aria-label="Nome di ${esc(u.email)}"></td><td>${esc(u.email)}</td>
          <td><select data-c="ruolo" aria-label="Ruolo" ${io ? 'disabled' : ''}><option value="capocantiere" ${u.ruolo === 'capocantiere' ? 'selected' : ''}>Capocantiere</option><option value="admin" ${u.ruolo === 'admin' ? 'selected' : ''}>Ufficio (vede tutto)</option></select></td>
          <td><select data-c="attivo" aria-label="Stato" ${io ? 'disabled' : ''}><option value="true" ${u.attivo ? 'selected' : ''}>attivo</option><option value="false" ${u.attivo ? '' : 'selected'}>bloccato</option></select></td>
          <td><div class="azioni" style="flex-wrap:nowrap"><button class="btn piccolo" data-salva>Salva</button><button class="btn vuoto piccolo" data-password>Cambia password</button></div></td></tr>`;
      }).join('')}</tbody>`;
    }

    // Password facile da dettare a voce o al telefono: niente lettere che si confondono (l/1, O/0).
    function generaPassword() {
      const L = 'abcdefghjkmnpqrstuvwxyz', N = '23456789';
      const r = new Uint32Array(10); crypto.getRandomValues(r);
      const c = (s, i) => s[r[i] % s.length];
      return c(L, 0).toUpperCase() + c(L, 1) + c(L, 2) + c(L, 3) + c(L, 4) + '-' + c(N, 5) + c(N, 6) + c(N, 7) + c(N, 8);
    }
    const campoPassword = (id, valore) => `<div class="largo"><label for="${id}">Password (almeno 8 caratteri)</label>
      <div style="display:flex;gap:8px"><input id="${id}" type="text" autocomplete="new-password" spellcheck="false" autocapitalize="off" value="${esc(valore)}" required minlength="8" style="font-family:ui-monospace,monospace">
      <button type="button" class="btn vuoto" data-genera>Genera</button></div></div>`;

    // Dopo la creazione: le credenziali da consegnare.
    function mostraCredenziali(titolo, nome, email, password) {
      const testo = `Ciao${nome ? ' ' + nome.split(' ')[0] : ''}, ecco il tuo accesso all'app di cantiere EUROWORK.\n\nApri: ${linkApp}\nEmail: ${email}\nPassword: ${password}\n\nSu iPhone: Safari → Condividi → Aggiungi alla schermata Home.\nSu Android: Chrome → ⋮ → Installa app.`;
      const w = ui.finestra(`<h2>${esc(titolo)}</h2>
        <p class="nota">Comunica queste credenziali alla persona. Dopo aver chiuso questa finestra la password non si potrà più rivedere (si potrà solo cambiare).</p>
        <pre style="white-space:pre-wrap;background:var(--superficie-2);border:1px solid var(--linea);border-radius:var(--r-piccolo);padding:12px;margin:14px 0;font:inherit">${esc(testo)}</pre>
        <div class="azioni"><button class="btn vuoto" data-copia>Copia</button><a class="btn vuoto" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(testo)}">Invia su WhatsApp</a><button class="btn rosso" data-chiudi style="margin-left:auto">Fatto</button></div>`, { chiudiFuori: false });
      w.el.querySelector('[data-copia]').onclick = async () => { try { await navigator.clipboard.writeText(testo); avviso('Credenziali copiate'); } catch { avviso('Copia non riuscita: seleziona il testo a mano.', { errore: true }); } };
      w.el.querySelector('[data-chiudi]').onclick = w.chiudi;
    }

    $('#u-nuovo', el).onclick = () => {
      const w = ui.finestra(`<h2>Nuovo utente</h2><form novalidate><div class="campi">
          <div class="largo"><label for="n-nome">Nome e cognome</label><input id="n-nome" required autocomplete="off"></div>
          <div class="largo"><label for="n-email">Email</label><input id="n-email" type="email" required autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="es. mario.rossi@eurowork.it">
            <span class="nota">Serve solo per entrare: non viene inviata nessuna email. Se la persona non ne ha una, inventane una, es. nome.cognome@eurowork.it.</span></div>
          ${campoPassword('n-pw', generaPassword())}
          <div class="largo"><label for="n-ruolo">Ruolo</label><select id="n-ruolo"><option value="capocantiere">Capocantiere (app di cantiere)</option><option value="admin">Ufficio (vede tutto il gestionale)</option></select></div>
        </div><p class="errore" role="alert" hidden></p>
        <div class="azioni"><button type="button" class="btn vuoto" data-annulla>Annulla</button><button type="submit" class="btn rosso">Crea utente</button></div></form>`, { chiudiFuori: false });
      const f = w.el.querySelector('form'), msg = w.el.querySelector('.errore');
      w.el.querySelector('[data-genera]').onclick = () => { $('#n-pw', f).value = generaPassword(); };
      w.el.querySelector('[data-annulla]').onclick = w.chiudi;
      f.addEventListener('submit', async e => {
        e.preventDefault(); msg.hidden = true;
        const nome = $('#n-nome', f).value.trim(), email = $('#n-email', f).value.trim().toLowerCase(), pw = $('#n-pw', f).value, ruolo = $('#n-ruolo', f).value;
        const sbaglio = !nome ? 'Scrivi nome e cognome.' : !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? 'Scrivi un\'email valida, es. mario.rossi@eurowork.it.' : pw.length < 8 ? 'La password deve avere almeno 8 caratteri.' : '';
        if (sbaglio) { msg.hidden = false; msg.textContent = sbaglio; return; }
        const b = f.querySelector('[type=submit]'); b.disabled = true;
        try {
          await db.rpc('crea_utente', { p_email: email, p_password: pw, p_nome: nome, p_ruolo: ruolo });
          w.chiudi(); ui.dimentica('profili'); disegna();
          mostraCredenziali('Utente creato', nome, email, pw);
        } catch (err) {
          msg.hidden = false;
          msg.textContent = /crea_utente|function|404|Could not find/i.test(err.message) ? 'Manca l\'aggiornamento del database: in Supabase esegui il file aggiornamento-utenti.sql (SQL Editor → Run).' : err.message;
        } finally { b.disabled = false; }
      });
    };

    $('#u-tab', el).addEventListener('click', async e => {
      const tr = e.target.closest('tr'); if (!tr) return;
      if (e.target.closest('[data-password]')) {
        const email = tr.dataset.email, nome = tr.querySelector('[data-c=nome]').value.trim();
        const w = ui.finestra(`<h2>Nuova password</h2><p class="nota">Per ${esc(nome || email)} (${esc(email)}). La vecchia password smette di funzionare.</p>
          <form novalidate style="margin-top:14px"><div class="campi">${campoPassword('c-pw', generaPassword())}</div><p class="errore" role="alert" hidden></p>
          <div class="azioni"><button type="button" class="btn vuoto" data-annulla>Annulla</button><button type="submit" class="btn rosso">Cambia password</button></div></form>`, { chiudiFuori: false });
        const f = w.el.querySelector('form'), msg = w.el.querySelector('.errore');
        w.el.querySelector('[data-genera]').onclick = () => { $('#c-pw', f).value = generaPassword(); };
        w.el.querySelector('[data-annulla]').onclick = w.chiudi;
        f.addEventListener('submit', async ev => {
          ev.preventDefault(); msg.hidden = true;
          const pw = $('#c-pw', f).value;
          if (pw.length < 8) { msg.hidden = false; msg.textContent = 'La password deve avere almeno 8 caratteri.'; return; }
          const b = f.querySelector('[type=submit]'); b.disabled = true;
          try { await db.rpc('imposta_password_utente', { p_id: tr.dataset.id, p_password: pw }); w.chiudi(); mostraCredenziali('Password cambiata', nome, email, pw); }
          catch (err) { msg.hidden = false; msg.textContent = /imposta_password_utente|function|404|Could not find/i.test(err.message) ? 'Manca l\'aggiornamento del database: in Supabase esegui il file aggiornamento-utenti.sql (SQL Editor → Run).' : err.message; }
          finally { b.disabled = false; }
        });
        return;
      }
      if (!e.target.closest('[data-salva]')) return;
      const v = c => tr.querySelector(`[data-c=${c}]`).value;
      try { await db.aggiorna('profili', tr.dataset.id, { nome: v('nome').trim(), ruolo: v('ruolo'), attivo: v('attivo') === 'true' }); ui.dimentica('profili'); avviso('Utente salvato'); disegna(); }
      catch (err) { errore(err); }
    });
    disegna();
  });
})();
