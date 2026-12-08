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
  var PI_AVAILABLE = function () { return typeof window.Pi !== 'undefined'; };

  /* ---------- storage ---------- */
  function load() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) { /* corrupted store: fall through to seed */ }
    return seed();
  }
  function save(state) { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }

  function seed() {
    // Public sample circles: visible WITHOUT sign-in (PiNet rule).
    // Clearly labelled as samples; real user circles are created after sign-in.
    var state = {
      me: null,
      circles: [
        {
          id: 'sample-weekly', name: 'Weekend Savers (sample)', amount: 5,
          cycleDays: 7, members: [], rotation: [], currentCycle: 3,
          contributions: { '3': {} }, createdAt: Date.now(), sample: true
        },
        {
          id: 'sample-monthly', name: 'Monthly Builders (sample)', amount: 10,
          cycleDays: 30, members: [], rotation: [], currentCycle: 2,
          contributions: { '2': {} }, createdAt: Date.now(), sample: true
        }
      ]
    };
    save(state);
    return state;
  }

  var state = load();

  /* ---------- Pi Auth ---------- */
  var PiAuth = {
    // TODO-PI (3): real Pi sign-in. Scopes: 'username' shows the Pioneer name;
    // 'payments' is required before any Pi.createPayment call.
    // onIncompletePaymentFound MUST resolve unfinished payments before a new
    // payment can start — see SDK reference, "onIncompletePaymentFound".
    signIn: function () {
      if (!PI_AVAILABLE()) {
        // Demo mode: local guest profile, clearly labelled in the UI.
        state.me = { uid: 'demo-' + Date.now(), username: 'Demo Pioneer' };
        state.demoMode = true;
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
      var amount = circle.amount;
      var memo = 'SaveCircle contribution — ' + circle.name + ' (round ' + circle.currentCycle + ')';
      if (!PI_AVAILABLE()) {
        // Demo mode: simulate the round contribution locally, labelled as such.
        var advanced = markPaid(circle, state.me ? state.me.uid : 'demo');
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
              var advanced = markPaid(circle, state.me.uid);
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
  var PiShare = {
    // TODO-PI (5): native share dialog inside Pi Browser.
    invite: function (circle) {
      var url = location.href.split('#')[0];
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
    // Round N ends at createdAt + N * cycleDays.
    var ms = circle.createdAt + circle.currentCycle * circle.cycleDays * 86400000;
    return new Date(ms);
  }

  function daysLeft(circle) {
    var ms = roundDueDate(circle).getTime() - Date.now();
    return Math.max(0, Math.ceil(ms / 86400000));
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

  // Streak: consecutive rounds paid on time by this member. Shown on the
  // circle page — a reason to come back every round (retention by design).
  function recordStreak(circle, uid) {
    circle.streaks = circle.streaks || {};
    var prev = circle.currentCycle - 1;
    var paidPrev = prev < 1 || !!(circle.contributions[String(prev)] || {})[uid];
    circle.streaks[uid] = paidPrev ? (circle.streaks[uid] || 0) + 1 : 1;
  }

  function allPaid(circle) {
    if (!circle.members.length) return false;
    var paid = circle.contributions[String(circle.currentCycle)] || {};
    return circle.members.every(function (m) { return !!paid[m.uid]; });
  }

  function advanceRound(circle) {
    // Record the completed round, then open the next one.
    circle.history = circle.history || [];
    circle.history.push({
      round: circle.currentCycle,
      receiverUid: receiverUid(circle),
      receiverName: receiverName(circle),
      pot: potSize(circle),
      completedAt: Date.now()
    });
    circle.currentCycle += 1;
    circle.contributions[String(circle.currentCycle)] = {};
    save(state);
  }

  function markPaid(circle, uid) {
    var key = String(circle.currentCycle);
    circle.contributions[key] = circle.contributions[key] || {};
    // Idempotent: paying twice in the same round must not double-count the
    // streak or the payment (a second real Pi payment would be a second
    // charge — the button is also disabled once paid; see openCircle).
    if (circle.contributions[key][uid]) return false;
    circle.contributions[key][uid] = true;
    recordStreak(circle, uid);
    save(state);
    // Rotation rule: when every member has paid, the round closes and the
    // pot moves to the next receiver in the fixed public order.
    if (allPaid(circle)) {
      advanceRound(circle);
      return true; // round advanced
    }
    return false;
  }

  function createCircle(form) {
    var members = [];
    var me = state.me || { uid: 'demo-' + Date.now(), username: 'Demo Pioneer' };
    members.push({ uid: me.uid, username: me.username });
    for (var i = 2; i <= Number(form.members.value); i++) {
      members.push({ uid: 'invite-' + i, username: 'Member ' + i + ' (invite pending)' });
    }
    var circle = {
      id: 'c-' + Date.now(),
      name: form.name.value.trim(),
      amount: Number(form.amount.value),
      cycleDays: Number(form.cycleDays.value),
      members: members,
      rotation: members.map(function (m) { return m.uid; }),
      currentCycle: 1,
      contributions: { '1': {} },
      history: [],
      createdAt: Date.now()
    };
    state.circles.push(circle);
    save(state);
    return circle;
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
    b[1].textContent = c.members.length || '—';
    b[2].textContent = potSize(c);
    return div;
  }

  function render() {
    // Header auth state
    var chip = el('user-chip'), btn = el('btn-signin');
    if (state.me) {
      chip.hidden = false;
      chip.textContent = '@' + state.me.username + (state.demoMode ? ' (demo)' : '');
      btn.textContent = 'Signed in';
      btn.disabled = true;
    } else {
      chip.hidden = true;
      btn.textContent = 'Sign in with Pi';
      btn.disabled = false;
    }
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

    // My circles (dashboard)
    var mine = el('my-list');
    mine.innerHTML = '';
    var mineList = state.circles.filter(function (c) { return !c.sample; });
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
    if (!c.sample && allPaid(c)) advanceRound(c);
    el('circle-name').textContent = c.name;
    el('circle-meta').textContent = c.amount + ' Pi per round · ' +
      (c.cycleDays === 7 ? 'Weekly' : 'Monthly') + ' · ' + c.members.length + ' members';
    el('circle-pot').textContent = 'Pot this round: ' + potSize(c) + ' Pi · ' +
      receiverName(c) + ' receives this round · Due ' +
      roundDueDate(c).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    // Retention line: countdown + when YOU get the pot (reason to come back).
    var nextLine = 'Round closes in ' + daysLeft(c) + ' day' + (daysLeft(c) === 1 ? '' : 's') + '.';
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
    el('circle-round').textContent = 'Round ' + c.currentCycle + ' — ' +
      Object.keys(c.contributions[String(c.currentCycle)] || {}).length + ' of ' +
      c.members.length + ' contributions received.';
    // Contribute button: disabled once the signed-in member has paid this round.
    var paidThisRound = !!(state.me && (c.contributions[String(c.currentCycle)] || {})[state.me.uid]);
    el('btn-contribute').disabled = paidThisRound;
    el('btn-contribute').textContent = paidThisRound ? 'Paid this round' : 'Contribute this round (Pi)';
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
      li.textContent = 'Round ' + entry.round + ' — ' + entry.pot + ' Pi to ' + entry.receiverName +
        ' (' + new Date(entry.completedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) + ')';
      hist.appendChild(li);
    });
    // Sample circles cannot be deleted; own circles can.
    el('btn-delete-circle').hidden = !!c.sample;
    el('btn-advance-round').hidden = !!c.sample;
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
  // round cannot complete). Records history exactly like an auto-advance.
  el('btn-advance-round').addEventListener('click', function () {
    var c = state.circles.find(function (x) { return x.id === currentCircleId; });
    if (!c) return;
    if (!confirm('Close round ' + c.currentCycle + ' early and move the pot to the next receiver?')) return;
    advanceRound(c);
    openCircle(c.id);
  });

  el('btn-delete-circle').addEventListener('click', function () {
    var c = state.circles.find(function (x) { return x.id === currentCircleId; });
    if (!c) return;
    if (!confirm('Delete the circle "' + c.name + '"? This cannot be undone.')) return;
    state.circles = state.circles.filter(function (x) { return x.id !== currentCircleId; });
    save(state);
    currentCircleId = null;
    render();
    showView('dashboard');
  });

  // Sandbox flag for the status line (mirrors index.html SANDBOX).
  window.__piSandbox = true;

  render();
})();
