'use strict';
const fs = require('fs'), assert = require('assert');
const { createLedger } = require('./server/payment-ledger.js');
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('PASS', name); };

ok('first credit succeeds', () => {
  const l = createLedger();
  assert.strictEqual(l.credit({circleId:'c1',round:1,uid:'a',amount:5,paymentId:'p1',txid:'t1'}).credited, true);
});
ok('retry same payment/txid cannot credit same round twice', () => {
  const l = createLedger();
  l.credit({circleId:'c1',round:1,uid:'a',amount:5,paymentId:'p1',txid:'t1'});
  const r = l.credit({circleId:'c1',round:1,uid:'a',amount:5,paymentId:'p1',txid:'t1'});
  assert.strictEqual(r.credited, false); assert.strictEqual(r.duplicate, true);
  assert.strictEqual(l.receiptsFor('c1',1).length, 1);
});
ok('same member next round can credit', () => {
  const l = createLedger();
  l.credit({circleId:'c1',round:1,uid:'a',amount:5,paymentId:'p1',txid:'t1'});
  assert.strictEqual(l.credit({circleId:'c1',round:2,uid:'a',amount:5,paymentId:'p2',txid:'t2'}).credited, true);
});
ok('reconcile unpaid round: collected < expected, unpaid named', () => {
  const l = createLedger();
  l.credit({circleId:'c1',round:1,uid:'a',amount:5,paymentId:'p1',txid:'t1'});
  const r = l.reconcile('c1',1,[{uid:'a',username:'Ani'},{uid:'b',username:'Budi'}],5);
  assert.strictEqual(r.expected,10); assert.strictEqual(r.collected,5);
  assert.deepStrictEqual(r.unpaid,['Budi']);
});
const app = fs.readFileSync('app.js','utf8'), html = fs.readFileSync('index.html','utf8');
ok('production sandbox=false', () => { assert(/SANDBOX = false/.test(html)); assert(/__piSandbox = false/.test(app)); });
ok('next due date UI', () => assert(/Your next due date/.test(html) && /next contribution is due/.test(app)));
ok('receipt reconciliation UI', () => assert(/Payment record/.test(html) && /payment ID \/ transaction ID/.test(app)));
ok('unpaid + dispute + no guaranteed payout', () => {
  assert(/does not guarantee a payout/.test(app));
  assert(/only the amount actually collected/.test(app));
  assert(/To dispute a record/.test(app));
  assert(!/guaranteed payout(?!.*does not)/i.test(html.replace(/does not guarantee a payout/g,'')));
});
ok('history stores paid/unpaid/receipts', () => {
  assert(/unpaidMembers:/.test(app) && /paidMembers:/.test(app) && /closed-with-unpaid-members/.test(app));
});
console.log(`\n${n} feedback checks, 0 failed.`);
