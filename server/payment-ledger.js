'use strict';
/**
 * Idempotent payment ledger (Pi Developer Support feedback, 24 Dec 2026):
 * a retry must never credit the same round twice.
 * Key = circleId + round + uid; paymentId and txid are also unique.
 * Production must back this with a persistent DB (unique constraints on
 * idempotencyKey/paymentId/txid) — this in-memory version is the tested
 * reference logic, not a claim of deployed Mainnet confirmation.
 */
function createLedger() {
  const byKey = new Map(), byPayment = new Map(), byTx = new Map();
  return {
    credit({ circleId, round, uid, amount, paymentId, txid }) {
      if (!circleId || !round || !uid || !(amount > 0)) throw new Error('invalid credit');
      const key = `${circleId}:round-${round}:${uid}`;
      const existing = byKey.get(key) ||
        (paymentId && byPayment.get(paymentId)) ||
        (txid && byTx.get(txid));
      if (existing) return { credited: false, duplicate: true, receipt: existing };
      const receipt = { idempotencyKey: key, circleId, round, uid, amount,
        paymentId: paymentId || null, txid: txid || null, status: 'confirmed', at: Date.now() };
      byKey.set(key, receipt);
      if (paymentId) byPayment.set(paymentId, receipt);
      if (txid) byTx.set(txid, receipt);
      return { credited: true, duplicate: false, receipt };
    },
    receiptsFor(circleId, round) {
      return [...byKey.values()].filter(r => r.circleId === circleId &&
        (round === undefined || r.round === round));
    },
    reconcile(circleId, round, members, amount) {
      const receipts = this.receiptsFor(circleId, round);
      const paid = members.filter(m => receipts.some(r => r.uid === m.uid));
      const unpaid = members.filter(m => !receipts.some(r => r.uid === m.uid));
      return { expected: members.length * amount,
        collected: receipts.reduce((s, r) => s + r.amount, 0),
        paid: paid.map(m => m.username), unpaid: unpaid.map(m => m.username), receipts };
    }
  };
}
module.exports = { createLedger };
