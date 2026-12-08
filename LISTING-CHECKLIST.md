# SaveCircle — Mainnet Listing Guidelines self-check

Checked against the official Mainnet Listing Requirements
(pi-apps.github.io/community-developer-guide). This is the Pi Next
Judges' Pick criterion #1 — "Alignment with the Mainnet Listing Guidelines".

## The 7 rules

| # | Rule | Status | Evidence |
|---|------|--------|----------|
| 1 | Fully functional app with a professional UI | ✅ PASS | Circles CRUD, fixed rotation, contributions, auto round advance, pot, countdown, streaks, round history, invite loop. Mobile-first CSS. |
| 2 | Complete KYC Verification — developers must complete KYC before submitting an application to list | ⚠️ PARENT STEP | Abah's Pi KYC is locked (2,267.6 π unverified). Console REGISTRATION (20 Nov 2026) had NO KYC gate. Whether listing submission requires completed KYC is UNVERIFIED — check at app creation. If blocked, this is the kill-switch for submission under his account. |
| 3 | Avoid trademark violations — URL/domain must NOT start with "pi", no Pi branding misuse | ✅ PASS | Name "SaveCircle" (no "pi" prefix), own purple circle logo (`logo.svg`), no Pi logo anywhere. Footer states independence from Pi Network. |
| 4 | Use ONLY Pi Authentication — no email / third-party logins | ✅ PASS | Only `Pi.authenticate` (username + payments scopes). Demo mode is a clearly-labelled local guest profile, not a login. |
| 5 | Pi-only transactions — no fiat, no non-Pi tokens | ✅ PASS | Every amount is in Pi. No fiat, no other token. |
| 6 | Avoid redirection to external sites | ✅ PASS | Core features stay in-app. Only link out is the Privacy Policy page (same site). |
| 7 | Limit data collection | ✅ PASS | Data on-device (localStorage) only. Privacy policy states: Pi Auth only, data on-device, Pi-only payments. |

## Submission requirements (minepi.com/pi-next)

| Requirement | Status |
|---|---|
| Registered in Developer Web Console (Hackathon tab) | ✅ DONE 20 Nov 2026 (@abahngora, up to 3 apps) |
| App created in console + domain verified + API key | ⏳ Day 1 of main build (needs deployed URL) |
| PiNet subdomain registered | ⏳ Same step (landing is already public, no-login — PiNet-ready) |
| Demo video ≤ 3 min, public on YouTube | ⏳ 3–4 Jan 2027 — must cover 5 points: (1) what the app is, (2) feature walkthrough, (3) who it is for, (4) the problem it solves, (5) how Pi is part of it (Pi Sign-in / Pi payments) |
| English name, trademark-safe logo, accurate English description | ✅ DONE |
| Preview images showing the interface | ⏳ Polish phase (28–30 Dec) — screenshots from the live app |
| Privacy policy included | ✅ DONE (`privacy-policy.html`) |
| Midpoint submission (optional) | ⏳ Details arrive by email after registration — parent monitors reyrehan313@gmail.com. Join it: free visibility + feedback before the final deadline. |

## Retention by design (judges: "whether they come back")

- **Streaks:** consecutive rounds paid on time, shown per member on the circle page.
- **Next payout visible:** every member sees exactly which round they receive the pot.
- **Countdown:** "Round closes in X days" on every circle page.
- **Invite loop:** `Pi.openShareDialog` — members invite friends, circles grow.
- **Rotation itself:** members return every round by construction (their turn comes).
