/**
 * POST /api/a2u  (header x-admin-token: <ADMIN_TOKEN>)
 * Body: { uid, amount? }  amount defaults to 0.1 Test-Pi.
 *
 * App-to-User payment on Pi TESTNET, one at a time (Pi allows a single
 * in-flight A2U payment per app):
 *   1. POST https://api.minepi.com/v2/payments  (Authorization: Key PI_API_KEY)
 *   2. Build + sign a Stellar payment tx from the testnet app wallet
 *      (PI_WALLET_SEED) to payment.to_address, memo text = payment identifier,
 *      submit to https://api.testnet.minepi.com, passphrase 'Pi Testnet'.
 *   3. POST /v2/payments/:id/complete { txid }
 * Returns { paymentId, txid, to, amount, status } for the ledger.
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

async function piApi(path, body) {
  const r = await fetch(PI_API + path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Key ' + process.env.PI_API_KEY,
    },
    body: JSON.stringify(body || {}),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('Pi Platform API ' + r.status + ' on ' + path + ': ' + JSON.stringify(data).slice(0, 300));
  return data;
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

  try {
    // 1) Create the A2U payment; Pi resolves the recipient address from uid.
    const payment = await piApi('/v2/payments', {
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
    const keypair = StellarSdk.Keypair.fromSecret(process.env.PI_WALLET_SEED.trim());
    const server = new StellarSdk.Horizon.Server(HORIZON);
    const account = await server.loadAccount(keypair.publicKey());
    const tx = new StellarSdk.TransactionBuilder(account, {
      fee: StellarSdk.BASE_FEE,
      networkPassphrase: NETWORK_PASSPHRASE,
    })
      .addOperation(StellarSdk.Operation.payment({
        destination: toAddress,
        asset: StellarSdk.Asset.native(),
        amount: amt.toFixed(7),
      }))
      .addMemo(StellarSdk.Memo.text(paymentId))
      .setTimeout(180)
      .build();
    tx.sign(keypair);
    const submitted = await server.submitTransaction(tx);
    const txid = submitted.hash;

    // 3) Complete the payment on the Platform API.
    const completed = await piApi('/v2/payments/' + paymentId + '/complete', { txid });

    return res.status(200).json({
      ok: true,
      paymentId,
      txid,
      to: toAddress,
      amount: amt,
      status: completed.status || null,
    });
  } catch (e) {
    return res.status(502).json({ error: e.message });
  }
};
