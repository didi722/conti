// Esegui con: node logic.test.js
const assert = require('node:assert/strict');
const L = require('./logic.js');

// --- importi scritti a mano
const amounts = {
  '12,50': 1250, '12.50': 1250, '12.5': 1250, '12': 1200, '0,99': 99, ',5': null,
  '1.234,56': 123456, '1,234.56': 123456, '1.234': 123400, '123.456': 12345600, '1.234.567': null,
  '€ 8': 800, ' 8,00 € ': 800, '12,': 1200,
  '0': null, '0,00': null, '': null, 'abc': null, '12,345': null, '-5': null, '2000000': null,
};
for (const [input, expected] of Object.entries(amounts)) {
  assert.equal(L.parseAmount(input), expected, `parseAmount(${JSON.stringify(input)})`);
}
assert.equal(L.centsToInput(1250), '12,50');
assert.equal(L.centsToInput(5), '0,05');

// --- divisione
const mia = (amount, split = 'half') => ({ amount, split, paidBy: 'io' });
const sua = (amount, split = 'half') => ({ amount, split, paidBy: 'lei' });
assert.equal(L.owedOf(mia(4210)), 2105);
assert.equal(L.owedOf(mia(4210, 'full')), 4210);
assert.equal(L.owedOf(mia(501)), 251); // 5,01 € a metà: il centesimo dispari va a chi non ha pagato

// --- saldo
let s = L.summarize([mia(10000), sua(2000)], 'io');
assert.deepEqual(s, { net: 4000, paidMe: 10000, paidOther: 2000, total: 12000, count: 2 }); // 50 - 10 = lei mi deve 40
s = L.summarize([mia(10000), sua(2000)], 'lei'); // stessi dati, vista dall'altra persona
assert.equal(s.net, -4000);
s = L.summarize([mia(3000, 'full'), sua(3000, 'full')], 'io');
assert.equal(s.net, 0); // si compensano
assert.equal(L.summarize([], 'io').net, 0);

// i due punti di vista sono sempre uno l'opposto dell'altro, anche con centesimi dispari
const mix = [mia(501), sua(333), mia(999, 'full'), sua(1, 'full'), sua(7)];
assert.equal(L.summarize(mix, 'io').net, -L.summarize(mix, 'lei').net);

// --- record di saldo
let r = L.settlementRecord([mia(10000)], 'io', 'lei', 123, 'io');
assert.deepEqual(r, { at: 123, by: 'io', amount: 5000, from: 'lei', to: 'io', count: 1 });
r = L.settlementRecord([sua(10000)], 'io', 'lei', 123, 'io');
assert.deepEqual(r, { at: 123, by: 'io', amount: 5000, from: 'io', to: 'lei', count: 1 });
r = L.settlementRecord([mia(1000), sua(1000)], 'io', 'lei', 123, 'lei');
assert.deepEqual(r, { at: 123, by: 'lei', amount: 0, from: null, to: null, count: 2 });

// --- data locale
assert.equal(L.ymdLocal(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
assert.equal(L.ymdLocal(new Date(2026, 11, 31, 0, 1)), '2026-12-31');

// --- albero dei dati e flusso eventi
let t = {};
t = L.applyEvent(t, '/', { people: { u1: { name: 'A' } }, open: { e1: { amount: 100 } } }, false);
assert.deepEqual(t, { people: { u1: { name: 'A' } }, open: { e1: { amount: 100 } } });
t = L.applyEvent(t, '/open/e2', { amount: 200, extra: null }, false); // i null non si conservano
assert.deepEqual(t.open.e2, { amount: 200 });
t = L.applyEvent(t, '/', { 'open/e1': null, 'settlements/s1': { amount: 5, from: null, items: { e1: { amount: 100 } } } }, true); // scrittura su più percorsi
assert.equal(t.open.e1, undefined);
assert.deepEqual(t.settlements.s1, { amount: 5, items: { e1: { amount: 100 } } });
t = L.applyEvent(t, '/open/e2', null, false); // cancellato l'ultimo: il ramo vuoto sparisce
assert.equal('open' in t, false);
t = L.applyEvent(t, '/', null, false);
assert.deepEqual(t, {}); // il database vuoto è un oggetto vuoto
t = L.applyEvent(t, '/settlements/s9/items/e1', { amount: 1 }, false);
assert.deepEqual(t, { settlements: { s9: { items: { e1: { amount: 1 } } } } });
t = L.applyEvent({}, '/nope/deep/path', null, false);
assert.deepEqual(t, {}); // cancellare ciò che non c'è non crea rami

// --- database e inviti
assert.equal(L.normalizeDbUrl('https://conti-123-default-rtdb.europe-west1.firebasedatabase.app/'), 'https://conti-123-default-rtdb.europe-west1.firebasedatabase.app');
assert.equal(L.normalizeDbUrl(' https://conti-123-default-rtdb.firebaseio.com/foo '), 'https://conti-123-default-rtdb.firebaseio.com');
assert.equal(L.normalizeDbUrl('http://127.0.0.1:9000'), 'http://127.0.0.1:9000');
for (const bad of ['', 'conti', 'https://example.com', 'https://evil.com/x.firebaseio.com', 'https://firebaseio.com.evil.com', 'http://conti.firebaseio.com', 'javascript:alert(1)']) {
  assert.equal(L.normalizeDbUrl(bad), null, bad);
}
const cfg = { db: 'https://conti-123-default-rtdb.firebaseio.com', house: 'abcdefghij0123456789abcd' };
const link = L.buildInvite('https://didi722.github.io/conti/#vecchio', cfg);
assert.equal(link, 'https://didi722.github.io/conti/#db=https%3A%2F%2Fconti-123-default-rtdb.firebaseio.com&h=abcdefghij0123456789abcd');
assert.deepEqual(L.parseInvite(link), cfg);
assert.deepEqual(L.parseInvite(link.split('#')[1]), cfg); // anche solo la parte dopo #
assert.equal(L.parseInvite('https://x.it/#db=https%3A%2F%2Fevil.com&h=abcdefghij0123456789abcd'), null);
assert.equal(L.parseInvite('https://x.it/#db=https%3A%2F%2Fa.firebaseio.com&h=corta'), null);
assert.equal(L.parseInvite(''), null);

// --- identificativi
const rand = (a) => require('node:crypto').getRandomValues(a);
const ids = new Set(Array.from({ length: 500 }, () => L.newId(24, rand)));
assert.equal(ids.size, 500);
for (const id of ids) assert.match(id, /^[a-z0-9]{24}$/);
assert.equal(L.newId(4, rand).length, 4);

// stessa chiave per le stesse spese in qualunque ordine, diversa se cambiano
assert.equal(L.settlementKey(['e1', 'e2', 'e3']), L.settlementKey(['e3', 'e1', 'e2']));
assert.notEqual(L.settlementKey(['e1', 'e2']), L.settlementKey(['e1', 'e3']));
assert.notEqual(L.settlementKey(['e1']), L.settlementKey(['e1', 'e2']));
assert.match(L.settlementKey(['e1']), /^s[a-z0-9]+$/);

console.log('logic.test.js: tutto ok');
