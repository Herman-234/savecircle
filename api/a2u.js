/**
 * POST /api/a2u  (header x-admin-token: <ADMIN_TOKEN>)
 * Body: { uid, amount? }  amount defaults to 0.1 Test-Pi.
 *
 * App-to-User payment on Pi TESTNET, one at a time:
 *   0. Clean up incomplete server payments (complete if txid known,
 *      otherwise cancel) — Pi allows a single in-flight A2U per app.
 *   1. POST https://api.minepi.com/v2/payments  (Authorization: Key PI_API_KEY)
 *   2. Build + sign a Stellar tx from the testnet app wallet
 *      (PI_WALLET_SEED) to payment.to_address, memo text = payment
 *      identifier, submit to https://api.testnet.minepi.com,
 *      passphrase 'Pi Testnet'. If the destination account does not
 *      exist on testnet yet, use createAccount with the same amount.
 *   3. POST /v2/payments/:id/complete { txid }
 * Returns { paymentId, txid, to, amount, status, cleaned } for the ledger.
 * Errors include Pi Platform API body and Horizon result_codes detail.
 *
 * Env (Vercel Project Settings > Environment Variables, Production):
 *   PI_API_KEY      Server API Key of the TESTNET app (Developer Portal)
 *   PI_WALLET_SEED  Secret seed of the TESTNET app wallet (never Mainnet seed)
 *   ADMIN_TOKEN     shared secret protecting this endpoint
 */
const StellarSdk = require('@stellar/stellar-sdk');

const PI_API = 'https://api.minepi.com';
const HORIZON = 'https://api.testnet.minepi.com';
const NETWORK_PASSPHRASE = 'Pi Testnet';
// Public address of the testnet app wallet (seed held by owner on paper).
const EXPECTED_WALLET = 'GBQH2LYBCD3FL3SMDVYFUOKPKBHZOWSLP2RDMXTIRBZXCI7JRWEZ7WSW';

async function piApi(method, path, body) {
  const r = await fetch(PI_API + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Key ' + process.env.PI_API_KEY,
    },
    body: method === 'GET' ? undefined : JSON.stringify(body || {}),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('Pi Platform API ' + r.status + ' on ' + path + ': ' + JSON.stringify(data).slice(0, 500));
  return data;
}

// Stellar SDK wraps Horizon errors in axios errors; e.message alone is
// just "Request failed with status code 400". Extract the real detail.
function horizonDetail(e) {
  const d = e && e.response && e.response.data;
  if (!d) return e.message;
  const parts = ['Horizon ' + (e.response.status || '') + ' ' + (d.title || '')];
  if (d.detail) parts.push(d.detail);
  const codes = d.extras && d.extras.result_codes;
  if (codes) parts.push('result_codes=' + JSON.stringify(codes));
  return parts.join(' | ').slice(0, 600);
}

async function cleanupIncomplete() {
  const cleaned = [];
  const data = await piApi('GET', '/v2/payments/incomplete_server_payments');
  const list = data.incomplete_server_payments || [];
  for (const p of list) {
    const txid = p.transaction && p.transaction.txid;
    try {
      if (txid) {
        await piApi('POST', '/v2/payments/' + p.identifier + '/complete', { txid });
        cleaned.push({ paymentId: p.identifier, action: 'completed', txid });
      } else {
        await piApi('POST', '/v2/payments/' + p.identifier + '/cancel', {});
        cleaned.push({ paymentId: p.identifier, action: 'cancelled' });
      }
    } catch (e) {
      cleaned.push({ paymentId: p.identifier, action: 'cleanup_failed', error: e.message.slice(0, 300) });
    }
  }
  return cleaned;
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (!process.env.ADMIN_TOKEN || req.headers['x-admin-token'] !== process.env.ADMIN_TOKEN) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  if (!process.env.PI_API_KEY || !process.env.PI_WALLET_SEED) {
    return res.status(500).json({ error: 'PI_API_KEY / PI_WALLET_SEED env not set' });
  }
  const { uid, amount } = req.body || {};
  if (!uid) return res.status(400).json({ error: 'uid required' });
  const amt = Number(amount || 0.1);
  if (!(amt > 0) || amt > 5) return res.status(400).json({ error: 'amount must be 0 < amount <= 5' });

  let stage = 'seed_check';
  try {
    // Seed must belong to the funded testnet app wallet, not mainnet/other.
    let keypair;
    try {
      keypair = StellarSdk.Keypair.fromSecret(process.env.PI_WALLET_SEED.trim());
    } catch (e) {
      throw new Error('PI_WALLET_SEED is not a valid Stellar secret seed');
    }
    if (keypair.publicKey() !== EXPECTED_WALLET) {
      throw new Error('PI_WALLET_SEED mismatch: seed public key ' + keypair.publicKey() +
        ' != expected testnet app wallet ' + EXPECTED_WALLET);
    }

    stage = 'cleanup_incomplete';
    const cleaned = await cleanupIncomplete();

    // 1) Create the A2U payment; Pi resolves the recipient address from uid.
    stage = 'create_payment';
    const payment = await piApi('POST', '/v2/payments', {
      payment: {
        amount: amt,
        memo: 'SaveCircle testnet A2U verification',
        metadata: { purpose: 'mainnet-wallet-eligibility', app: 'SaveCircle' },
        uid: String(uid),
      },
    });
    const paymentId = payment.identifier;
    const toAddress = payment.to_address;
    if (!paymentId || !toAddress) throw new Error('payment created without identifier/to_address: ' + JSON.stringify(payment).slice(0, 300));

    // 2) Sign + submit the blockchain transaction.
    stage = 'load_source_account';
    const server = new StellarSdk.Horizon.Server(HORIZON);
    let account;
    try {
      account = await server.loadAccount(keypair.publicKey());
    } catch (e) {
      throw new Error('source account load failed: ' + horizonDetail(e));
    }
    const native = (account.balances || []).find((b) => b.asset_type === 'native');
    const balance = native ? Number(native.balance) : 0;
    if (balance < amt) throw new Error('testnet app wallet balance ' + balance + ' < amount ' + amt);

    stage = 'check_destination';
    let destExists = true;
    try {
      await server.loadAccount(toAddress);
    } catch (e) {
      if (e.response && e.response.status === 404) destExists = false;
      else throw new Error('destination check failed: ' + horizonDetail(e));
    }

    stage = 'submit_tx';
    // Pi Testnet base fee is 100000 stroops (0.01 Pi), not Stellar's 100.
    // BASE_FEE caused tx_insufficient_fee. Read live fee stats, floor 100000.
    let fee = 200000;
    try {
      const stats = await server.feeStats();
      const p90 = Number(stats.fee_charged && stats.fee_charged.p90);
      if (p90 > 0) fee = Math.max(200000, p90);
    } catch (e) { /* keep floor */ }
    const builder = new StellarSdk.TransactionBuilder(account, {
      fee: String(fee),
      networkPassphrase: NETWORK_PASSPHRASE,
    });
    if (destExists) {
      builder.addOperation(StellarSdk.Operation.payment({
        destination: toAddress,
        asset: StellarSdk.Asset.native(),
        amount: amt.toFixed(7),
      }));
    } else {
      builder.addOperation(StellarSdk.Operation.createAccount({
        destination: toAddress,
        startingBalance: amt.toFixed(7),
      }));
    }
    const tx = builder.addMemo(StellarSdk.Memo.text(paymentId)).setTimeout(180).build();
    tx.sign(keypair);
    let submitted;
    try {
      submitted = await server.submitTransaction(tx);
    } catch (e) {
      throw new Error('tx submit failed (destExists=' + destExists + ', balance=' + balance + '): ' + horizonDetail(e));
    }
    const txid = submitted.hash;

    // 3) Complete the payment on the Platform API.
    stage = 'complete_payment';
    const completed = await piApi('POST', '/v2/payments/' + paymentId + '/complete', { txid });

    return res.status(200).json({
      ok: true,
      paymentId,
      txid,
      to: toAddress,
      amount: amt,
      destExists,
      cleaned,
      status: completed.status || null,
    });
  } catch (e) {
    return res.status(502).json({ error: '[' + stage + '] ' + e.message });
  }
};
