/* Logica dei conti: funzioni pure, nessun accesso a pagina o database.
   Gli importi sono sempre interi in centesimi. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ContiLogic = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const MAX_CENTS = 100000000; // 1.000.000 €

  /** Legge "12,50", "12.5", "1.234,56", "1.234", "€ 8" e restituisce centesimi, oppure null. */
  function parseAmount(input) {
    let s = String(input == null ? '' : input).replace(/[€\s]/g, '').replace(/[.,]$/, '');
    if (!s) return null;
    if (s.includes(',') && s.includes('.')) {
      // l'ultimo separatore è il decimale, l'altro separa le migliaia
      s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    } else if (!s.includes(',') && /^\d{1,3}(\.\d{3})+$/.test(s)) {
      s = s.replace(/\./g, ''); // "1.234" = milleduecentotrentaquattro
    } else {
      s = s.replace(',', '.');
    }
    if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
    const cents = Math.round(parseFloat(s) * 100);
    return cents > 0 && cents <= MAX_CENTS ? cents : null;
  }

  /** 1250 -> "12,50" (per riempire il campo importo). */
  function centsToInput(cents) {
    return (cents / 100).toFixed(2).replace('.', ',');
  }

  /** Quanto deve, a chi ha pagato, l'altra persona per questa spesa. */
  function owedOf(expense) {
    return expense.split === 'full' ? expense.amount : Math.round(expense.amount / 2);
  }

  /**
   * Riepilogo di un elenco di spese dal punto di vista di meId.
   * net > 0: l'altra persona deve a meId. net < 0: meId deve all'altra.
   */
  function summarize(list, meId) {
    let net = 0, paidMe = 0, paidOther = 0, total = 0;
    for (const e of list) {
      const owed = owedOf(e);
      total += e.amount;
      if (e.paidBy === meId) { net += owed; paidMe += e.amount; }
      else { net -= owed; paidOther += e.amount; }
    }
    return { net, paidMe, paidOther, total, count: list.length };
  }

  /** Record da salvare nello storico quando si salda quest'elenco di spese. */
  function settlementRecord(list, meId, otherId, now, by) {
    const sum = summarize(list, meId);
    return {
      at: now,
      by,
      amount: Math.abs(sum.net),
      from: sum.net > 0 ? otherId : sum.net < 0 ? meId : null, // chi paga
      to: sum.net > 0 ? meId : sum.net < 0 ? otherId : null,   // chi riceve
      count: sum.count,
    };
  }

  /** Data locale come AAAA-MM-GG (mai in UTC: a mezzanotte darebbe il giorno sbagliato). */
  function ymdLocal(date) {
    const p = (n) => String(n).padStart(2, '0');
    return date.getFullYear() + '-' + p(date.getMonth() + 1) + '-' + p(date.getDate());
  }

  /* ---------- albero dei dati (Realtime Database) ---------- */

  const splitPath = (p) => String(p == null ? '' : p).split('/').filter(Boolean);

  /** Copia senza null né undefined: il database non conserva i campi nulli. */
  function clean(v) {
    if (v == null) return undefined;
    if (typeof v !== 'object') return v;
    const out = {};
    for (const [k, x] of Object.entries(v)) {
      const c = clean(x);
      if (c !== undefined) out[k] = c;
    }
    return Object.keys(out).length ? out : undefined;
  }

  /** Scrive (o cancella, con null) un valore in un percorso e toglie i rami rimasti vuoti. */
  function setPath(root, segs, value) {
    const v = clean(value);
    if (!segs.length) return v === undefined ? {} : v;
    root = root || {};
    let node = root;
    const chain = [];
    for (let i = 0; i < segs.length - 1; i++) {
      const k = segs[i];
      if (node[k] == null || typeof node[k] !== 'object') {
        if (v === undefined) return root;
        node[k] = {};
      }
      chain.push([node, k]);
      node = node[k];
    }
    const last = segs[segs.length - 1];
    if (v === undefined) delete node[last]; else node[last] = v;
    for (let i = chain.length - 1; i >= 0; i--) {
      const [parent, key] = chain[i];
      if (parent[key] && Object.keys(parent[key]).length === 0) delete parent[key]; else break;
    }
    return root;
  }

  /** Applica un evento del flusso: "put" sostituisce, "patch" unisce (le chiavi possono essere percorsi). */
  function applyEvent(tree, path, data, merge) {
    const base = splitPath(path);
    if (!merge) return setPath(tree, base, data);
    for (const [k, v] of Object.entries(data || {})) tree = setPath(tree, base.concat(splitPath(k)), v);
    return tree || {};
  }

  /* ---------- collegamento e inviti ---------- */

  /** Accetta solo database Firebase (o localhost per provare). Restituisce l'origine pulita, oppure null. */
  function normalizeDbUrl(input) {
    let u;
    try { u = new URL(String(input == null ? '' : input).trim()); } catch (_) { return null; }
    const firebase = u.protocol === 'https:' && /(^|\.)(firebaseio\.com|firebasedatabase\.app)$/.test(u.hostname);
    const local = u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
    return firebase || local ? u.origin : null;
  }

  const HOUSE_RE = /^[a-z0-9]{20,64}$/;

  /** Legge un link d'invito (o solo la sua parte dopo #). */
  function parseInvite(text) {
    const s = String(text == null ? '' : text).trim();
    const i = s.indexOf('#');
    const params = new URLSearchParams(i >= 0 ? s.slice(i + 1) : s);
    const db = normalizeDbUrl(params.get('db') || '');
    const house = params.get('h') || '';
    return db && HOUSE_RE.test(house) ? { db, house } : null;
  }

  function buildInvite(pageUrl, cfg) {
    return String(pageUrl).split('#')[0] + '#' + new URLSearchParams({ db: cfg.db, h: cfg.house }).toString();
  }

  /** Identificativo casuale di n caratteri [a-z0-9]; rand è crypto.getRandomValues. */
  function newId(n, rand) {
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let out = '';
    while (out.length < n) {
      const bytes = rand(new Uint8Array(n * 2));
      for (const b of bytes) {
        if (b < 252 && out.length < n) out += chars[b % 36]; // 252 = 7 * 36: niente distorsione
      }
    }
    return out;
  }

  /** Chiave del saldo: stessa per le stesse spese, così due "saldato" insieme scrivono lo stesso record. */
  function settlementKey(ids) {
    const joined = [...ids].sort().join(',');
    let a = 0x811c9dc5, b = 0x01000193;
    for (let i = 0; i < joined.length; i++) {
      a = Math.imul(a ^ joined.charCodeAt(i), 0x01000193) >>> 0;
      b = Math.imul(b + joined.charCodeAt(i), 0x85ebca6b) >>> 0;
    }
    return 's' + a.toString(36) + b.toString(36) + ids.length.toString(36);
  }

  return {
    parseAmount, centsToInput, owedOf, summarize, settlementRecord, ymdLocal, MAX_CENTS,
    splitPath, clean, setPath, applyEvent, normalizeDbUrl, parseInvite, buildInvite, newId, settlementKey,
  };
});
