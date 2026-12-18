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

console.log('logic.test.js: tutto ok');
