/* Conti di casa: interfaccia.
   Dati sotto  houses/<casa>  nel Realtime Database (vedi store.js):
     people/<id>        { name, joinedAt }                       una per persona, massimo due
     open/<id>          { title, amount, paidBy, split, date, createdAt, createdBy }   spese da saldare
     settlements/<id>   { at, by, amount, from, to, count, items: { <id>: spesa } }    saldi chiusi, con le loro spese
   Chi sei lo ricorda questo telefono (localStorage): non ci sono account.
   Gli importi sono centesimi interi. La logica dei soldi sta in logic.js. */
(function () {
  'use strict';

  const L = window.ContiLogic;
  const Store = window.ContiStore;
  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rand = (a) => crypto.getRandomValues(a);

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

  /* ---------- memoria del telefono ---------- */
  const lsGet = (k) => { try { return localStorage.getItem(k); } catch (_) { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (_) { /* archivio bloccato: si riconfigura a ogni apertura */ } };
  const lsDel = (k) => { try { localStorage.removeItem(k); } catch (_) { /* niente da togliere */ } };
  const CFG_KEY = 'conti.cfg';
  const uidKey = (house) => 'conti.uid.' + house;
  const loadCfg = () => L.parseInvite(lsGet(CFG_KEY) || '');
  const saveCfg = (cfg) => lsSet(CFG_KEY, L.buildInvite('', cfg).slice(1));

  const S = {
    cfg: null, store: null, me: null,
    needSetup: false, status: 'connecting', loaded: false, slow: false,
    tree: {}, people: [], open: [], settlements: [],
    expanded: new Set(), historyOpen: false,
    renaming: false, nameInit: false, busy: false,
    editId: null, formOpen: false, delArmed: false, confirmReopen: null,
  };

  /* ---------- persone ---------- */
  const sortedPeople = () => [...S.people].sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0) || (a.id < b.id ? -1 : 1));
  const meP = () => (S.me && S.people.find((p) => p.id === S.me)) || null;
  const otherP = () => sortedPeople().find((p) => p.id !== S.me) || null;
  // il colore dipende solo dall'ordine di arrivo: lo stesso su entrambi i telefoni
  const colorOf = (id) => (sortedPeople().findIndex((p) => p.id === id) === 1 ? 'b' : 'a');
  const nameOf = (id) => (id === S.me ? 'Tu' : (S.people.find((p) => p.id === id) || {}).name || 'L’altra persona');
  const initial = (name) => ([...String(name || '?').trim()][0] || '?').toUpperCase();
  const avatar = (id) => {
    const p = S.people.find((x) => x.id === id);
    return `<span class="av ${colorOf(id)}" aria-hidden="true">${esc(initial(p && p.name))}</span>`;
  };
  const inviteLink = () => L.buildInvite(location.href, S.cfg);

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
  const stripId = (e) => { const { id, ...rest } = e; return rest; }; // eslint-disable-line no-unused-vars

  /* ---------- messaggi ---------- */
  let toastTimer = 0;
  function toast(msg, ms = 3200) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms);
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (_) { /* si prova il vecchio metodo */ }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.className = 'sr';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
    ta.remove();
    return ok;
  }

  /* ---------- disegno ---------- */
  let raf = 0;
  function render() {
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; paint(); });
  }

  const VIEWS = { loading: '#view-loading', setup: '#view-setup', fatal: '#view-fatal', name: '#view-name', full: '#view-full', home: '#home' };

  function currentStatus() {
    if (S.needSetup) return 'setup';
    if (!S.loaded) return S.status === 'denied' ? 'fatal' : 'loading';
    if (S.renaming) return 'name';
    if (meP()) return 'home';
    if (S.people.length >= 2) return 'full';
    return 'name';
  }

  function paint() {
    const st = currentStatus();
    for (const [key, sel] of Object.entries(VIEWS)) $(sel).hidden = key !== st;
    $('#fab').hidden = !(st === 'home' && otherP());

    if (st === 'loading') $('#loading-note').hidden = !S.slow;
    if (st === 'name') paintName(); else S.nameInit = false;
    if (st === 'full') paintFull();
    if (st === 'home') paintHome();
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

  function paintFull() {
    $('#full-choices').innerHTML = sortedPeople().map((p) => `<button class="btn btn-soft" type="button" data-claim="${esc(p.id)}"><span class="av ${colorOf(p.id)}" aria-hidden="true">${esc(initial(p.name))}</span>Sono ${esc(p.name)}</button>`).join('');
  }

  function paintHome() {
    const home = $('#home');
    const active = document.activeElement;
    const key = active && home.contains(active) && active.dataset && active.dataset.act
      ? { act: active.dataset.act, id: active.dataset.id, sid: active.dataset.sid } : null;

    const o = otherP();
    const sum = L.summarize(S.open, S.me);
    let html = '<div class="stack">';

    if (S.status === 'denied') html += '<div class="banner" role="alert">Il database non lascia entrare. Controlla di aver pubblicato le regole (punto 3 della configurazione).</div>';
    else if (S.status === 'offline') html += '<div class="banner">Sei offline: vedi gli ultimi dati salvati su questo telefono. Le modifiche partono solo con la connessione.</div>';

    html += o ? heroHtml(sum, o) : waitingHtml();
    if (o) html += listHtml(sum);
    html += historyHtml();
    html += `<p class="foot"><span>Sei <b>${esc(meP().name)}</b></span><button class="btn-link" type="button" data-act="rename">Cambia nome</button><button class="btn-link" type="button" data-act="copy-link">Link d’invito</button></p>`;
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
      <p class="hero-note">Manda questo link all’altra persona: quando lo apre e scrive il proprio nome, potete iniziare.</p>
      <div class="invite-actions">
        <button class="btn btn-hero" type="button" data-act="copy-link">Copia il link</button>
        ${navigator.share ? '<button class="btn btn-ghost-hero" type="button" data-act="share-link">Condividi…</button>' : ''}
      </div>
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

    return `<section class="hero">
      <div class="hero-top">${pill}<span class="hero-count">${countTxt}</span></div>
      <p class="hero-sub">${head}</p>
      ${big}
      ${bar}
      <button class="btn btn-hero" type="button" data-act="settle" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Un attimo…' : 'Segna come saldato'}</button>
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
    if (!S.open.length) return ''; // la scheda in alto dice già "Siete pari"
    const items = [...S.open].sort(byDateDesc);
    return `<section class="block">
      <div class="block-head"><h2>Da saldare</h2><span>Totale ${esc(fmt(sum.total))}</span></div>
      <ul class="list">${items.map((e) => expenseRow(e, true)).join('')}</ul>
    </section>`;
  }

  function settlementText(s) {
    const amt = esc(fmt(s.amount || 0));
    if (!s.amount) return 'Eravate pari';
    if (s.to === S.me) return `${esc(nameOf(s.from))} ti ha dato <b>${amt}</b>`;
    if (s.from === S.me) return `Hai dato <b>${amt}</b> a ${esc(nameOf(s.to))}`;
    return `${esc(nameOf(s.from))} ha dato <b>${amt}</b> a ${esc(nameOf(s.to))}`;
  }

  const itemsOf = (s) => validExpenses(s.items).sort(byDateDesc);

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
        const items = itemsOf(s);
        let body = '';
        if (open) {
          body = `<ul class="list">${items.map((e) => expenseRow(e, false)).join('')}</ul>`;
          if (i === 0) {
            const armed = S.confirmReopen === s.id;
            body += `<div class="hist-foot"><button class="btn-link ${armed ? 'danger armed' : ''}" type="button" data-act="reopen" data-sid="${esc(s.id)}" ${S.busy ? 'disabled' : ''}>${armed ? 'Tocca ancora per riaprire' : 'Riapri questo saldo'}</button></div>`;
          }
        }
        const count = s.count || items.length;
        html += `<li>
          <button class="hist-head" type="button" data-act="toggle-hist" data-sid="${esc(s.id)}" aria-expanded="${open}">
            <span class="hist-date">${esc(dayLabel(L.ymdLocal(new Date(s.at || 0))))}</span>
            <span class="hist-text">${settlementText(s)}</span>
            <span class="hist-count">${count} ${count === 1 ? 'spesa' : 'spese'}</span><i class="chev" aria-hidden="true"></i>
          </button>
          ${open ? `<div class="hist-body">${body}</div>` : ''}
        </li>`;
      });
      html += '</ul>';
    }
    return html + '</section>';
  }

  /* ---------- dati ---------- */
  function validExpenses(map) {
    return Object.entries(map || {})
      .map(([id, e]) => ({ id, ...e }))
      .filter((e) => e && typeof e.amount === 'number' && e.amount > 0 && typeof e.paidBy === 'string');
  }

  function onTree(tree) {
    S.tree = tree;
    S.people = Object.entries(tree.people || {}).filter(([, p]) => p && typeof p.name === 'string').map(([id, p]) => ({ id, ...p }));
    S.open = validExpenses(tree.open).map((e) => ({ ...e, title: String(e.title == null ? 'Spesa' : e.title) }));
    S.settlements = Object.entries(tree.settlements || {}).filter(([, s]) => s && typeof s === 'object').map(([id, s]) => ({ id, ...s })).sort((a, b) => (b.at || 0) - (a.at || 0));
    const ids = new Set(S.settlements.map((s) => s.id));
    for (const id of [...S.expanded]) if (!ids.has(id)) S.expanded.delete(id);
    S.loaded = true;
    render();
  }

  function onStatus(status) {
    S.status = status;
    render();
  }

  function connectHouse(cfg) {
    if (S.store) S.store.stop();
    S.cfg = cfg;
    S.needSetup = false;
    S.loaded = false;
    S.me = lsGet(uidKey(cfg.house));
    S.store = Store.createStore(cfg, { onTree, onStatus });
    S.store.start();
    clearTimeout(S.slowTimer);
    S.slowTimer = setTimeout(() => { S.slow = true; render(); }, 10000);
    render();
  }

  /* ---------- prima configurazione e inviti ---------- */
  const RULES = `{
  "rules": {
    "houses": {
      "$house": {
        ".read": "$house.length >= 20",
        ".write": "$house.length >= 20"
      }
    }
  }
}`;
  $('#rules').textContent = RULES;
  $('#copy-rules').addEventListener('click', async () => toast((await copyText(RULES)) ? 'Regole copiate' : 'Non riesco a copiare: selezionale a mano'));

  function adopt(cfg) {
    saveCfg(cfg);
    history.replaceState(null, '', L.buildInvite(location.href, cfg)); // il link resta nella barra: "Aggiungi a Home" lo porta con sé
    connectHouse(cfg);
  }

  $('#setup-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const err = $('#setup-err');
    const btn = $('#setup-save');
    const fail = (msg) => { err.textContent = msg; err.hidden = false; };
    err.hidden = true;
    const db = L.normalizeDbUrl($('#f-db').value);
    if (!db) { fail('Questo non sembra l’indirizzo di un database Firebase. Deve cominciare con https:// e finire con firebasedatabase.app o firebaseio.com.'); return; }
    const cfg = { db, house: L.newId(24, rand) };
    btn.disabled = true;
    btn.textContent = 'Controllo…';
    const r = await Store.probe(cfg);
    btn.disabled = false;
    btn.textContent = 'Collega e inizia';
    if (r === 'denied') { fail('Il database esiste ma non lascia entrare. Incolla le regole del punto 3 e premi Pubblica, poi riprova.'); return; }
    if (r === 'unreachable') { fail('Non riesco a raggiungere il database. Controlla l’indirizzo e la connessione.'); return; }
    adopt(cfg);
  });

  $('#invite-form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const err = $('#invite-err');
    const cfg = L.parseInvite($('#f-invite').value);
    if (!cfg) { err.textContent = 'Questo non è un link d’invito valido. Copialo per intero.'; err.hidden = false; return; }
    err.hidden = true;
    adopt(cfg);
  });

  $('#fatal-reset').addEventListener('click', () => {
    lsDel(CFG_KEY);
    history.replaceState(null, '', location.pathname + location.search);
    if (S.store) S.store.stop();
    S.store = null; S.cfg = null; S.needSetup = true; S.status = 'connecting';
    render();
  });

  window.addEventListener('hashchange', () => {
    const cfg = L.parseInvite(location.hash);
    if (cfg && (!S.cfg || cfg.house !== S.cfg.house)) { saveCfg(cfg); location.reload(); }
  });

  /* ---------- clic nella pagina ---------- */
  $('#home').addEventListener('click', async (ev) => {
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
      case 'toggle-hist':
        if (S.expanded.has(t.dataset.sid)) S.expanded.delete(t.dataset.sid); else S.expanded.add(t.dataset.sid);
        render();
        break;
      case 'reopen': reopenClick(t.dataset.sid); break;
      case 'rename': S.renaming = true; S.nameInit = false; render(); break;
      case 'copy-link': toast((await copyText(inviteLink())) ? 'Link copiato' : 'Non riesco a copiare il link'); break;
      case 'share-link':
        try { await navigator.share({ title: 'Conti di casa', text: 'Dividiamo qui le spese di casa:', url: inviteLink() }); } catch (_) { /* annullato */ }
        break;
    }
  });
  $('#fab').addEventListener('click', () => openSheet(null));

  $('#full-choices').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-claim]');
    if (!b) return;
    S.me = b.dataset.claim;
    lsSet(uidKey(S.cfg.house), S.me);
    render();
  });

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
      if (!S.me) { S.me = L.newId(16, rand); lsSet(uidKey(S.cfg.house), S.me); }
      if (meP()) await S.store.patch({ ['people/' + S.me + '/name']: name });
      else await S.store.patch({ ['people/' + S.me]: { name, joinedAt: Date.now() } });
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
        const old = S.open.find((e) => e.id === id);
        if (!old) { toast('Questa spesa è già stata saldata, non si può più modificare.'); return; }
        await S.store.patch({ ['open/' + id]: { ...stripId(old), ...payload } });
        toast('Spesa aggiornata');
      } else {
        const newId = 'e' + Date.now().toString(36) + L.newId(4, rand);
        await S.store.patch({ ['open/' + newId]: { ...payload, createdAt: Date.now(), createdBy: S.me } });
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
    try { await S.store.patch({ ['open/' + id]: null }); toast('Spesa eliminata'); }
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

  // Una sola scrittura: le spese escono da "open" ed entrano nel saldo tutte insieme, oppure non succede niente.
  // La chiave del saldo dipende dalle spese: se lo toccate in due nello stesso momento, scrivete lo stesso record.
  async function settle() {
    const o = otherP();
    if (S.busy || !o || !S.open.length) return;
    S.busy = true;
    render();
    try {
      const list = S.open.slice();
      const sid = L.settlementKey(list.map((e) => e.id));
      const rec = L.settlementRecord(list, S.me, o.id, Date.now(), S.me);
      rec.items = Object.fromEntries(list.map((e) => [e.id, stripId(e)]));
      const updates = { ['settlements/' + sid]: rec };
      for (const e of list) updates['open/' + e.id] = null;
      await S.store.patch(updates);
      toast('Saldato. Il conto riparte da zero.');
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
    const s = S.settlements.find((x) => x.id === sid);
    if (S.busy || !s) return;
    S.busy = true;
    render();
    try {
      const updates = { ['settlements/' + sid]: null };
      for (const e of itemsOf(s)) updates['open/' + e.id] = stripId(e);
      await S.store.patch(updates);
      S.expanded.delete(sid);
      toast('Saldo riaperto: le spese sono di nuovo da saldare.');
    } catch (_) {
      toast('Non sono riuscito a riaprire il saldo. Riprova.', 4200);
    } finally {
      S.busy = false;
      render();
    }
  }

  /* ---------- avvio ---------- */
  function boot() {
    const fromLink = L.parseInvite(location.hash);
    if (fromLink) saveCfg(fromLink);
    const cfg = fromLink || loadCfg();
    if (!cfg) { S.needSetup = true; render(); return; }
    if (!fromLink) history.replaceState(null, '', L.buildInvite(location.href, cfg)); // così "Aggiungi a Home" salva anche il collegamento
    connectHouse(cfg);
  }
  boot();
})();
