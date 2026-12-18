/* Conti di casa: interfaccia e salvataggio.
   Dati nel database condiviso della pagina (capacità `db`), identità con `user`.
     people/{id}      { name, joinedAt }                                  una per persona, massimo due
     expenses/{id}    { title, amount, paidBy, split, date, open, settlementId, createdAt, createdBy }
     settlements/{id} { at, by, amount, from, to, count }                 uno per ogni "saldato"
     meta/lock        lease breve per non saldare in due nello stesso momento
   Gli importi sono centesimi interi. La logica dei soldi sta in logic.js. */
(function () {
  'use strict';

  const L = window.ContiLogic;
  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const EUR = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' });
  const fmt = (cents) => EUR.format(cents / 100);
  function fmtParts(cents) {
    let int = '', dec = '', cur = '€';
    for (const p of EUR.formatToParts(cents / 100)) {
      if (p.type === 'integer' || p.type === 'group') int += p.value;
      else if (p.type === 'decimal' || p.type === 'fraction') dec += p.value;
      else if (p.type === 'currency') cur = p.value;
    }
    return { int, dec, cur };
  }

  const CHIPS = ['Spesa', 'Affitto', 'Luce', 'Gas', 'Internet', 'Cena fuori'];

  const S = {
    db: null, user: null, me: null, canWrite: true,
    people: [], peopleReady: false, peopleFresh: false,
    open: [], openLoaded: false,
    settlements: [],
    history: {}, expanded: new Set(), historyOpen: false,
    renaming: false, nameInit: false,
    busy: false, slow: false, error: null, fatal: null,
    editId: null, formOpen: false, delArmed: false, confirmReopen: null,
    pendingForm: null,
  };

  const col = (name) => S.db.collection(name);
  const docRef = (path) => S.db.doc(path);

  /* ---------- persone ---------- */
  const sortedPeople = () => [...S.people].sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0) || (a.id < b.id ? -1 : 1));
  const meP = () => S.people.find((p) => p.id === S.me) || null;
  const otherP = () => sortedPeople().find((p) => p.id !== S.me) || null;
  // il colore dipende solo dall'ordine di arrivo: lo stesso su entrambi i telefoni
  const colorOf = (id) => (sortedPeople().findIndex((p) => p.id === id) === 1 ? 'b' : 'a');
  const nameOf = (id) => (id === S.me ? 'Tu' : (S.people.find((p) => p.id === id) || {}).name || 'L’altra persona');
  const initial = (name) => ([...String(name || '?').trim()][0] || '?').toUpperCase();
  const avatar = (id) => {
    const p = S.people.find((x) => x.id === id);
    return `<span class="av ${colorOf(id)}" aria-hidden="true">${esc(initial(p && p.name))}</span>`;
  };

  /* ---------- date ---------- */
  const todayYmd = () => L.ymdLocal(new Date());
  function dayLabel(ymd) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd || '');
    if (!m) return '';
    const d = new Date(+m[1], +m[2] - 1, +m[3]);
    const now = new Date();
    const t0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const diff = Math.round((t0 - d) / 86400000);
    if (diff === 0) return 'Oggi';
    if (diff === 1) return 'Ieri';
    const opts = d.getFullYear() === now.getFullYear() ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' };
    return new Intl.DateTimeFormat('it-IT', opts).format(d);
  }
  const byDateDesc = (a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0);

  /* ---------- messaggi ---------- */
  let toastTimer = 0;
  function toast(msg, ms = 3200) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms);
  }

  /* ---------- disegno ---------- */
  let raf = 0;
  function render() {
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; paint(); });
  }

  const VIEWS = { loading: '#view-loading', fatal: '#view-fatal', name: '#view-name', full: '#view-full', home: '#home' };

  function currentStatus() {
    if (S.fatal) return 'fatal';
    if (!S.peopleReady) return 'loading';
    if (S.renaming) return 'name';
    if (meP()) return 'home';
    if (S.people.length >= 2) return 'full';
    return 'name';
  }

  function paint() {
    const st = currentStatus();
    for (const [key, sel] of Object.entries(VIEWS)) $(sel).hidden = key !== st;
    $('#fab').hidden = !(st === 'home' && otherP() && S.canWrite);

    if (st === 'loading') $('#loading-note').hidden = !S.slow;
    if (st === 'fatal') { $('#fatal-title').textContent = S.fatal.title; $('#fatal-text').textContent = S.fatal.text; }
    if (st === 'name') paintName(); else S.nameInit = false;
    if (st === 'home') { paintHome(); maybeRestoreForm(); }
  }

  function paintName() {
    if (!S.nameInit) {
      S.nameInit = true;
      const input = $('#f-name');
      input.value = (meP() && meP().name) || '';
      $('#name-err').hidden = true;
      $('#name-cancel').hidden = !meP();
      setTimeout(() => input.focus(), 50);
    }
  }

  function paintHome() {
    const home = $('#home');
    const active = document.activeElement;
    const key = active && home.contains(active) && active.dataset && active.dataset.act
      ? { act: active.dataset.act, id: active.dataset.id, sid: active.dataset.sid } : null;

    const o = otherP();
    const sum = L.summarize(S.open, S.me);
    let html = '<div class="stack">';

    if (S.error) html += '<div class="banner" role="alert">I conti non sono raggiungibili in questo momento. Riprova tra poco.</div>';
    else if (S.slow && !(S.peopleFresh && S.openLoaded)) html += '<div class="banner">Sto ancora cercando di raggiungere i dati, potrebbero non essere aggiornati.</div>';
    if (!S.canWrite) html += '<div class="banner">Puoi solo guardare i conti. Per aggiungere spese serve il permesso di modifica.</div>';

    html += o ? heroHtml(sum, o) : waitingHtml();
    if (o) html += listHtml(sum);
    html += historyHtml();
    html += `<p class="foot"><span>Sei <b>${esc(meP().name)}</b></span><button class="btn-link" type="button" data-act="rename">Cambia nome</button></p>`;
    html += '</div>';

    home.innerHTML = html;
    home.querySelectorAll('[data-grow]').forEach((el) => { el.style.flexGrow = el.dataset.grow; });
    if (key) {
      let sel = `[data-act="${key.act}"]`;
      if (key.id) sel += `[data-id="${CSS.escape(key.id)}"]`;
      if (key.sid) sel += `[data-sid="${CSS.escape(key.sid)}"]`;
      const el = home.querySelector(sel);
      if (el) el.focus({ preventScroll: true });
    }
  }

  function waitingHtml() {
    return `<section class="hero">
      <div class="hero-top"><span class="pill even">In attesa</span></div>
      <p class="hero-sub">Manca l’altra persona</p>
      <p class="hero-note">Condividi questa pagina con l’altra persona dal tasto in alto. Appena la apre e scrive il proprio nome, potete iniziare.</p>
    </section>`;
  }

  function heroHtml(sum, o) {
    const n = sum.count;
    const countTxt = n === 0 ? '' : `${n} ${n === 1 ? 'spesa' : 'spese'} da saldare`;
    if (n === 0) {
      return `<section class="hero">
        <div class="hero-top"><span class="pill even">Tutto saldato</span></div>
        <p class="hero-even">Siete pari</p>
        <p class="hero-note">Nessuna spesa da saldare. Quando qualcuno paga qualcosa, aggiungila con il tasto in basso.</p>
      </section>`;
    }
    const net = sum.net;
    const abs = Math.abs(net);
    let pill, head, big;
    if (net > 0) {
      pill = '<span class="pill plus">A tuo favore</span>';
      head = `${esc(o.name)} ti deve`;
    } else if (net < 0) {
      pill = '<span class="pill minus">Da restituire</span>';
      head = `Devi a ${esc(o.name)}`;
    } else {
      pill = '<span class="pill even">Pari</span>';
      head = 'Le spese si compensano';
    }
    if (net !== 0) {
      const p = fmtParts(abs);
      big = `<p class="hero-amount" aria-label="${esc(fmt(abs))}"><span class="int">${esc(p.int)}</span><span class="dec">${esc(p.dec)}</span><span class="cur">${esc(p.cur)}</span></p>`;
    } else {
      big = '<p class="hero-even">Siete pari</p>';
    }

    const sides = [{ id: S.me, paid: sum.paidMe }, { id: o.id, paid: sum.paidOther }]
      .sort((x, y) => (colorOf(x.id) > colorOf(y.id)) - (colorOf(x.id) < colorOf(y.id)));
    const bar = `<div class="split-wrap">
      <p class="split-cap">Chi ha anticipato</p>
      <div class="split" role="img" aria-label="Hanno anticipato: ${sides.map((s) => `${esc(nameOf(s.id))} ${esc(fmt(s.paid))}`).join(', ')}">
        ${sides.map((s) => `<span class="seg ${colorOf(s.id)}" data-grow="${s.paid}"></span>`).join('')}
        <i class="tick"></i>
      </div>
      <div class="split-legend">${sides.map((s) => `<span class="lg"><i class="dot ${colorOf(s.id)}"></i>${esc(nameOf(s.id))} <b>${esc(fmt(s.paid))}</b></span>`).join('')}</div>
    </div>`;

    const dis = S.busy || !S.canWrite ? 'disabled' : '';
    return `<section class="hero">
      <div class="hero-top">${pill}<span class="hero-count">${countTxt}</span></div>
      <p class="hero-sub">${head}</p>
      ${big}
      ${bar}
      <button class="btn btn-hero" type="button" data-act="settle" ${dis}>${S.busy ? 'Un attimo…' : 'Segna come saldato'}</button>
    </section>`;
  }

  function metaLine(e) {
    const o = otherP();
    const who = e.paidBy === S.me ? 'Pagato da te' : `Pagato da ${nameOf(e.paidBy)}`;
    const how = e.split === 'full' ? (e.paidBy === S.me ? `tutto per ${o ? o.name : 'l’altra persona'}` : 'tutto per te') : 'a metà';
    return `${who} · ${dayLabel(e.date)} · ${how}`;
  }

  function expenseRow(e, editable) {
    const mine = e.paidBy === S.me;
    const owed = L.owedOf(e);
    const inner = `${avatar(e.paidBy)}
      <span class="row-main"><span class="row-title">${esc(e.title)}</span><span class="row-meta">${esc(metaLine(e))}</span></span>
      <span class="row-amt"><span class="tot">${esc(fmt(e.amount))}</span><span class="eff ${mine ? 'plus' : 'minus'}"><span class="sr">${mine ? 'Ti spettano ' : 'Devi '}</span>${mine ? '+' : '−'}${esc(fmt(owed))}</span></span>`;
    return editable
      ? `<li><button class="row" type="button" data-act="edit" data-id="${esc(e.id)}">${inner}</button></li>`
      : `<li><div class="row static">${inner}</div></li>`;
  }

  function listHtml(sum) {
    if (!S.openLoaded && !S.open.length) return '<div class="skeleton"></div>';
    if (!S.open.length) return ''; // la scheda in alto dice già "Siete pari"
    const items = [...S.open].sort(byDateDesc);
    return `<section class="block">
      <div class="block-head"><h2>Da saldare</h2><span>Totale ${esc(fmt(sum.total))}</span></div>
      <ul class="list">${items.map((e) => expenseRow(e, S.canWrite)).join('')}</ul>
    </section>`;
  }

  function settlementText(s) {
    const amt = esc(fmt(s.amount || 0));
    if (!s.amount) return 'Eravate pari';
    if (s.to === S.me) return `${esc(nameOf(s.from))} ti ha dato <b>${amt}</b>`;
    if (s.from === S.me) return `Hai dato <b>${amt}</b> a ${esc(nameOf(s.to))}`;
    return `${esc(nameOf(s.from))} ha dato <b>${amt}</b> a ${esc(nameOf(s.to))}`;
  }

  function historyHtml() {
    if (!S.settlements.length) return '';
    const n = S.settlements.length;
    let html = `<section class="block">
      <button class="hist-toggle" type="button" data-act="toggle-history" aria-expanded="${S.historyOpen}">
        <span>Storico</span><span>${n} ${n === 1 ? 'saldo' : 'saldi'}<i class="chev" aria-hidden="true"></i></span>
      </button>`;
    if (S.historyOpen) {
      html += '<ul class="list">';
      S.settlements.forEach((s, i) => {
        const open = S.expanded.has(s.id);
        const h = S.history[s.id];
        let body = '';
        if (open) {
          if (!h || h.state === 'loading') body = '<p class="hist-note">Carico le spese…</p>';
          else if (h.state === 'error') body = '<p class="hist-note">Non riesco a caricare le spese di questo saldo.</p>';
          else body = `<ul class="list">${h.items.map((e) => expenseRow(e, false)).join('')}</ul>`;
          if (i === 0 && S.canWrite) {
            const armed = S.confirmReopen === s.id;
            body += `<div class="hist-foot"><button class="btn-link ${armed ? 'danger armed' : ''}" type="button" data-act="reopen" data-sid="${esc(s.id)}" ${S.busy ? 'disabled' : ''}>${armed ? 'Tocca ancora per riaprire' : 'Riapri questo saldo'}</button></div>`;
          }
        }
        html += `<li>
          <button class="hist-head" type="button" data-act="toggle-hist" data-sid="${esc(s.id)}" aria-expanded="${open}">
            <span class="hist-date">${esc(dayLabel(L.ymdLocal(new Date(s.at || 0))))}</span>
            <span class="hist-text">${settlementText(s)}</span>
            <span class="hist-count">${s.count || 0} ${s.count === 1 ? 'spesa' : 'spese'}</span><i class="chev" aria-hidden="true"></i>
          </button>
          ${open ? `<div class="hist-body">${body}</div>` : ''}
        </li>`;
      });
      html += '</ul>';
    }
    return html + '</section>';
  }

  /* ---------- clic nella pagina ---------- */
  $('#home').addEventListener('click', (ev) => {
    const t = ev.target.closest('[data-act]');
    if (!t) return;
    switch (t.dataset.act) {
      case 'edit': {
        const e = S.open.find((x) => x.id === t.dataset.id);
        if (e) openSheet(fromExpense(e));
        break;
      }
      case 'settle': openSettleDialog(); break;
      case 'toggle-history': S.historyOpen = !S.historyOpen; render(); break;
      case 'toggle-hist': toggleHist(t.dataset.sid); break;
      case 'reopen': reopenClick(t.dataset.sid); break;
      case 'rename': S.renaming = true; S.nameInit = false; render(); break;
    }
  });
  $('#fab').addEventListener('click', () => openSheet(null));

  async function toggleHist(sid) {
    if (S.expanded.has(sid)) { S.expanded.delete(sid); render(); return; }
    S.expanded.add(sid);
    if (!S.history[sid] || S.history[sid].state === 'error') {
      S.history[sid] = { state: 'loading', items: [] };
      render();
      try {
        const snap = await col('expenses').where('settlementId', '==', sid).get();
        S.history[sid] = { state: 'ready', items: snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort(byDateDesc) };
      } catch (_) {
        S.history[sid] = { state: 'error', items: [] };
      }
    }
    render();
  }

  /* ---------- nome ---------- */
  $('#name-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const name = $('#f-name').value.trim().slice(0, 24);
    const err = $('#name-err');
    if (!name) { err.textContent = 'Scrivi il tuo nome per continuare.'; err.hidden = false; $('#f-name').focus(); return; }
    if (!meP() && S.people.length >= 2) { S.renaming = false; render(); return; }
    const btn = $('#name-save');
    btn.disabled = true;
    try {
      if (meP()) await docRef('people/' + S.me).update({ name });
      else await docRef('people/' + S.me).set({ name, joinedAt: Date.now() });
      S.renaming = false;
      S.nameInit = false;
      render();
    } catch (_) {
      err.textContent = 'Non sono riuscito a salvare. Riprova.';
      err.hidden = false;
    } finally {
      btn.disabled = false;
    }
  });
  $('#name-cancel').addEventListener('click', () => { S.renaming = false; render(); });

  /* ---------- finestra spesa ---------- */
  const sheet = $('#sheet');
  const f = {
    amount: $('#f-amount'), title: $('#f-title'), date: $('#f-date'),
    paidMe: $('#paid-me'), paidOther: $('#paid-other'),
    splitHalf: $('#split-half'), splitFull: $('#split-full'),
    err: $('#sheet-err'), preview: $('#preview'), del: $('#sheet-delete'), save: $('#sheet-save'),
  };

  $('#chips').innerHTML = CHIPS.map((c, i) => `<button class="chip" type="button" data-chip="${i}">${esc(c)}</button>`).join('');
  $('#chips').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-chip]');
    if (!b) return;
    f.title.value = CHIPS[+b.dataset.chip];
    f.title.focus();
    updateSheetUi();
  });

  function fromExpense(e) {
    return { id: e.id, amount: L.centsToInput(e.amount), title: e.title, paid: e.paidBy === S.me ? 'me' : 'other', split: e.split === 'full' ? 'full' : 'half', date: e.date };
  }
  function rawForm() {
    return { id: S.editId, amount: f.amount.value, title: f.title.value, paid: f.paidOther.checked ? 'other' : 'me', split: f.splitFull.checked ? 'full' : 'half', date: f.date.value };
  }

  function openSheet(init) {
    const o = otherP();
    if (!o || !meP()) return;
    const known = init && init.id && S.open.some((e) => e.id === init.id);
    S.editId = known ? init.id : null;
    $('#sheet-title').textContent = S.editId ? 'Modifica spesa' : 'Nuova spesa';
    f.save.textContent = S.editId ? 'Salva modifiche' : 'Aggiungi spesa';
    f.del.hidden = !S.editId;
    resetDelete();
    f.err.hidden = true;

    $('#av-me').className = 'av ' + colorOf(S.me);
    $('#av-me').textContent = initial(meP().name);
    $('#lbl-paid-me').textContent = 'Io';
    $('#av-other').className = 'av ' + colorOf(o.id);
    $('#av-other').textContent = initial(o.name);
    $('#lbl-paid-other').textContent = o.name;

    f.amount.value = init ? init.amount : '';
    f.title.value = init ? init.title : '';
    f.date.value = (init && init.date) || todayYmd();
    f.paidMe.checked = !(init && init.paid === 'other');
    f.paidOther.checked = !!(init && init.paid === 'other');
    f.splitHalf.checked = !(init && init.split === 'full');
    f.splitFull.checked = !!(init && init.split === 'full');
    updateSheetUi();

    S.formOpen = true;
    if (!sheet.open) sheet.showModal();
    f.amount.focus(); // dentro il gesto dell'utente, così sul telefono si apre subito la tastiera
  }

  function updateSheetUi() {
    const o = otherP();
    if (!o) return;
    const payerMe = f.paidMe.checked;
    $('#lbl-split-full').textContent = payerMe ? `Tutto per ${o.name}` : 'Tutto per me';
    const cents = L.parseAmount(f.amount.value);
    if (!cents) {
      f.preview.textContent = 'Scrivi l’importo per vedere come si divide.';
      f.preview.classList.remove('on');
      return;
    }
    const owed = f.splitFull.checked ? cents : Math.round(cents / 2);
    f.preview.textContent = payerMe ? `${o.name} ti deve ${fmt(owed)} per questa spesa.` : `Devi ${fmt(owed)} a ${o.name} per questa spesa.`;
    f.preview.classList.add('on');
  }
  for (const el of [f.amount, f.title, f.paidMe, f.paidOther, f.splitHalf, f.splitFull]) el.addEventListener('input', updateSheetUi);
  for (const el of [f.paidMe, f.paidOther, f.splitHalf, f.splitFull]) el.addEventListener('change', updateSheetUi);

  function closeSheet() { if (sheet.open) sheet.close(); }
  sheet.addEventListener('close', () => { S.formOpen = false; S.editId = null; resetDelete(); });
  sheet.addEventListener('click', (ev) => { if (ev.target === sheet) closeSheet(); });
  $('#sheet-close').addEventListener('click', closeSheet);

  $('#sheet-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const o = otherP();
    const cents = L.parseAmount(f.amount.value);
    if (!cents) {
      f.err.textContent = 'Scrivi un importo valido, per esempio 12,50.';
      f.err.hidden = false;
      f.amount.focus();
      return;
    }
    const raw = rawForm();
    const payload = {
      title: (f.title.value.trim() || 'Spesa').slice(0, 60),
      amount: cents,
      paidBy: f.paidMe.checked ? S.me : o.id,
      split: f.splitFull.checked ? 'full' : 'half',
      date: f.date.value || todayYmd(),
    };
    const id = S.editId;
    closeSheet();
    try {
      if (id) {
        if (!S.open.some((e) => e.id === id)) { toast('Questa spesa è già stata saldata, non si può più modificare.'); return; }
        await docRef('expenses/' + id).update(payload);
        toast('Spesa aggiornata');
      } else {
        await col('expenses').doc().set({ ...payload, open: true, settlementId: null, createdAt: Date.now(), createdBy: S.me });
        toast('Spesa aggiunta');
      }
    } catch (_) {
      toast('Non sono riuscito a salvare. Riprova.');
      openSheet(raw);
    }
  });

  function resetDelete() {
    S.delArmed = false;
    f.del.textContent = 'Elimina spesa';
    f.del.classList.remove('armed');
  }
  f.del.addEventListener('click', async () => {
    if (!S.delArmed) {
      S.delArmed = true;
      f.del.textContent = 'Tocca ancora per eliminare';
      f.del.classList.add('armed');
      setTimeout(() => { if (S.delArmed && sheet.open) resetDelete(); }, 4000);
      return;
    }
    const id = S.editId;
    closeSheet();
    try { await docRef('expenses/' + id).delete(); toast('Spesa eliminata'); }
    catch (_) { toast('Non sono riuscito a eliminare. Riprova.'); }
  });

  /* ---------- saldare ---------- */
  const settleDlg = $('#settle-dlg');
  function openSettleDialog() {
    const o = otherP();
    if (!o || !S.open.length || S.busy) return;
    const sum = L.summarize(S.open, S.me);
    const amt = fmt(Math.abs(sum.net));
    const n = sum.count;
    $('#settle-title').textContent = sum.net > 0 ? `${o.name} ti ha dato ${amt}?` : sum.net < 0 ? `Hai dato ${amt} a ${o.name}?` : (n === 1 ? 'Chiudere questa spesa?' : `Chiudere queste ${n} spese?`);
    $('#settle-text').textContent = `${n === 1 ? 'La spesa passa' : `Le ${n} spese passano`} nello storico e il conto riparte da zero.`;
    settleDlg.showModal();
  }
  $('#settle-no').addEventListener('click', () => settleDlg.close());
  settleDlg.addEventListener('click', (ev) => { if (ev.target === settleDlg) settleDlg.close(); });
  $('#settle-yes').addEventListener('click', () => { settleDlg.close(); settle(); });

  // Un solo "saldato" alla volta, anche se lo toccate in due insieme.
  async function withLease(fn) {
    let lease = { acquired: true };
    try { lease = await docRef('meta/lock').acquire({ holder: S.me, ttlMs: 20000 }); } catch (_) { /* senza lease si prosegue */ }
    if (!lease.acquired) { toast('L’altra persona sta salvando in questo momento. Riprova tra qualche secondo.', 4200); return false; }
    await fn();
    return true;
  }

  async function pool(items, size, fn) {
    let i = 0;
    const run = async () => { while (i < items.length) { const it = items[i++]; await fn(it); } };
    await Promise.all(Array.from({ length: Math.min(size, items.length) }, run));
  }

  async function settle() {
    if (S.busy) return;
    const o = otherP();
    if (!o) return;
    S.busy = true;
    render();
    try {
      await withLease(async () => {
        // elenco fresco dal database, non quello a schermo: l'altra persona potrebbe aver appena saldato
        const snap = await col('expenses').where('open', '==', true).get();
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        if (!list.length) { toast('Non c’è niente da saldare.'); return; }
        const sid = col('settlements').doc().id;
        const done = [];
        let failed = 0;
        await pool(list, 4, async (e) => {
          try { await docRef('expenses/' + e.id).update({ open: false, settlementId: sid }); done.push(e); }
          catch (_) { failed++; }
        });
        if (done.length) {
          // il record dello storico descrive solo le spese davvero chiuse
          const rec = L.settlementRecord(done, S.me, o.id, Date.now(), S.me);
          try { await docRef('settlements/' + sid).set(rec); }
          catch (_) { await docRef('settlements/' + sid).set(rec); }
        }
        if (failed) toast(`${failed} ${failed === 1 ? 'spesa non è stata saldata' : 'spese non sono state saldate'}. Riprova.`, 4200);
        else toast('Saldato. Il conto riparte da zero.');
      });
    } catch (_) {
      toast('Non sono riuscito a salvare. Controlla la connessione e riprova.', 4200);
    } finally {
      S.busy = false;
      render();
    }
  }

  function reopenClick(sid) {
    if (S.confirmReopen !== sid) {
      S.confirmReopen = sid;
      render();
      setTimeout(() => { if (S.confirmReopen === sid) { S.confirmReopen = null; render(); } }, 4000);
      return;
    }
    S.confirmReopen = null;
    reopen(sid);
  }

  async function reopen(sid) {
    if (S.busy) return;
    S.busy = true;
    render();
    try {
      await withLease(async () => {
        const snap = await col('expenses').where('settlementId', '==', sid).get();
        let failed = 0;
        await pool(snap.docs, 4, async (d) => {
          try { await docRef('expenses/' + d.id).update({ open: true, settlementId: null }); }
          catch (_) { failed++; }
        });
        if (failed) { toast('Non sono riuscito a riaprire tutte le spese. Riprova.', 4200); return; }
        await docRef('settlements/' + sid).delete();
        delete S.history[sid];
        S.expanded.delete(sid);
        toast('Saldo riaperto: le spese sono di nuovo da saldare.');
      });
    } catch (_) {
      toast('Non sono riuscito a riaprire il saldo. Riprova.', 4200);
    } finally {
      S.busy = false;
      render();
    }
  }

  /* ---------- aggiornamento dopo una nuova versione della pagina ---------- */
  function maybeRestoreForm() {
    if (!S.pendingForm) return;
    const form = S.pendingForm;
    S.pendingForm = null;
    if (otherP() && S.canWrite) openSheet(form);
  }
  const hot = window.claude && window.claude.hot;
  if (hot && hot.snapshot) hot.snapshot(() => ({ form: S.formOpen ? rawForm() : null }));

  /* ---------- avvio ---------- */
  function fatal(title, text) { S.fatal = { title, text }; render(); }

  async function start(restored) {
    S.pendingForm = (restored && restored.form) || null;
    render();
    if (!window.claude || !window.claude.use) {
      fatal('Apri i conti dal link', 'Questa pagina funziona solo aperta da Claude, con il tuo account.');
      return;
    }
    setTimeout(() => { S.slow = true; render(); }, 10000);

    let db = null, user = null;
    try { [db, user] = await Promise.all([window.claude.use('db'), window.claude.use('user')]); } catch (_) { /* gestito sotto */ }
    if (!db || !user) { fatal('Accedi per aprire i conti', 'Apri il link che ti è stato condiviso e accedi a Claude, poi ricarica la pagina.'); return; }
    S.db = db;
    S.user = user;
    S.me = await user.id();
    if (!S.me) { fatal('Non so chi sei', 'Accedi a Claude con il tuo account e riapri il link.'); return; }
    try { S.canWrite = (await (user.can && user.can('data.write'))) !== false; } catch (_) { S.canWrite = true; }

    const onErr = (e) => { S.error = (e && e.code) || 'unavailable'; render(); };

    col('people').onSnapshot((snap) => {
      S.people = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      // una copia vecchia e vuota non basta per chiedere il nome: si aspetta la risposta vera
      if (!snap.metadata.fromCache || snap.size > 0) S.peopleReady = true;
      if (!snap.metadata.fromCache) S.peopleFresh = true;
      render();
    }, onErr);

    col('expenses').where('open', '==', true).onSnapshot((snap) => {
      S.open = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      if (!snap.metadata.fromCache) S.openLoaded = true;
      render();
    }, onErr);

    col('settlements').orderBy('at', 'desc').limit(60).onSnapshot((snap) => {
      S.settlements = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const ids = new Set(S.settlements.map((s) => s.id));
      for (const id of Object.keys(S.history)) if (!ids.has(id)) delete S.history[id];
      for (const id of [...S.expanded]) if (!ids.has(id)) S.expanded.delete(id);
      render();
    }, onErr);
  }

  if (window.claude && window.claude.hot && window.claude.hot.ready) window.claude.hot.ready(start);
  else start((window.claude && window.claude.hot && window.claude.hot.data) || {});
})();
