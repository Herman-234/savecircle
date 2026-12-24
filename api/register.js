/**
 * POST /api/register { uid, username, accessToken }
 * Verifies the Pioneer identity against Pi Platform API GET /v2/me
 * (Authorization: Bearer <accessToken>) and confirms the uid matches.
 * Stateless by design: the verified uid is shown on the testnet page for the
 * Pioneer to screenshot back to the organizer, who feeds it to /api/a2u.
 * No secrets needed here.
 */
module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const { uid, username, accessToken } = req.body || {};
  if (!uid || !accessToken) return res.status(400).json({ error: 'uid and accessToken required' });
  try {
    const r = await fetch('https://api.minepi.com/v2/me', {
      headers: { Authorization: 'Bearer ' + accessToken },
    });
    if (!r.ok) return res.status(401).json({ error: 'Pi identity check failed (' + r.status + ')' });
    const me = await r.json();
    if (String(me.uid) !== String(uid)) return res.status(401).json({ error: 'uid mismatch' });
    return res.status(200).json({ registered: true, uid: me.uid, username: me.username || username || null });
  } catch (e) {
    return res.status(502).json({ error: 'Pi API unreachable: ' + e.message });
  }
};
