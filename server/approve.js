/**
 * SaveCircle — Pi Payments server stub (NOT deployed, NOT wired to the app yet).
 *
 * WHY THIS FILE EXISTS:
 * Real Pi payments need a server. The browser SDK only STARTS a payment;
 * your server must APPROVE it (before the user signs) and COMPLETE it
 * (after the blockchain transaction), using the Pi Platform API with your
 * secret API key. The API key must NEVER live in frontend code.
 * Source: Pi SDK reference (payments.md) + Pi Platform API docs.
 *
 * DEPLOY TARGET (main build): one serverless function each (Vercel / Cloudflare
 * Workers / any Node host). Set env var PI_API_KEY from the Developer Portal
 * (App Wallet / API Key tab — created in Pi Browser at develop.pinet.com).
 *
 * ENDPOINTS (Pi Platform API v2, base https://api.minepi.com):
 *   POST /v2/payments/:paymentId/approve   { }            -> 200 on success
 *   POST /v2/payments/:paymentId/complete  { txid }       -> 200 on success
 *   GET  /v2/me  (Authorization: Bearer <user accessToken>) -> verify identity
 *   GET  /v2/payments/:paymentId          -> fetch payment status
 *
 * CLIENT WIRING (see app.js PiPay.contribute):
 *   onReadyForServerApproval   -> POST /api/approve   { paymentId }
 *   onReadyForServerCompletion -> POST /api/complete  { paymentId, txid }
 * Mark the round "paid" ONLY after /complete returns 200.
 * Idempotency: credit through server/payment-ledger.js (unique
 * circle+round+uid, paymentId, txid) backed by a persistent DB in
 * production, so a retried /complete cannot credit the same round twice.
 * A confirmed Mainnet transfer still requires owner Developer Console
 * registration, App Wallet, API key (Secure Vault) and deployed server.
 */

// Example: Node (Express-style) handler sketches. Adapt to your host.

const PI_API = 'https://api.minepi.com';
// const PI_API_KEY = process.env.PI_API_KEY; // <-- set in host env, never in repo

async function piApi(path, body) {
  // const res = await fetch(PI_API + path, {
  //   method: 'POST',
  //   headers: {
  //     'Content-Type': 'application/json',
  //     'Authorization': 'Key ' + process.env.PI_API_KEY,
  //   },
  //   body: JSON.stringify(body || {}),
  // });
  // if (!res.ok) throw new Error('Pi Platform API ' + res.status + ' on ' + path);
  // return res.json();
  throw new Error('STUB — wire PI_API_KEY and uncomment to activate.');
}

// POST /api/approve { paymentId }
// 1. Fetch the payment (GET /v2/payments/:paymentId) and check:
//    - amount + memo + metadata.circleId match YOUR records (never trust the client),
//    - the payer is a member of that circle and has not paid this round yet.
// 2. If valid, approve it on Pi's side:
async function approvePayment(paymentId) {
  return piApi('/v2/payments/' + paymentId + '/approve');
}

// POST /api/complete { paymentId, txid }
// 1. Fetch the payment and verify transaction.txid matches and is verified.
// 2. Complete it on Pi's side, then mark the round paid in YOUR database.
async function completePayment(paymentId, txid) {
  return piApi('/v2/payments/' + paymentId + '/complete', { txid });
}

module.exports = { approvePayment, completePayment };
