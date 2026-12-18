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

  return { parseAmount, centsToInput, owedOf, summarize, settlementRecord, ymdLocal, MAX_CENTS };
});
