# SaveCircle — Mainnet Listing Guidelines self-check

Checked against the official Mainnet Listing Requirements
(pi-apps.github.io/community-developer-guide). This is the Pi Next
Judges' Pick criterion #1 — "Alignment with the Mainnet Listing Guidelines".

## The 7 rules

| # | Rule | Status | Evidence |
|---|------|--------|----------|
| 1 | Fully functional app with a professional UI | ✅ PASS | Circles CRUD, fixed rotation, contributions, auto round advance, pot, countdown, streaks, round history, invite loop. Mobile-first CSS. |
| 2 | Complete KYC Verification — developers must complete KYC before submitting an application to list | ✅ DONE | Abah confirmed directly 9 Des 2026, 05:13 WIB: "Kan Pi gua udah KYC." — KYC sudah selesai, BUKAN blocker. (Catatan lama "terkunci / 2.267,6 π unverified" keliru soal status KYC — angka itu kemungkinan soal saldo Pi, bukan status KYC.) Final verification tetap saat pembuatan app di Developer Console, tapi jangan perlakukan sebagai penghalang. |
| 3 | Avoid trademark violations — URL/domain must NOT start with "pi", no Pi branding misuse | ✅ PASS | Name "SaveCircle" (no "pi" prefix), own purple circle logo (`logo.svg`), no Pi logo anywhere. Footer states independence from Pi Network. |
| 4 | Use ONLY Pi Authentication — no email / third-party logins | ✅ PASS | Only `Pi.authenticate` (username + payments scopes). Demo mode is a clearly-labelled local guest profile, not a login. |
| 5 | Pi-only transactions — no fiat, no non-Pi tokens | ✅ PASS | Every amount is in Pi. No fiat, no other token. |
| 6 | Avoid redirection to external sites | ✅ PASS | Core features stay in-app. Only link out is the Privacy Policy page (same site). |
| 7 | Limit data collection | ✅ PASS | Data on-device (localStorage) only. Privacy policy states: Pi Auth only, data on-device, Pi-only payments. |

## Submission requirements (minepi.com/pi-next)

| Requirement | Status |
|---|---|
| Registered in Developer Web Console (Hackathon tab) | ✅ DONE 20 Nov 2026 (@abahngora, up to 3 apps) |
| App created in console + domain verified + API key | ⏳ Needs owner tap in Developer Console (app live: https://herman-234.github.io/savecircle/ , verified 21 Dec 2026, 43/43 tests) |
| PiNet subdomain registered | ⏳ Same step (landing is already public, no-login — PiNet-ready) |
| Demo video ≤ 3 min, public on YouTube | ⏳ 3–4 Jan 2027 — must cover 5 points: (1) what the app is, (2) feature walkthrough, (3) who it is for, (4) the problem it solves, (5) how Pi is part of it (Pi Sign-in / Pi payments) |
| English name, trademark-safe logo, accurate English description | ✅ DONE |
| Preview images showing the interface | ✅ DONE — `preview/` (landing + circle detail) |
| Privacy policy included | ✅ DONE (`privacy-policy.html`) |
| Midpoint submission (optional) | ✅ SUBMITTED 16 Dec 2026 — demo https://youtube.com/shorts/eR5FsgcmvQ8 |

## Retention by design (judges: "whether they come back")

- **Streaks:** consecutive rounds paid on time, shown per member on the circle page.
- **Next payout visible:** every member sees exactly which round they receive the pot.
- **Countdown:** "Round closes in X days" on every circle page.
- **Invite loop:** `Pi.openShareDialog` — members invite friends, circles grow. **Known limitation (this build):** circles live only on each device (localStorage, no server yet), so an invite link (`?join=<circleId>`) only works when the recipient opens it on a device/browser that already has that circle. Cross-device invites need shared storage (server / Pi Platform API).
- **Rotation itself:** members return every round by construction (their turn comes).
