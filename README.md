# SaveCircle — Rotating Savings Circles on Pi

**Pi Next hackathon entry** — prize pool **$200,000 USDT** (Judges' Pick $50,000 + Community Engagement $150,000). Deadline **6 Jan 2027, 14:59 WIB** (5 Jan 2027 23:59 PST). Registered as @abahngora.

## What it is

Rotating savings circles (arisan) for Pioneers. A group agrees on a small amount
in Pi, everyone contributes each round, and one member takes the pot each round —
in a fixed, public order. Settled in Pi, signed in with Pi.

Rotating savings is how millions of people in Indonesia, Nigeria and the
Philippines already save together — core Pi demographics. Circles are social by
nature: members invite friends and return every round, which is exactly what the
Community Engagement award measures (engagement + retention + traction).

## How it works

1. **Create or join a circle** — pick an amount in Pi and a round length (weekly or monthly).
2. **Contribute each round** — everyone pays their share in Pi before the round closes.
3. **One member takes the pot** — the pot rotates in a fixed, public order. When
   every member has paid, the round closes automatically. SaveCircle does **not**
   guarantee a payout: if a member does not pay, the receiver gets only what was
   actually collected, and history names who was unpaid.
4. **Reconcile receipts** — every contribution records round, amount, payment ID
   and transaction ID; members see their next due date and can reconcile the
   previous round against Pi Wallet receipts. Retries are idempotent
   (`server/payment-ledger.js`): the same payment cannot credit a round twice.

## Tech

- **Static web app, no build step, no backend** — `index.html` + `app.js` + `styles.css`.
- **Pi integration:** Pi SDK (`Pi.init` v2.0, `sandbox: false` in production),
  `Pi.authenticate(['username','payments'])`, `Pi.createPayment` (server in
  `server/approve.js` for Mainnet approval/completion once the owner registers
  the app/App Wallet/API key in Developer Console and the server is deployed),
  `Pi.openShareDialog` (invite loop).
- **PiNet-ready:** the landing page works with NO login; Pi sign-in is only asked
  when joining, creating or contributing.
- **Data:** on-device (localStorage) in this build; real Pi payments need the
  server stub deployed with the secret API key (never in the browser).
- **Privacy:** see `privacy-policy.html`. Pi Auth only, data on-device, Pi-only payments.

## Run locally

```sh
python3 -m http.server 8000
# open http://localhost:8000 — demo mode (no Pi Browser needed)
```

## Deploy

Static hosting over HTTPS with a verified domain (GitHub Pages). Live demo:
https://herman-234.github.io/savecircle/

## Submission checklist (Pi Next)

- [x] Registered in Developer Web Console under Hackathon tab (all team members)
- [ ] App submitted via Developer Web Console by 6 Jan 2027 14:59 WIB (one member submits)
- [ ] Demo video ≤3 min, public on YouTube, link in form — 5 points: what it does, walkthrough, who it's for, problem, how Pi is part of it
- [ ] English name, logo per Pi trademark guidelines, accurate English description
- [ ] Preview images showing the interface
- [ ] PiNet integration (subdomain registered + no-login landing)
- [ ] Privacy policy included
- [ ] (Optional) Midpoint submission for visibility + feedback (details via email after registration)

## Retention by design (judges: "whether they come back")

- **Streaks** — consecutive rounds paid on time, shown per member.
- **Next payout visible** — every member sees exactly which round they receive the pot.
- **Countdown** — "Round closes in X days" on every circle page.
- **Invite loop** — `Pi.openShareDialog` grows circles.
  - **Known limitation (this build):** circles live only on each device
    (localStorage, no server yet), so an invite link (`?join=<circleId>`)
    only works when the recipient opens it on a device/browser that
    already has that circle. Cross-device invites need shared storage
    (server / Pi Platform API) — the server stub in `server/approve.js`
    is the starting point, and the API key decision is the parent's.
- **Rotation itself** — members return every round by construction.

Full judge-criteria mapping: see `LISTING-CHECKLIST.md`.

## License

MIT — see `LICENSE`.
