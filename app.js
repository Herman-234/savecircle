/* SaveCircle — foundation app logic (vanilla JS, no build step, no backend).
 *
 * DATA MODEL (localStorage key "savecircle.v1"):
 *   { me: {uid, username} | null,
 *     circles: [{ id, name, amount, cycleDays, members: [{uid, username}],
 *                  rotation: [uid...], currentCycle: 1,
 *                  contributions: { "1": { uid: true } }, createdAt }] }
 *
 * PI-INTEGRATION points (search for "TODO-PI"):
 *   (1) index.html — Pi SDK script tag.
 *   (2) index.html — Pi.init({ version: "2.0", sandbox }).
 *   (3) PiAuth.signIn() below — Pi.authenticate(['username','payments'], ...).
 *   (4) PiPay.contribute() below — Pi.createPayment(...) + server stub in server/approve.js.
 *   (5) PiShare.invite() below — Pi.openShareDialog(...).
 *   (6) PiNet: landing view requires NO auth (see index.html comment).
 *
 * DEMO MODE: when window.Pi is absent (ordinary browser / PiNet visitor),
 * the app runs fully on local data with a clearly-labelled demo profile.
 * Real Pi calls only happen inside Pi Browser after sign-in.
 */
(function () {
  'use strict';

  var STORE_KEY = 'savecircle.v1';
  var DEMO_KEY = 'savecircle.demo-me'; // demo identity lives ONLY in sessionStorage
  var PI_AVAILABLE = function () { return typeof window.Pi !== 'undefined'; };

  // Set when load() had to recover from a corrupted store (P1-7).
  var storeRecovered = false;
  // True only when the backup write actually succeeded (P1-7 / m6).
  var backupSaved = false;

  // Shape check (m6): a store that parses as JSON but has the wrong shape
  // (a string, a number, an array, a circle without members) is just as
  // unusable as a corrupt one — and must be backed up, not crashed on.
  function isValidState(s) {
    if (!s || typeof s !== 'object' || Array.isArray(s)) return false;
    if (!Array.isArray(s.circles)) return false;
    for (var i = 0; i < s.circles.length; i++) {
      var c = s.circles[i];
      if (!c || typeof c !== 'object' || !Array.isArray(c.members)) return false;
    }
    return true;
  }

  /* ---------- storage ---------- */
  function load() {
    var raw = null;
    try {
      raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (!isValidState(parsed)) throw new Error('invalid store shape');
        return migrate(parsed);
      }
    } catch (e) {
      // Corrupted store: back the raw bytes up INSTEAD of silently
      // destroying them, then reseed. The user is told via #store-warning.
      // The backup is versioned by timestamp so an older backup is never
      // overwritten by a newer corruption (m6); '.bak' keeps pointing at
      // the latest one for convenience.
      try {
        var bakKey = STORE_KEY + '.bak.' + Date.now();
        localStorage.setItem(bakKey, raw || '');
        localStorage.setItem(STORE_KEY + '.bak', raw || '');
        backupSaved = true;
      } catch (e2) { backupSaved = false; /* storage unavailable */ }
      storeRecovered = true;
    }
    return seed();
  }
  function save(state) {
    // Demo identity must NOT persist beyond the session: strip it from what
    // goes into localStorage (it lives in sessionStorage instead, see below).
    var copy = {};
    for (var k in state) copy[k] = state[k];
    if (state.demoMode) { copy.me = null; copy.demoMode = false; }
    localStorage.setItem(STORE_KEY, JSON.stringify(copy));
  }

  // Migration for stores written before the ghost fix (P0-2) and the
  // roundStartedAt fix (P1-4): drop placeholder members (uid 'invite-N')
  // — they could never pay — and keep their count as the target size.
  // Also cleans ghost keys out of contributions/streaks/paidOnTime (m5),
  // backfills paidOnTime from old recorded payments (assumed on-time: the
  // old code counted every recorded payment, so a backfill preserves old
  // streaks instead of resetting them), and records the creator (M1).
  function migrate(s) {
    var changed = false;
    (s.circles || []).forEach(function (c) {
      if (!c || typeof c !== 'object') return;
      c.members = (c.members || []).filter(function (m) { return m && m.uid; });
      var real = c.members.filter(function (m) { return m.uid.indexOf('invite-') !== 0; });
      if (real.length !== c.members.length) {
        c.targetMembers = c.targetMembers || c.members.length;
        c.members = real;
        c.rotation = (c.rotation || []).filter(function (uid) {
          return real.some(function (m) { return m.uid === uid; });
        });
        changed = true;
      }
      if (!c.sample && !c.targetMembers) { c.targetMembers = c.members.length || 2; changed = true; }
      if (!c.creatorUid && c.members.length) { c.creatorUid = c.members[0].uid; changed = true; }
      if (!c.roundStartedAt) {
        c.roundStartedAt = c.createdAt + (c.currentCycle - 1) * c.cycleDays * 86400000;
        changed = true;
      }
      // Ghost keys in per-round maps (m5): a ghost's "payment" must not
      // inflate the "X of N contributions" count or a streak.
      ['contributions', 'streaks'].forEach(function (field) {
        var obj = c[field];
        if (!obj || typeof obj !== 'object') return;
        Object.keys(obj).forEach(function (key) {
          var val = obj[key];
          if (key.indexOf('invite-') === 0) { delete obj[key]; changed = true; return; }
          if (field === 'contributions' && val && typeof val === 'object') {
            Object.keys(val).forEach(function (uid) {
              if (uid.indexOf('invite-') === 0) { delete val[uid]; changed = true; }
            });
          }
        });
      });
      c.receipts = Array.isArray(c.receipts) ? c.receipts : [];
      c.history = Array.isArray(c.history) ? c.history : [];
      c.paidOnTime = c.paidOnTime || {};
      Object.keys(c.paidOnTime).forEach(function (key) {
        var val = c.paidOnTime[key];
        if (key.indexOf('invite-') === 0) { delete c.paidOnTime[key]; changed = true; return; }
        if (val && typeof val === 'object') {
          Object.keys(val).forEach(function (uid) {
            if (uid.indexOf('invite-') === 0) { delete val[uid]; changed = true; }
          });
        }
      });
      // Backfill: every payment recorded before paidOnTime existed counts
      // as on-time (the old code had no time check at all), so old streaks
      // continue instead of restarting at 1.
      Object.keys(c.contributions || {}).forEach(function (roundKey) {
        var round = c.contributions[roundKey] || {};
        c.paidOnTime[roundKey] = c.paidOnTime[roundKey] || {};
        Object.keys(round).forEach(function (uid) {
          if (!(uid in c.paidOnTime[roundKey])) {
            c.paidOnTime[roundKey][uid] = true;
            changed = true;
          }
        });
      });
    });
    if (changed) save(s);
    return s;
  }

  // Demo identity: sessionStorage survives a reload in the same tab (so the
  // test flow and normal use keep working) but dies with the tab — it is
  // never written to localStorage, so it cannot leak into a later session.
  function restoreDemoMe() {
    if (state.me) return;
    try {
      var raw = sessionStorage.getItem(DEMO_KEY);
      if (raw) {
        state.me = JSON.parse(raw);
        state.demoMode = true;
      }
    } catch (e) { /* no demo identity in this session */ }
  }
  function persistDemoMe() {
    try { sessionStorage.setItem(DEMO_KEY, JSON.stringify(state.me)); } catch (e) {}
  }
  function clearDemoMe() {
    try { sessionStorage.removeItem(DEMO_KEY); } catch (e) {}
  }

  // Stable demo UID per tab session (m7): signing out and back in reuses
  // the same demo profile, so the user's own circles are not orphaned.
  // A new tab / device gets a new UID (a genuinely different profile).
  // The UID itself dies with the tab — it never reaches localStorage.
  var DEMO_UID_KEY = 'savecircle.demo-uid';
  function getOrCreateDemoUid() {
    try {
      var uid = sessionStorage.getItem(DEMO_UID_KEY);
      if (uid) return uid;
      uid = 'demo-' + Date.now();
      sessionStorage.setItem(DEMO_UID_KEY, uid);
      return uid;
    } catch (e) { return 'demo-' + Date.now(); }
  }

  function seed() {
    // Public sample circles: visible WITHOUT sign-in (PiNet rule).
    // Clearly labelled as samples; real user circles are created after sign-in.
    var state = {
      me: null,
      circles: [
        {
          id: 'sample-weekly', name: 'Weekend Savers (sample)', amount: 5,
          cycleDays: 7, members: [], rotation: [], currentCycle: 3,
          contributions: { '3': {} }, createdAt: Date.now(),
          roundStartedAt: Date.now(), sample: true
        },
        {
          id: 'sample-monthly', name: 'Monthly Builders (sample)', amount: 10,
          cycleDays: 30, members: [], rotation: [], currentCycle: 2,
          contributions: { '2': {} }, createdAt: Date.now(),
          roundStartedAt: Date.now(), sample: true
        }
      ]
    };
    save(state);
    return state;
  }

  var state = load();
  restoreDemoMe();

  /* ---------- Pi Auth ---------- */
  var PiAuth = {
    // TODO-PI (3): real Pi sign-in. Scopes: 'username' shows the Pioneer name;
    // 'payments' is required before any Pi.createPayment call.
    // onIncompletePaymentFound MUST resolve unfinished payments before a new
    // payment can start — see SDK reference, "onIncompletePaymentFound".
    signIn: function () {
      if (!PI_AVAILABLE()) {
        // Demo mode: local guest profile, clearly labelled in the UI.
        // Stored in sessionStorage only — it dies with the tab (P1-1).
        // The UID is stable per tab session (m7), so re-signing in after
        // a sign-out returns the same demo profile, not a stranger.
        state.me = { uid: getOrCreateDemoUid(), username: 'Demo Pioneer' };
        state.demoMode = true;
        persistDemoMe();
        save(state);
        render();
        return Promise.resolve(state.me);
      }
      return Pi.authenticate(['username', 'payments'], function (payment) {
        // TODO-PI (main build): send `payment` to the server to complete it
        // via POST /api/complete (see server/approve.js). Never start a new
        // payment while an incomplete one exists.
        console.warn('[SaveCircle] Incomplete payment found:', payment.identifier);
        alert('You have an unfinished payment. Please complete it first (see server/approve.js).');
      }).then(function (auth) {
        state.me = { uid: auth.user.uid, username: auth.user.username };
        state.demoMode = false;
        save(state);
        render();
        return state.me;
      });
    },

    // Sign out (P1-1): clears the profile — including the demo identity,
    // which must not survive the session — and returns to the landing page.
    signOut: function () {
      state.me = null;
      state.demoMode = false;
      clearDemoMe();
      save(state);
      render();
      showView('landing');
    }
  };

  /* ---------- Pi Payments ---------- */
  // Real server approval/completion: set window.SAVECIRCLE_API to the deployed
  // server base URL (see server/approve.js). When unset (demo/sandbox), the
  // flow logs the pending server step instead of failing — the app stays
  // fully usable in sandbox, and flipping to Mainnet is a one-line config.
  var API_BASE = (typeof window.SAVECIRCLE_API === 'string' ? window.SAVECIRCLE_API : '').replace(/\/$/, '');

  function serverCall(path, body) {
    if (!API_BASE) {
      console.log('[SaveCircle] Server step pending deployment (' + path + '): set window.SAVECIRCLE_API to enable real Mainnet approval/completion.');
      return Promise.resolve({ ok: false, skipped: true });
    }
    return fetch(API_BASE + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (r) { return { ok: r.ok, status: r.status }; })
      .catch(function (e) { return { ok: false, error: String(e) }; });
  }

  var PiPay = {
    // TODO-PI (4): real Pi payment flow.
    // Flow: createPayment -> onReadyForServerApproval (POST paymentId to your
    // server, which calls POST /v2/payments/:id/approve on api.minepi.com)
    // -> user signs in Pi Wallet -> onReadyForServerCompletion (POST txid to
    // your server, which calls POST /v2/payments/:id/complete).
    // The server side is REQUIRED for real Mainnet payments; a static app
    // alone cannot approve/complete (the API key must never live in the browser).
    // See server/approve.js for the minimal server stub to deploy.
    contribute: function (circle) {
      // Samples are read-only (P1-3): they can never be paid.
      if (circle.sample) return;
      var amount = circle.amount;
      var memo = 'SaveCircle contribution — ' + circle.name + ' (round ' + circle.currentCycle + ')';
      if (!PI_AVAILABLE()) {
        // Demo mode: simulate the round contribution locally, labelled as such.
        var advanced = markPaid(circle, state.me ? state.me.uid : 'demo', { status: 'demo-simulated', paymentId: 'demo-' + circle.id + '-' + circle.currentCycle + '-' + (state.me ? state.me.uid : 'demo') });
        render();
        openCircle(circle.id); // refresh the detail view (round/history/streak)
        // Note AFTER openCircle — openCircle clears #pay-note.
        document.getElementById('pay-note').textContent = advanced
          ? 'Simulated contribution (demo mode). All members paid — round closed, pot moved to the next receiver.'
          : 'Simulated contribution (demo mode — Pi Browser not detected). In Pi Browser this opens the real Pi Wallet payment flow.';
        return;
      }
      Pi.createPayment(
        { amount: amount, memo: memo, metadata: { circleId: circle.id, cycle: circle.currentCycle } },
        {
          onReadyForServerApproval: function (paymentId) {
            // Real Mainnet step: server approves via Platform API
            // POST /v2/payments/:id/approve (see server/approve.js).
            serverCall('/api/approve', { paymentId: paymentId }).then(function (res) {
              if (!res.ok && !res.skipped) {
                document.getElementById('pay-note').textContent =
                  'Server approval failed (HTTP ' + res.status + '). Payment not approved — try again.';
              }
            });
          },
          onReadyForServerCompletion: function (paymentId, txid) {
            // Real Mainnet step: server completes via Platform API
            // POST /v2/payments/:id/complete. Mark paid ONLY after the
            // server confirms completion (or when no server is configured
            // yet — sandbox/demo path).
            serverCall('/api/complete', { paymentId: paymentId, txid: txid }).then(function (res) {
              if (!res.ok && !res.skipped) {
                document.getElementById('pay-note').textContent =
                  'Server completion failed (HTTP ' + res.status + '). Payment not confirmed — try again.';
                return;
              }
              var advanced = markPaid(circle, state.me.uid, { status: res.skipped ? 'submitted-unconfirmed' : 'confirmed', paymentId: paymentId, txid: txid });
              render();
              openCircle(circle.id); // refresh the detail view (round/history/streak)
              // Note AFTER openCircle — openCircle clears #pay-note.
              document.getElementById('pay-note').textContent = advanced
                ? 'Payment submitted on-chain (tx ' + txid + '). All members paid — round closed.'
                : 'Payment submitted on-chain (tx ' + txid + ').';
            });
          },
          onCancel: function (paymentId) {
            document.getElementById('pay-note').textContent = 'Payment cancelled — no Pi moved.';
          },
          onError: function (error) {
            document.getElementById('pay-note').textContent = 'Payment error: ' + (error && error.message ? error.message : error);
          }
        }
      );
    }
  };

  /* ---------- Pi Share (invites — Community Engagement loop) ---------- */
  // Deep-link for invites (P0-3): the shared URL carries ?join=<circleId>
  // so the recipient lands on a join flow instead of a bare homepage.
  function inviteUrl(circle) {
    var base = location.href.split('#')[0].split('?')[0];
    return base + '?join=' + encodeURIComponent(circle.id);
  }

  var PiShare = {
    // TODO-PI (5): native share dialog inside Pi Browser.
    invite: function (circle) {
      // Samples are read-only (P1-3): there is nothing to invite anyone to.
      if (circle.sample) return;
      var url = inviteUrl(circle);
      var text = 'Join my SaveCircle "' + circle.name + '" — we save ' +
        circle.amount + ' Pi every ' + (circle.cycleDays === 7 ? 'week' : 'month') +
        ' and take turns receiving the pot. ' + url;
      if (PI_AVAILABLE() && Pi.openShareDialog) {
        Pi.openShareDialog('Join my SaveCircle', text);
      } else if (navigator.share) {
        navigator.share({ title: 'Join my SaveCircle', text: text, url: url }).catch(function () {});
      } else {
        prompt('Copy this invite link:', url);
      }
    }
  };

  /* ---------- circle logic (local) ---------- */
  function potSize(circle) {
    return (circle.members.length || 0) * circle.amount;
  }

  function roundDueDate(circle) {
    // Round N ends roundStartedAt + cycleDays — the clock starts when the
    // round actually opened, NOT when the circle was created (P1-4).
    // Old stores without roundStartedAt fall back to the old formula so
    // their current round keeps (approximately) its old due date.
    var start = circle.roundStartedAt ||
      (circle.createdAt + (circle.currentCycle - 1) * circle.cycleDays * 86400000);
    return new Date(start + circle.cycleDays * 86400000);
  }

  // Raw days until the due date; NEGATIVE when the round is overdue.
  function daysLeft(circle) {
    var ms = roundDueDate(circle).getTime() - Date.now();
    return Math.ceil(ms / 86400000);
  }

  // True once the circle has its intended number of real members.
  // A circle below target is "waiting for members" (P0-2).
  function isFull(circle) {
    if (circle.sample) return true;
    return circle.members.length >= (circle.targetMembers || circle.members.length);
  }

  function receiverUid(circle) {
    if (!circle.rotation.length) return null;
    return circle.rotation[(circle.currentCycle - 1) % circle.rotation.length];
  }

  function receiverName(circle) {
    var uid = receiverUid(circle);
    var m = circle.members.find(function (x) { return x.uid === uid; });
    return m ? m.username : '—';
  }

  // Next round in which `uid` receives the pot (rotation is fixed + public).
  // Retention by design (Pi Next judges: "whether they come back") — members
  // return because they can see exactly when their turn comes.
  function nextPayoutRound(circle, uid) {
    if (!circle.rotation.length) return null;
    var start = (circle.currentCycle - 1) % circle.rotation.length;
    for (var k = 0; k < circle.rotation.length; k++) {
      var idx = (start + k) % circle.rotation.length;
      if (circle.rotation[idx] === uid) return circle.currentCycle + k;
    }
    return null;
  }

  // Streak: consecutive rounds paid ON TIME by this member. Shown on the
  // circle page — a reason to come back every round (retention by design).
  // A payment only counts toward the streak when it lands before the round
  // due date (P1-5); a late payment breaks the streak (resets to 0).
  // circle.paidOnTime records, per round, whether each payment was on time,
  // so the "previous round paid on time" check is itself time-based.
  function recordStreak(circle, uid, onTime) {
    circle.streaks = circle.streaks || {};
    circle.paidOnTime = circle.paidOnTime || {};
    var key = String(circle.currentCycle);
    circle.paidOnTime[key] = circle.paidOnTime[key] || {};
    circle.paidOnTime[key][uid] = !!onTime;
    if (!onTime) { circle.streaks[uid] = 0; return; }
    var prev = circle.currentCycle - 1;
    var paidPrevOnTime = prev < 1 || !!((circle.paidOnTime[String(prev)] || {})[uid]);
    circle.streaks[uid] = paidPrevOnTime ? (circle.streaks[uid] || 0) + 1 : 1;
  }

  function allPaid(circle) {
    if (!circle.members.length) return false;
    var paid = circle.contributions[String(circle.currentCycle)] || {};
    return circle.members.every(function (m) { return !!paid[m.uid]; });
  }

  function advanceRound(circle) {
    // Samples are read-only (P1-3): their rounds must never move (m4).
    if (circle.sample) return;
    // Record the completed round, then open the next one.
    // The pot recorded is what was actually collected this round (M2):
    // the auto-advance path has everyone paid, so collected == target;
    // a manual early close may have only some members paid, and the
    // history must say so instead of recording the full pot as received.
    var paidMap = circle.contributions[String(circle.currentCycle)] || {};
    var paidMembers = circle.members.filter(function (m) { return !!paidMap[m.uid]; });
    var unpaidMembers = circle.members.filter(function (m) { return !paidMap[m.uid]; });
    var paidCount = paidMembers.length;
    circle.history = circle.history || [];
    circle.history.push({
      round: circle.currentCycle,
      receiverUid: receiverUid(circle),
      receiverName: receiverName(circle),
      pot: paidCount * circle.amount,
      potTarget: potSize(circle),
      paidMembers: paidMembers.map(function (m) { return m.username; }),
      unpaidMembers: unpaidMembers.map(function (m) { return m.username; }),
      receipts: (circle.receipts || []).filter(function (r) { return r.round === circle.currentCycle; }),
      dueDate: roundDueDate(circle).getTime(),
      closedReason: unpaidMembers.length ? 'closed-with-unpaid-members' : 'all-members-paid',
      completedAt: Date.now()
    });
    circle.currentCycle += 1;
    circle.contributions[String(circle.currentCycle)] = {};
    // The new round's clock starts NOW (P1-4).
    circle.roundStartedAt = Date.now();
    save(state);
  }

  function receiptKey(circle, uid) {
    return circle.id + ':round-' + circle.currentCycle + ':' + uid;
  }
  function markPaid(circle, uid, receiptInfo) {
    // Samples are read-only (P1-3): nothing can ever be marked paid in one.
    if (circle.sample) return false;
    var key = String(circle.currentCycle);
    circle.contributions[key] = circle.contributions[key] || {};
    circle.receipts = circle.receipts || [];
    receiptInfo = receiptInfo || {};
    // Idempotent retry (Pi feedback 24 Dec): the same member/round, paymentId
    // or txid can never credit this round twice, even if completion is retried
    // after a reload/network failure.
    var duplicate = !!circle.contributions[key][uid] || circle.receipts.some(function (r) {
      return r.idempotencyKey === receiptKey(circle, uid) ||
        (!!receiptInfo.paymentId && r.paymentId === receiptInfo.paymentId) ||
        (!!receiptInfo.txid && r.txid === receiptInfo.txid);
    });
    if (duplicate) return false;
    // On-time check BEFORE marking: the streak only counts payments made
    // before this round's due date (P1-5).
    var onTime = Date.now() <= roundDueDate(circle).getTime();
    circle.contributions[key][uid] = true;
    var payer = circle.members.find(function (m) { return m.uid === uid; });
    circle.receipts.push({
      idempotencyKey: receiptKey(circle, uid), round: circle.currentCycle,
      uid: uid, username: payer ? payer.username : uid, amount: circle.amount,
      paymentId: receiptInfo.paymentId || null, txid: receiptInfo.txid || null,
      status: receiptInfo.status || 'recorded', at: Date.now()
    });
    recordStreak(circle, uid, onTime);
    save(state);
    // Rotation rule: when every REAL member has paid, the round closes and
    // the pot moves to the next receiver in the fixed public order — but
    // only once the circle is full (P0-2). While it is still waiting for
    // members, the round stays open (the creator can close it early).
    if (allPaid(circle) && isFull(circle)) {
      advanceRound(circle);
      return true; // round advanced
    }
    return false;
  }

  function createCircle(form) {
    // Only REAL members ever enter members/rotation/pot/allPaid (P0-2).
    // The form's member count is the TARGET size: the circle stays in
    // "waiting for members" until real people join via invite (?join=).
    // Placeholder "ghost" members used to fill the slots and could never
    // pay, so rounds could never auto-advance and the pot was a lie.
    var me = state.me || { uid: getOrCreateDemoUid(), username: 'Demo Pioneer' };
    var circle = {
      id: 'c-' + Date.now(),
      name: form.name.value.trim(),
      amount: Number(form.amount.value),
      cycleDays: Number(form.cycleDays.value),
      targetMembers: Number(form.members.value),
      creatorUid: me.uid, // only the creator may delete / close early (M1)
      members: [{ uid: me.uid, username: me.username }],
      rotation: [me.uid],
      currentCycle: 1,
      contributions: { '1': {} },
      history: [], receipts: [],
      createdAt: Date.now(),
      roundStartedAt: Date.now()
    };
    state.circles.push(circle);
    save(state);
    return circle;
  }

  /* ---------- join flow (invite deep-link, P0-3) ---------- */
  function joinCircle(id) {
    var c = state.circles.find(function (x) { return x.id === id; });
    if (!c || c.sample) return;
    if (state.me && c.members.some(function (m) { return m.uid === state.me.uid; })) {
      openCircle(id);
      return;
    }
    if (c.members.length >= (c.targetMembers || c.members.length)) {
      alert('This circle is already full (' + c.members.length + ' of ' + c.targetMembers + ' members).');
      handleJoinLink();
      return;
    }
    function doJoin() {
      // Re-check: the circle may have filled up while sign-in was in
      // progress (m2), and it may have been deleted meanwhile (m10).
      var live = state.circles.find(function (x) { return x.id === id; });
      if (!live || !state.me) return;
      if (live.members.some(function (m) { return m.uid === state.me.uid; })) { openCircle(id); return; }
      if (live.members.length >= (live.targetMembers || live.members.length)) {
        alert('This circle just filled up — it is already full.');
        handleJoinLink();
        return;
      }
      var wasFull = isFull(live);
      live.members.push({ uid: state.me.uid, username: state.me.username });
      live.rotation.push(state.me.uid); // new joiners go to the end of the order
      // The round clock starts when the circle becomes full (m8): a round
      // that never really started must not count its waiting time against
      // the first payers' streaks.
      if (!wasFull && isFull(live)) live.roundStartedAt = Date.now();
      save(state);
      render();
      try { history.replaceState(null, '', location.pathname); } catch (e) {}
      joinId = null; // the invite has been used; stop showing the banner
      openCircle(id);
    }
    if (!state.me) {
      PiAuth.signIn().then(function () { if (state.me) doJoin(); });
    } else {
      doJoin();
    }
  }

  // Reads ?join=<circleId> from the URL and drives the #join-banner.
  // Called from render() so the banner stays correct after sign-in/join.
  var joinId = null;
  try { joinId = new URLSearchParams(location.search).get('join'); } catch (e) {}
  function handleJoinLink() {
    var banner = el('join-banner');
    if (!banner) return;
    if (!joinId) { banner.hidden = true; return; }
    var text = el('join-text'), btn = el('btn-join-banner');
    var c = state.circles.find(function (x) { return x.id === joinId; });
    if (!c) {
      banner.hidden = false;
      text.textContent = 'This invite link is invalid or the circle no longer exists.';
      btn.hidden = true;
      return;
    }
    if (c.sample) {
      banner.hidden = false;
      text.textContent = '"' + c.name + '" is a sample circle — it is read-only. Sign in to create your own circle.';
      btn.hidden = true;
      return;
    }
    if (state.me && c.members.some(function (m) { return m.uid === state.me.uid; })) {
      banner.hidden = false;
      text.textContent = 'You are already a member of "' + c.name + '".';
      btn.hidden = false;
      btn.textContent = 'Open circle';
      btn.onclick = function () { openCircle(c.id); };
      return;
    }
    if (c.members.length >= (c.targetMembers || c.members.length)) {
      banner.hidden = false;
      text.textContent = '"' + c.name + '" is full (' + c.members.length + ' of ' + c.targetMembers + ' members).';
      btn.hidden = true;
      return;
    }
    banner.hidden = false;
    text.textContent = 'You have been invited to join "' + c.name + '" — ' + c.amount +
      ' Pi per round, ' + (c.cycleDays === 7 ? 'weekly' : 'monthly') + ', ' +
      c.members.length + ' of ' + c.targetMembers + ' members so far.';
    btn.hidden = false;
    btn.textContent = 'Join this circle';
    btn.onclick = function () { joinCircle(c.id); };
  }

  /* ---------- rendering ---------- */
  var currentCircleId = null;

  function el(id) { return document.getElementById(id); }
  function showView(name) {
    ['landing', 'dashboard', 'create', 'circle'].forEach(function (v) {
      el('view-' + v).hidden = (v !== name);
    });
    window.scrollTo(0, 0);
  }

  function circleCard(c, joinable) {
    var div = document.createElement('div');
    div.className = 'circle-card';
    div.innerHTML =
      '<h3></h3><p><span class="tag"></span><span class="tag"></span></p>' +
      '<p class="muted">Round <b></b> · <b></b> members · <b></b> Pi pot</p>' +
      (joinable ? '<button class="btn btn-primary" type="button">Preview</button>' : '');
    div.querySelector('h3').textContent = c.name;
    var tags = div.querySelectorAll('.tag');
    tags[0].textContent = c.amount + ' Pi / round';
    tags[1].textContent = c.cycleDays === 7 ? 'Weekly' : 'Monthly';
    var b = div.querySelectorAll('b');
    b[0].textContent = c.currentCycle;
    // Waiting circles show real members against the target ("1 of 5"),
    // never a ghost count (P0-2).
    b[1].textContent = (!c.sample && !isFull(c))
      ? c.members.length + ' of ' + c.targetMembers
      : (c.members.length || '—');
    b[2].textContent = potSize(c);
    if (joinable) {
      // Preview (P1-2): opens the sample read-only. Without this handler
      // the button was dead.
      var btn = div.querySelector('button');
      btn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        openCircle(c.id);
      });
    }
    return div;
  }

  function render() {
    // Header auth state
    var chip = el('user-chip'), btn = el('btn-signin'), btnOut = el('btn-signout');
    if (state.me) {
      chip.hidden = false;
      chip.textContent = '@' + state.me.username + (state.demoMode ? ' (demo)' : '');
      btn.hidden = true; // signed in: hide sign-in, show sign-out (P1-1)
      btnOut.hidden = false;
    } else {
      chip.hidden = true;
      btn.hidden = false;
      btn.textContent = 'Sign in with Pi';
      btn.disabled = false;
      btnOut.hidden = true;
    }
    // Corrupted-store warning (P1-7): shown once, after a recovery.
    // Only claims a backup when the write actually succeeded (m6).
    var warn = el('store-warning');
    if (storeRecovered) {
      warn.hidden = false;
      warn.textContent = backupSaved
        ? 'Your saved data was corrupted, so it was backed up on this device (key "savecircle.v1.bak") and the app was reset to the sample circles.'
        : 'Your saved data was corrupted and could not be backed up (storage unavailable), so the app was reset to the sample circles.';
    } else {
      warn.hidden = true;
    }
    // Invite deep-link banner (?join=).
    handleJoinLink();
    // Pi status line (landing)
    el('pi-status').textContent = PI_AVAILABLE()
      ? (window.__piSandbox ? 'Pi Browser detected — sandbox mode (test payments only).' : 'Pi Browser detected — Pi SDK ready.')
      : 'Pi Browser not detected — running in demo mode. Open this app in Pi Browser to sign in with Pi and pay in Pi.';
    el('foot-mode').textContent = PI_AVAILABLE() ? 'Pi SDK: live' : 'Pi SDK: demo mode';

    // Public circles (landing)
    var pub = el('public-list');
    pub.innerHTML = '';
    state.circles.filter(function (c) { return c.sample; }).forEach(function (c) {
      pub.appendChild(circleCard(c, true));
    });

    // My circles (dashboard): only circles the signed-in user belongs to.
    // (M1 — the dashboard used to list every real circle in the store,
    // including ones created by another demo profile on this device.)
    var mine = el('my-list');
    mine.innerHTML = '';
    var mineList = state.circles.filter(function (c) {
      return !c.sample && state.me && c.members.some(function (m) { return m.uid === state.me.uid; });
    });
    if (!mineList.length) {
      mine.innerHTML = '<p class="muted">No circles yet. Create your first circle — it takes a minute.</p>';
    }
    mineList.forEach(function (c) {
      var card = circleCard(c, false);
      card.style.cursor = 'pointer';
      card.addEventListener('click', function () { openCircle(c.id); });
      mine.appendChild(card);
    });
  }

  function openCircle(id) {
    var c = state.circles.find(function (x) { return x.id === id; });
    if (!c) return;
    currentCircleId = id;
    // Robustness: if the last payment of the round completed on another
    // device (or the page reloaded mid-flow), close the round on open —
    // otherwise a fully-paid round would sit open forever.
    if (!c.sample && allPaid(c) && isFull(c)) advanceRound(c);
    var isSample = !!c.sample;
    var isMember = !!(state.me && c.members.some(function (m) { return m.uid === state.me.uid; }));
    el('circle-name').textContent = c.name;
    el('circle-meta').textContent = c.amount + ' Pi per round · ' +
      (c.cycleDays === 7 ? 'Weekly' : 'Monthly') + ' · ' + c.members.length + ' members';
    // Status note: sample read-only (P1-3) or waiting for members (P0-2).
    var note = el('circle-note');
    if (isSample) {
      note.hidden = false;
      note.textContent = 'This is a sample circle — read-only preview. Sign in with Pi to create your own.';
    } else if (!isFull(c)) {
      note.hidden = false;
      note.textContent = allPaid(c)
        ? 'All members paid — waiting for more members to join before the round can close (' + c.members.length + ' of ' + c.targetMembers + ' joined). Share the invite link so friends can join.'
        : 'Waiting for members: ' + c.members.length + ' of ' + c.targetMembers + ' joined. Share the invite link so friends can join.';
    } else {
      note.hidden = true;
      note.textContent = '';
    }
    el('circle-pot').textContent = 'Pot this round: ' + potSize(c) + ' Pi · ' +
      receiverName(c) + ' receives this round · Due ' +
      roundDueDate(c).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    // Retention line: countdown + when YOU get the pot (reason to come back).
    // Overdue rounds say so honestly instead of "closes in 0 days" (P1-4).
    var dl = daysLeft(c);
    var nextLine = dl < 0
      ? 'Overdue by ' + (-dl) + ' day' + (-dl === 1 ? '' : 's') + ' — this round should have closed on ' +
        roundDueDate(c).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) + '.'
      : 'Round closes in ' + dl + ' day' + (dl === 1 ? '' : 's') + '.';
    if (state.me) {
      var myRound = nextPayoutRound(c, state.me.uid);
      if (myRound) {
        nextLine += myRound === c.currentCycle
          ? ' You receive the pot THIS round.'
          : ' You receive the pot in round ' + myRound + '.';
      }
    }
    el('circle-next').textContent = nextLine;
    var rot = el('circle-rotation');
    rot.innerHTML = '';
    c.rotation.forEach(function (uid, i) {
      var m = c.members.find(function (x) { return x.uid === uid; }) || { username: uid };
      var li = document.createElement('li');
      li.textContent = m.username + (i === (c.currentCycle - 1) % c.rotation.length ? ' — receives this round' : '');
      rot.appendChild(li);
    });
    el('circle-round').textContent = isSample
      ? 'Round ' + c.currentCycle + ' — sample preview, read-only (no contributions).'
      : 'Round ' + c.currentCycle + ' — ' +
        Object.keys(c.contributions[String(c.currentCycle)] || {}).length + ' of ' +
        c.members.length + ' contributions received.';
    // Contribute button: only real members of a real circle can pay.
    // Samples are read-only (P1-3); non-members must join first (P0-3).
    var paidThisRound = !!(state.me && (c.contributions[String(c.currentCycle)] || {})[state.me.uid]);
    var btnPay = el('btn-contribute');
    btnPay.hidden = isSample || !isMember;
    btnPay.disabled = paidThisRound;
    btnPay.textContent = paidThisRound ? 'Paid this round' : 'Contribute this round (Pi)';
    // Join button: shown to non-members of a real circle that still has room.
    el('btn-join-circle').hidden = isSample || isMember || c.members.length >= (c.targetMembers || c.members.length);
    // Invite button: meaningless on a read-only sample.
    el('btn-invite').hidden = isSample;
    // Sample circles cannot be deleted; own circles can — and only by their
    // creator (M1). `hidden` is not a guard: the handlers check again.
    var isCreator = !!(state.me && c.creatorUid && state.me.uid === c.creatorUid);
    el('btn-delete-circle').hidden = !!c.sample || !isCreator;
    el('btn-advance-round').hidden = !!c.sample || !isCreator;
    var mem = el('circle-members');
    mem.innerHTML = '';
    c.members.forEach(function (m) {
      var paid = !!(c.contributions[String(c.currentCycle)] || {})[m.uid];
      var streak = (c.streaks || {})[m.uid] || 0;
      var row = document.createElement('div');
      row.className = 'member-row';
      row.innerHTML = '<span></span><span class="' + (paid ? 'paid' : 'unpaid') + '">' +
        (paid ? 'Paid' : 'Pending') + (streak > 1 ? ' · ' + streak + '-round streak' : '') + '</span>';
      row.querySelector('span').textContent = m.username;
      mem.appendChild(row);
    });
    el('pay-note').textContent = '';
    // Round history (completed rounds, newest first).
    var hist = el('circle-history');
    hist.innerHTML = '';
    var h = (c.history || []).slice().reverse();
    if (!h.length) {
      hist.innerHTML = '<li class="muted">No completed rounds yet.</li>';
    }
    h.forEach(function (entry) {
      var li = document.createElement('li');
      // A manually closed round may have collected less than the full pot
      // (M2) — show both numbers instead of pretending the full pot arrived.
      var reconcile = ' · Paid: ' + ((entry.paidMembers || []).join(', ') || '—') +
        ' · Unpaid: ' + ((entry.unpaidMembers || []).join(', ') || 'none') +
        ' · Receipts: ' + ((entry.receipts || []).map(function (r) { return r.username + ' ' + r.amount + ' Pi' + (r.txid ? ' tx ' + r.txid : r.paymentId ? ' payment ' + r.paymentId : ''); }).join('; ') || 'none recorded');
      li.textContent = ((entry.potTarget && entry.pot < entry.potTarget)
        ? 'Round ' + entry.round + ' — ' + entry.pot + ' of ' + entry.potTarget + ' Pi to ' + entry.receiverName +
          ' (closed early, partial) (' + new Date(entry.completedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) + ')'
        : 'Round ' + entry.round + ' — ' + entry.pot + ' Pi to ' + entry.receiverName +
          ' (' + new Date(entry.completedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) + ')') + reconcile;
      hist.appendChild(li);
    });
    // Next due date for THIS member (Pi feedback): if already paid, show the
    // following round's due date; otherwise this round's due date.
    var dueEl = el('circle-due');
    if (dueEl) {
      var fmt = function (d) { return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); };
      if (!isMember) dueEl.textContent = 'Join this circle to see your personal next due date. Current round due: ' + fmt(roundDueDate(c)) + '.';
      else if (paidThisRound) dueEl.textContent = 'Paid for round ' + c.currentCycle + '. Your next contribution is due ' + fmt(new Date(roundDueDate(c).getTime() + c.cycleDays * 86400000)) + ' (round ' + (c.currentCycle + 1) + ', ' + c.amount + ' Pi).';
      else dueEl.textContent = 'Your next contribution: ' + c.amount + ' Pi for round ' + c.currentCycle + ', due ' + fmt(roundDueDate(c)) + (dl < 0 ? ' — overdue.' : '.');
    }
    // Payment record / receipt reconciliation, newest first. Previous-round
    // history below carries the same receipts plus paid/unpaid names.
    var recEl = el('circle-receipts');
    if (recEl) {
      recEl.innerHTML = '';
      var receipts = (c.receipts || []).slice().reverse();
      if (!receipts.length) recEl.innerHTML = '<li class="muted">No payment receipts recorded yet.</li>';
      receipts.forEach(function (r) {
        var li = document.createElement('li');
        li.textContent = 'Round ' + r.round + ' — ' + r.username + ' paid ' + r.amount + ' Pi · ' + r.status +
          (r.paymentId ? ' · payment ' + r.paymentId : '') + (r.txid ? ' · tx ' + r.txid : '') +
          ' · ' + new Date(r.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
        recEl.appendChild(li);
      });
    }
    var disputeEl = el('circle-dispute');
    if (disputeEl) {
      var unpaidNow = c.members.filter(function (m) { return !(c.contributions[String(c.currentCycle)] || {})[m.uid]; })
        .map(function (m) { return m.username; });
      disputeEl.textContent = 'SaveCircle does not guarantee a payout. If a member does not pay, the receiver receives only the amount actually collected. ' +
        (unpaidNow.length ? 'Unpaid this round: ' + unpaidNow.join(', ') + '. ' : 'Everyone has paid this round. ') +
        'To dispute a record: compare the payment ID / transaction ID above with your Pi Wallet receipt, share that receipt with the circle creator, and do not pay again for the same round — retries cannot credit it twice. The creator may wait for payment or close the round early; the history then shows the partial pot and who was unpaid.';
    }
    showView('circle');
  }

  /* ---------- wiring ---------- */
  document.addEventListener('click', function (ev) {
    var nav = ev.target.closest('[data-nav]');
    if (nav) {
      ev.preventDefault();
      if (nav.getAttribute('data-nav') === 'dashboard' && !state.me) {
        PiAuth.signIn().then(function () { showView('dashboard'); });
      } else {
        showView(nav.getAttribute('data-nav'));
      }
      return;
    }
    var act = ev.target.closest('[data-action]');
    if (act) {
      var a = act.getAttribute('data-action');
      if (a === 'join') PiAuth.signIn().then(function () { showView('dashboard'); });
      if (a === 'show-create') showView('create');
      if (a === 'show-dashboard') showView('dashboard');
    }
  });

  el('btn-signin').addEventListener('click', function () {
    PiAuth.signIn().then(function () { showView('dashboard'); });
  });

  el('btn-signout').addEventListener('click', function () {
    PiAuth.signOut();
  });

  el('btn-join-circle').addEventListener('click', function () {
    if (currentCircleId) joinCircle(currentCircleId);
  });

  el('form-create').addEventListener('submit', function (ev) {
    ev.preventDefault();
    if (!state.me) {
      PiAuth.signIn().then(function () {
        var c = createCircle(ev.target);
        openCircle(c.id);
      });
      return;
    }
    var c = createCircle(ev.target);
    openCircle(c.id);
  });

  el('btn-contribute').addEventListener('click', function () {
    var c = state.circles.find(function (x) { return x.id === currentCircleId; });
    if (c) PiPay.contribute(c);
  });

  el('btn-invite').addEventListener('click', function () {
    var c = state.circles.find(function (x) { return x.id === currentCircleId; });
    if (c) PiShare.invite(c);
  });

  // Manual round close (creator only, e.g. a member dropped out and the
  // round cannot complete). Records history exactly like an auto-advance —
  // with the pot actually collected, not the full pot (M2).
  // Guard (M1): `hidden` is not a guard — the handler itself must refuse
  // samples, non-members, and non-creators.
  el('btn-advance-round').addEventListener('click', function () {
    var c = state.circles.find(function (x) { return x.id === currentCircleId; });
    if (!c || c.sample) return;
    if (!state.me || state.me.uid !== c.creatorUid) {
      alert('Only the circle creator can close a round early.');
      return;
    }
    if (!confirm('Close round ' + c.currentCycle + ' early and move the pot to the next receiver?')) return;
    advanceRound(c);
    openCircle(c.id);
  });

  // Delete (creator only). Guard (M1): same as advance — refuse samples,
  // non-members, and non-creators even if the button is somehow triggered.
  el('btn-delete-circle').addEventListener('click', function () {
    var c = state.circles.find(function (x) { return x.id === currentCircleId; });
    if (!c || c.sample) return;
    if (!state.me || state.me.uid !== c.creatorUid) {
      alert('Only the circle creator can delete this circle.');
      return;
    }
    if (!confirm('Delete the circle "' + c.name + '"? This cannot be undone.')) return;
    state.circles = state.circles.filter(function (x) { return x.id !== currentCircleId; });
    save(state);
    currentCircleId = null;
    render();
    showView('dashboard');
  });

  // Sandbox flag for the status line (mirrors index.html SANDBOX).
  window.__piSandbox = false; // production Mainnet; demo mode is separate (no Pi SDK)

  render();
})();
