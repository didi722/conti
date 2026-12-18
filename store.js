/* Collegamento al Realtime Database di Firebase, senza librerie: solo fetch ed EventSource.
   Tutti i dati di una coppia stanno sotto  <database>/houses/<codice casa>.
   - lettura in diretta: flusso di eventi (put / patch), ogni cambio arriva subito all'altro telefono
   - scrittura: un'unica PATCH su più percorsi, quindi atomica (tutto o niente) */
(function () {
  'use strict';
  const L = window.ContiLogic;

  /** Verifica che il database risponda e che le regole lascino entrare. 'ok' | 'denied' | 'unreachable' */
  async function probe(cfg) {
    try {
      const res = await fetch(`${cfg.db}/houses/${cfg.house}.json?shallow=true`);
      if (res.ok) return 'ok';
      if (res.status === 401 || res.status === 403) return 'denied';
      return 'unreachable';
    } catch (_) {
      return 'unreachable';
    }
  }

  function createStore(cfg, hooks) {
    const url = `${cfg.db}/houses/${cfg.house}.json`;
    const cacheKey = 'conti.cache.' + cfg.house;
    let tree = {};
    let es = null;
    let retry = 0;
    let cacheTimer = 0;
    let stopped = false;
    let status = 'connecting';

    const setStatus = (s) => { if (s !== status) { status = s; hooks.onStatus(s); } };

    function saveCache() {
      clearTimeout(cacheTimer);
      cacheTimer = setTimeout(() => {
        try { localStorage.setItem(cacheKey, JSON.stringify(tree)); } catch (_) { /* spazio finito o archivio bloccato */ }
      }, 300);
    }

    function loadCache() {
      try {
        const raw = localStorage.getItem(cacheKey);
        if (raw) { tree = JSON.parse(raw) || {}; return true; }
      } catch (_) { /* copia illeggibile: si riparte dal database */ }
      return false;
    }

    function onEvent(merge) {
      return (ev) => {
        let msg;
        try { msg = JSON.parse(ev.data); } catch (_) { return; }
        if (!msg) return;
        tree = L.applyEvent(tree, msg.path, msg.data, merge);
        saveCache();
        hooks.onTree(tree, true);
      };
    }

    async function whyClosed() {
      // EventSource non dice perché si è chiuso: lo chiediamo con una richiesta normale
      const r = await probe(cfg);
      setStatus(r === 'denied' ? 'denied' : 'offline');
    }

    function connect() {
      if (stopped) return;
      if (es) es.close();
      clearTimeout(retry);
      es = new EventSource(url);
      es.onopen = () => setStatus('online');
      es.addEventListener('put', onEvent(false));
      es.addEventListener('patch', onEvent(true));
      es.addEventListener('cancel', () => { setStatus('denied'); es.close(); });
      es.addEventListener('auth_revoked', () => { setStatus('denied'); es.close(); });
      es.onerror = () => {
        if (stopped) return;
        setStatus('offline');
        if (es.readyState === EventSource.CLOSED) {
          es.close();
          whyClosed();
          retry = setTimeout(connect, 8000);
        }
      };
    }

    // Il telefono "addormenta" il flusso in tasca: al ritorno si riapre per avere subito i dati veri.
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') connect(); });
    window.addEventListener('online', connect);

    async function resync() {
      const res = await fetch(url);
      if (!res.ok) throw new Error('http ' + res.status);
      tree = (await res.json()) || {};
      saveCache();
      hooks.onTree(tree, true);
    }

    return {
      start() {
        if (loadCache()) hooks.onTree(tree, false); // si parte subito con l'ultima copia salvata
        connect();
      },
      stop() { stopped = true; if (es) es.close(); clearTimeout(retry); },
      get tree() { return tree; },

      /** Applica subito a schermo e scrive sul database; se la scrittura fallisce torna com'era e lancia l'errore. */
      async patch(updates) {
        const before = JSON.stringify(tree);
        for (const [path, value] of Object.entries(updates)) tree = L.setPath(tree, L.splitPath(path), value);
        saveCache();
        hooks.onTree(tree, true);
        try {
          const res = await fetch(url, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(updates) });
          if (!res.ok) throw new Error('http ' + res.status);
        } catch (err) {
          try { await resync(); } catch (_) { tree = JSON.parse(before); saveCache(); hooks.onTree(tree, true); }
          throw err;
        }
      },
    };
  }

  window.ContiStore = { createStore, probe };
})();
