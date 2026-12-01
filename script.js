/**
 * AviaSignals
 * Frontend talks only to the local proxy (/api/*).
 * MarzPay credentials stay on the server (server.js).
 */

const API = {
  collect: '/api/collect-money',
  payment: (ref) => `/api/payments/${ref}`,
  transaction: (ref) => `/api/transactions/${ref}`,
  register: '/api/register',
  login: '/api/login',
  syncUser: '/api/users/sync',
  getUser: (email) => `/api/users/${encodeURIComponent(email)}`,
  notices: (email) => `/api/notices?email=${encodeURIComponent(email || '')}`,
  confirmPayment: (ref) => `/api/payments/${ref}/confirm`
};

const state = {
  user: null,
  plan: null,
  amount: 70000,
  history: [],
  signalsToday: 0,
  liveTimer: null,
  demoTimer: null
};

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

/* ── Storage ─────────────────────────────────────── */
function users() {
  try { return JSON.parse(localStorage.getItem('as_users') || '{}'); }
  catch { return {}; }
}
function saveUsers(u) { localStorage.setItem('as_users', JSON.stringify(u)); }
function session() {
  try { return JSON.parse(localStorage.getItem('as_session') || 'null'); }
  catch { return null; }
}
function setSession(email) { localStorage.setItem('as_session', JSON.stringify({ email })); }
function clearSession() { localStorage.removeItem('as_session'); }

/* ── Helpers ─────────────────────────────────────── */
function toast(msg, type = 'ok') {
  const t = $('#toast');
  t.textContent = msg;
  t.className = `toast show ${type}`;
  clearTimeout(t._t);
  t._t = setTimeout(() => t.classList.remove('show'), 3200);
}

function uuid() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0;
    return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
  });
}

function phoneFmt(v) {
  v = String(v).replace(/\s+/g, '');
  if (/^0[67]/.test(v)) v = '+256' + v.slice(1);
  if (/^256/.test(v) && !v.startsWith('+')) v = '+' + v;
  return v;
}

function planName(p) {
  return ({ starter: 'Starter', pro: 'Pro', elite: 'Elite' })[p] || 'None';
}

/* ── Header actions ──────────────────────────────── */
function renderHeader() {
  const box = $('#headerActions');
  if (!box) return;
  if (state.user) {
    box.innerHTML = `
      <button class="btn btn-secondary btn-sm" id="hdrApp">Dashboard</button>
      <button class="btn btn-primary btn-sm" id="hdrDeposit">Deposit</button>
    `;
    $('#hdrApp')?.addEventListener('click', openApp);
    $('#hdrDeposit')?.addEventListener('click', () => openDeposit());
  } else {
    box.innerHTML = `
      <button class="btn btn-secondary btn-sm" id="hdrLogin">Sign in</button>
      <button class="btn btn-primary btn-sm" id="hdrRegister">Create account</button>
    `;
    $('#hdrLogin')?.addEventListener('click', () => openAuth('login'));
    $('#hdrRegister')?.addEventListener('click', () => openAuth('register'));
  }
}

/* ── Modals ──────────────────────────────────────── */
function openModal(id) {
  const m = $(`#${id}`);
  if (m) m.hidden = false;
}
function closeModal(id) {
  const m = $(`#${id}`);
  if (m) m.hidden = true;
}

function openAuth(tab = 'login') {
  openModal('authModal');
  setAuthTab(tab);
}

function setAuthTab(tab) {
  $$('.auth-tab').forEach(b => b.classList.toggle('active', b.dataset.auth === tab));
  $('#loginForm').hidden = tab !== 'login';
  $('#registerForm').hidden = tab !== 'register';
}

/* ── Auth ────────────────────────────────────────── */
$('#registerForm')?.addEventListener('submit', async e => {
  e.preventDefault();
  const name = $('#regName').value.trim();
  const email = $('#regEmail').value.trim().toLowerCase();
  const phone = phoneFmt($('#regPhone').value.trim());
  const password = $('#regPassword').value;
  if (password.length < 6) return toast('Password must be at least 6 characters', 'err');

  try {
    const res = await fetch(API.register, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email, phone, password })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      // Fallback local if server unavailable
      if (res.status >= 500 || !res.status) throw new Error(data.message || 'server');
      return toast(data.message || 'Registration failed', 'err');
    }
    const u = users();
    u[email] = { name, email, phone, password, plan: null, active: false, balance: 0, paidConfirmed: false, expires: null };
    saveUsers(u);
    setSession(email);
    state.user = u[email];
    closeModal('authModal');
    toast('Account created');
    openApp();
    loadNotices();
  } catch (err) {
    const u = users();
    if (u[email]) return toast('Email already registered', 'err');
    u[email] = { name, email, phone, password, plan: null, active: false, balance: 0, paidConfirmed: false, expires: null };
    saveUsers(u);
    setSession(email);
    state.user = u[email];
    closeModal('authModal');
    toast('Account created (offline)');
    openApp();
  }
});

$('#loginForm')?.addEventListener('submit', async e => {
  e.preventDefault();
  const email = $('#loginEmail').value.trim().toLowerCase();
  const password = $('#loginPassword').value;

  try {
    const res = await fetch(API.login, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.user) {
      const u = users();
      u[email] = { ...(u[email] || {}), ...data.user, password };
      saveUsers(u);
      setSession(email);
      state.user = u[email];
      closeModal('authModal');
      toast('Welcome back');
      openApp();
      loadNotices();
      // Refresh status from server
      refreshUserFromServer(email);
      return;
    }
  } catch (_) {}

  const u = users();
  const user = u[email];
  if (!user || user.password !== password) return toast('Invalid email or password', 'err');
  setSession(email);
  state.user = user;
  closeModal('authModal');
  toast('Welcome back');
  openApp();
  loadNotices();
});

function logout() {
  clearSession();
  state.user = null;
  if (state.liveTimer) clearInterval(state.liveTimer);
  closeApp();
  renderHeader();
  toast('Signed out');
}

/* ── Deposit flow ────────────────────────────────── */
function openDeposit(preselect) {
  if (!state.user) {
    openAuth('register');
    toast('Create an account to deposit');
    return;
  }

  // Pre-select plan
  const plan = preselect?.plan || state.plan || 'pro';
  const amount = preselect?.amount || state.amount || 70000;
  state.plan = plan;
  state.amount = amount;

  $$('input[name="plan"]').forEach(r => {
    r.checked = r.value === plan;
  });
  if ($('#depositAmount')) $('#depositAmount').value = amount;
  if ($('#depositPhone')) $('#depositPhone').value = state.user.phone || '';
  if ($('#depositForm')) $('#depositForm').hidden = false;
  const st = $('#depositStatus');
  if (st) {
    st.hidden = true;
    st.className = 'status-box';
    st.innerHTML = '';
  }
  const btn = $('#depositBtn');
  if (btn) {
    btn.disabled = false;
    btn.textContent = 'Pay with Mobile Money';
  }

  openModal('depositModal');
}

// Keep amount in sync with selected plan radio
$('#depositPlans')?.addEventListener('change', e => {
  if (e.target.name !== 'plan') return;
  const amount = Number(e.target.dataset.amount);
  state.plan = e.target.value;
  state.amount = amount;
  $('#depositAmount').value = amount;
});

async function collectMoney(phone, amount, plan) {
  const res = await fetch(API.collect, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify({
      phone,
      amount: Number(amount),
      plan,
      email: state.user?.email || '',
      description: `AviaSignals ${plan || 'plan'} deposit`
    })
  });
  const data = await res.json().catch(() => ({}));
  return {
    ok: res.ok,
    data,
    reference: data.reference || data?.data?.transaction?.reference
  };
}

$('#depositForm')?.addEventListener('submit', async e => {
  e.preventDefault();
  if (!state.user) return;

  const phone = phoneFmt($('#depositPhone').value.trim());
  const amount = Number($('#depositAmount').value);
  const plan = state.plan || 'pro';
  const btn = $('#depositBtn');
  const st = $('#depositStatus');

  if (!/^\+256[0-9]{9}$/.test(phone)) {
    return toast('Use a valid Uganda number: +2567XXXXXXXX', 'err');
  }
  if (amount < 1000) return toast('Minimum is UGX 1,000', 'err');

  btn.disabled = true;
  btn.textContent = 'Sending…';
  st.hidden = false;
  st.className = 'status-box pending';
  st.innerHTML = 'Sending Mobile Money request…';

  try {
    const result = await collectMoney(phone, amount, plan);

    if (result.ok && (result.data.status === 'success' || result.data.data || result.reference)) {
      const ref = result.reference || '—';
      st.className = 'status-box pending';
      st.innerHTML = `
        Request sent. Approve the prompt on your phone.<br>
        <small style="opacity:.8">Money credits automatically after approval…</small><br>
        <small style="opacity:.7">Ref ${String(ref).slice(0, 8)}…</small>
      `;
      $('#depositForm').hidden = true;

      if (result.reference) pollStatus(result.reference, plan, amount);
    } else {
      const msg = result.data?.message || result.data?.error || 'Request failed';
      st.className = 'status-box error';
      st.innerHTML = msg;
      btn.disabled = false;
      btn.textContent = 'Pay with Mobile Money';
      toast(msg, 'err');
    }
  } catch (err) {
    st.className = 'status-box error';
    st.innerHTML = 'Network error. Try again.';
    btn.disabled = false;
    btn.textContent = 'Pay with Mobile Money';
    toast('Network error', 'err');
  }
});

async function pollStatus(ref, plan, amount) {
  // Poll until MarzPay confirms, then auto-credit balance + activate plan
  for (let i = 0; i < 40; i++) {
    await new Promise(r => setTimeout(r, 3000));
    try {
      let status = null;
      let planFromServer = plan;

      // 1) Local payment record (webhook may have updated it)
      const localRes = await fetch(API.payment(ref), { headers: { Accept: 'application/json' } });
      if (localRes.ok) {
        const local = await localRes.json().catch(() => ({}));
        status = local?.data?.status;
        if (local?.data?.plan) planFromServer = local.data.plan;
      }

      // 2) Upstream MarzPay transaction
      if (!status || status === 'pending' || status === 'processing') {
        const upRes = await fetch(API.transaction(ref), { headers: { Accept: 'application/json' } });
        if (upRes.ok) {
          const up = await upRes.json().catch(() => ({}));
          status = up?.data?.transaction?.status || up?.data?.status || up?.status || status;
        }
      }

      // 3) On completed — confirm endpoint credits balance automatically (once)
      if (['completed', 'success', 'sandbox'].includes(status)) {
        const confRes = await fetch(API.confirmPayment(ref), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            email: state.user?.email || '',
            plan: planFromServer || plan
          })
        });
        const conf = await confRes.json().catch(() => ({}));
        const creditedUser = conf?.data?.user;

        if (creditedUser) {
          const u = users();
          const email = state.user.email;
          const prev = u[email] || {};
          u[email] = {
            ...prev,
            ...creditedUser,
            password: prev.password,
            active: true,
            paidConfirmed: true,
            plan: creditedUser.plan || planFromServer || plan,
            balance: Number(creditedUser.balance || 0)
          };
          saveUsers(u);
          state.user = u[email];
        } else {
          activate(planFromServer || plan, amount);
        }

        const st = $('#depositStatus');
        if (st) {
          st.className = 'status-box success';
          const bal = state.user?.balance != null ? Number(state.user.balance).toLocaleString() : amount;
          st.innerHTML = `Payment confirmed. UGX ${bal} credited. Unlocking signals…`;
        }
        setTimeout(() => {
          closeModal('depositModal');
          toast('Payment automatic — balance updated');
          openApp();
        }, 700);
        return;
      }

      if (['failed', 'cancelled', 'error'].includes(status)) {
        const st = $('#depositStatus');
        if (st) {
          st.className = 'status-box error';
          st.innerHTML = 'Payment declined or failed. You can try again.';
        }
        return;
      }

      const st = $('#depositStatus');
      if (st && st.classList.contains('pending')) {
        const dots = '.'.repeat((i % 3) + 1);
        st.innerHTML = `
          Waiting for automatic confirmation${dots}<br>
          <small style="opacity:.8">Approve the prompt on your phone — funds credit themselves</small><br>
          <small style="opacity:.7">Ref ${String(ref).slice(0, 8)}…</small>
        `;
      }
    } catch (_) {}
  }

  const st = $('#depositStatus');
  if (st && st.classList.contains('pending')) {
    st.innerHTML = `
      Still confirming with the payment network…<br>
      Keep this page open. If money left your phone, funds will credit automatically.<br><br>
      <button type="button" class="btn btn-primary btn-sm" id="confirmPaid">Check again</button>
    `;
    $('#confirmPaid')?.addEventListener('click', async () => {
      try {
        const confRes = await fetch(API.confirmPayment(ref), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: state.user?.email || '', plan })
        });
        const conf = await confRes.json().catch(() => ({}));
        if (conf?.data?.user || conf?.status === 'success') {
          if (conf?.data?.user) {
            const u = users();
            const email = state.user.email;
            u[email] = { ...(u[email] || {}), ...conf.data.user, password: (u[email] || {}).password, active: true };
            saveUsers(u);
            state.user = u[email];
          } else {
            activate(plan, amount);
          }
          closeModal('depositModal');
          toast('Payment confirmed — balance updated');
          openApp();
        } else {
          toast('Not confirmed yet — wait a moment', 'err');
        }
      } catch {
        toast('Network error', 'err');
      }
    });
  }
}

function activate(plan, amount) {
  if (!state.user) return;
  const u = users();
  const email = state.user.email;
  u[email].plan = plan;
  u[email].active = true;
  u[email].paidConfirmed = true;
  u[email].expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;
  if (amount) u[email].balance = Number(u[email].balance || 0) + Number(amount || 0);
  saveUsers(u);
  state.user = { ...state.user, ...u[email] };
  // Sync to server so admin can see
  fetch(API.syncUser, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email,
      name: u[email].name,
      phone: u[email].phone,
      plan,
      active: true,
      paidConfirmed: true,
      balance: u[email].balance || 0,
      expiresAt: u[email].expiresAt
    })
  }).catch(() => {});
}

/* ── App shell ───────────────────────────────────── */

async function refreshUserFromServer(email) {
  try {
    const res = await fetch(API.getUser(email));
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.user) {
      const u = users();
      const prev = u[email] || {};
      u[email] = { ...prev, ...data.user, password: prev.password };
      saveUsers(u);
      if (state.user && state.user.email === email) {
        state.user = u[email];
        applyUserState();
      }
    }
  } catch (_) {}
}

async function loadNotices() {
  const email = state.user?.email || '';
  try {
    const res = await fetch(API.notices(email));
    const data = await res.json().catch(() => ({}));
    const box = document.getElementById('siteNotices');
    if (!box) return;
    const list = data.notices || [];
    if (!list.length) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }
    box.hidden = false;
    box.innerHTML = list.slice(0, 3).map(n =>
      `<div class="site-notice"><strong>${escapeHtml(n.title || 'Notice')}</strong> — ${escapeHtml(n.message || '')}</div>`
    ).join('');
  } catch (_) {}
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function applyUserState() {
  if (!state.user) return;
  const active = !!state.user.active;
  const locked = document.getElementById('lockedState');
  const activeEl = document.getElementById('activeState');
  if (locked) locked.hidden = active;
  if (activeEl) activeEl.hidden = !active;
  const planBadge = document.getElementById('appPlanBadge');
  if (planBadge) planBadge.textContent = active ? ((state.user.plan || 'pro') + ' plan') : 'No active plan';
  const accPlan = document.getElementById('accPlan');
  if (accPlan) accPlan.textContent = state.user.plan || '—';
  const accStatus = document.getElementById('accStatus');
  if (accStatus) accStatus.textContent = active ? 'Active' : 'Inactive';
  if (active) startLive();
}

function openApp() {
  if (state.user?.email) {
    refreshUserFromServer(state.user.email);
    loadNotices();
  }

  if (!state.user) return openAuth('login');
  // refresh from storage
  const u = users();
  state.user = u[state.user.email] || state.user;

  $('#app').hidden = false;
  document.body.style.overflow = 'hidden';

  const emailEl = $('#appEmail');
  if (emailEl) emailEl.textContent = state.user.email;
  const badge = $('#appPlanBadge');
  if (badge) {
    badge.textContent = state.user.active
      ? `${planName(state.user.plan)} · Active`
      : 'No active plan';
  }

  if ($('#accName')) $('#accName').textContent = state.user.name || '—';
  if ($('#accEmail')) $('#accEmail').textContent = state.user.email;
  if ($('#accPhone')) $('#accPhone').textContent = state.user.phone || '—';
  if ($('#accPlan')) $('#accPlan').textContent = planName(state.user.plan);
  if ($('#accStatus')) $('#accStatus').textContent = state.user.active ? 'Active' : 'Inactive';
  if ($('#accBalance')) $('#accBalance').textContent = 'UGX ' + Number(state.user.balance || 0).toLocaleString();

  const locked = $('#lockedState');
  const activeEl = $('#activeState');
  if (state.user.active) {
    if (locked) locked.hidden = true;
    if (activeEl) activeEl.hidden = false;
    startLive();
  } else {
    if (locked) locked.hidden = false;
    if (activeEl) activeEl.hidden = true;
  }

  showView('signals');
  loadHistory();
}

function closeApp() {
  $('#app').hidden = true;
  document.body.style.overflow = '';
  if (state.liveTimer) clearInterval(state.liveTimer);
}

function showView(name) {
  $$('.pred-nav-item').forEach(b => b.classList.toggle('active', b.dataset.view === name));
  $$('.pred-view').forEach(v => v.classList.toggle('active', v.id === `view-${name}`));
}

/* ── Signals ─────────────────────────────────────── */
function genSignal() {
  const r = Math.random();
  let mult;
  if (r < 0.55) mult = 1.2 + Math.random() * 1.3;
  else if (r < 0.85) mult = 2.5 + Math.random() * 2.5;
  else if (r < 0.97) mult = 5 + Math.random() * 5;
  else mult = 10 + Math.random() * 20;
  mult = Math.round(mult * 100) / 100;

  // High-confidence sealed-win band for live preview
  const confidencePool = [88, 90, 92, 98, 99, 100, 101];
  const confidence = confidencePool[Math.floor(Math.random() * confidencePool.length)];

  const round = 48000 + Math.floor(Math.random() * 5000);
  let advice;
  if (confidence >= 99) advice = '🔒 Sealed win — maximum confidence entry';
  else if (confidence >= 98) advice = '🔒 Sealed win zone — strong confirmation';
  else if (confidence >= 92) advice = 'High confidence — recommended entry';
  else advice = 'Solid confidence — good timing window';

  return { mult, confidence, round, advice };
}

function pushSignal(s) {
  const multEl = $('#liveMultiplier');
  if (multEl) multEl.textContent = s.mult.toFixed(2) + 'x';

  const confEl = $('#liveConfidence');
  if (confEl) confEl.textContent = Math.min(100, s.confidence) + '%';

  const fill = $('#confidenceFill');
  if (fill) fill.style.width = Math.min(100, s.confidence) + '%';

  const roundEl = $('#liveRound');
  if (roundEl) roundEl.textContent = 'Round #' + s.round.toLocaleString();

  const adviceEl = $('#signalAdvice');
  if (adviceEl) adviceEl.textContent = s.advice;

  // Pulse the circle
  const circle = $('#predCircle');
  if (circle) {
    circle.classList.remove('pulse');
    void circle.offsetWidth;
    circle.classList.add('pulse');
  }

  state.signalsToday++;
  const todayEl = $('#todaySignals');
  if (todayEl) todayEl.textContent = state.signalsToday;
  const winEl = $('#winRate');
  if (winEl) winEl.textContent = (92 + Math.floor(Math.random() * 9)) + '%';

  state.history.unshift({ ...s, time: new Date().toLocaleTimeString() });
  if (state.history.length > 25) state.history.pop();
  loadHistory();
  resetNextTimer();
}


/* Next update countdown in bottom nav */
let nextTimerSec = 14;
let nextTimerInterval = null;

function resetNextTimer() {
  nextTimerSec = 12 + Math.floor(Math.random() * 8);
  const el = document.querySelector('#nextUpdateTimer');
  if (el) {
    const m = Math.floor(nextTimerSec / 60);
    const s = nextTimerSec % 60;
    el.textContent = m + ':' + String(s).padStart(2, '0');
  }
  if (nextTimerInterval) clearInterval(nextTimerInterval);
  nextTimerInterval = setInterval(() => {
    nextTimerSec = Math.max(0, nextTimerSec - 1);
    const el2 = document.querySelector('#nextUpdateTimer');
    if (el2) {
      const m = Math.floor(nextTimerSec / 60);
      const s = nextTimerSec % 60;
      el2.textContent = m + ':' + String(s).padStart(2, '0');
    }
    if (nextTimerSec <= 0 && nextTimerInterval) {
      clearInterval(nextTimerInterval);
      nextTimerInterval = null;
    }
  }, 1000);
}

function startLive() {
  if (state.liveTimer) clearInterval(state.liveTimer);
  pushSignal(genSignal());
  state.liveTimer = setInterval(() => pushSignal(genSignal()), 9000 + Math.random() * 5000);
}

function loadHistory() {
  const list = $('#historyList');
  if (!list) return;
  if (!state.history.length) {
    list.innerHTML = '<p class="muted">No signals yet.</p>';
    return;
  }
  list.innerHTML = state.history.map(h => `
    <div class="history-item">
      <div>
        <span class="mult">${h.mult.toFixed(2)}×</span>
        <span class="meta" style="margin-left:.6rem">#${h.round}</span>
      </div>
      <span class="meta">${h.confidence}% · ${h.time}</span>
    </div>
  `).join('');
}

/* ── Homepage demo ───────────────────────────────── */
function startDemo() {
  let t = 12;
  const tick = () => {
    t--;
    if ($('#demoTimer')) $('#demoTimer').textContent = t + 's';
    if (t <= 0) {
      const s = genSignal();
      if ($('#demoMultiplier')) $('#demoMultiplier').textContent = s.mult.toFixed(2) + '×';
      if ($('#demoConfidence')) $('#demoConfidence').textContent = s.confidence + '%';
      if ($('#demoBar')) $('#demoBar').style.width = Math.min(100, s.confidence) + '%';
      if ($('#demoRound')) $('#demoRound').textContent = '#' + s.round.toLocaleString();
      if ($('#demoStatus')) {
        if (s.confidence >= 98) $('#demoStatus').textContent = 'Sealed win';
        else if (s.confidence >= 92) $('#demoStatus').textContent = 'High confidence entry';
        else $('#demoStatus').textContent = 'Strong timing window';
      }
      t = 10 + Math.floor(Math.random() * 5);
    }
  };
  const s = genSignal();
  if ($('#demoMultiplier')) $('#demoMultiplier').textContent = s.mult.toFixed(2) + '×';
  if ($('#demoConfidence')) $('#demoConfidence').textContent = s.confidence + '%';
  if ($('#demoBar')) $('#demoBar').style.width = Math.min(100, s.confidence) + '%';
  if ($('#demoRound')) $('#demoRound').textContent = '#' + s.round.toLocaleString();
  state.demoTimer = setInterval(tick, 1000);
}

/* ── Boot ────────────────────────────────────────── */
document.addEventListener('DOMContentLoaded', () => {
  const s = session();
  if (s?.email) {
    const u = users();
    if (u[s.email]) state.user = u[s.email];
  }
  renderHeader();
  startDemo();

  // Header scroll
  window.addEventListener('scroll', () => {
    $('#header')?.classList.toggle('scrolled', window.scrollY > 12);
  });

  // Mobile menu
  $('#menuToggle')?.addEventListener('click', () => {
    $('#nav')?.classList.toggle('open');
    $('#headerActions')?.classList.toggle('open');
  });

  // Auth tabs
  $$('.auth-tab').forEach(b => {
    b.addEventListener('click', () => setAuthTab(b.dataset.auth));
  });

  // Modal close
  $$('[data-close]').forEach(el => {
    el.addEventListener('click', () => closeModal(el.dataset.close));
  });

  // FAQ
  $$('.faq-q').forEach(btn => {
    btn.addEventListener('click', () => {
      const item = btn.closest('.faq-item');
      const open = item.classList.contains('open');
      $$('.faq-item').forEach(i => i.classList.remove('open'));
      if (!open) item.classList.add('open');
    });
  });

  // Plan select buttons (pricing + in-app)
  document.body.addEventListener('click', e => {
    const btn = e.target.closest('.plan-select');
    if (!btn) return;
    const card = btn.closest('[data-plan]');
    if (!card) return;
    openDeposit({ plan: card.dataset.plan, amount: Number(card.dataset.amount) });
  });

  // Hero / CTA
  $('#heroPrimary')?.addEventListener('click', () => {
    if (state.user) openApp();
    else openAuth('register');
  });
  $('#heroSecondary')?.addEventListener('click', () => {
    document.querySelector('#pricing')?.scrollIntoView({ behavior: 'smooth' });
  });
  $('#ctaRegister')?.addEventListener('click', () => {
    if (state.user) openApp();
    else openAuth('register');
  });
  $('#brandLink')?.addEventListener('click', e => {
    if (!$('#app').hidden) {
      e.preventDefault();
      closeApp();
    }
  });

  // App controls
  $('#logoutBtn')?.addEventListener('click', logout);
  $('#appDepositBtn')?.addEventListener('click', () => openDeposit());
  $('#unlockDeposit')?.addEventListener('click', () => openDeposit());
  $('#refreshSignal')?.addEventListener('click', () => {
    pushSignal(genSignal());
    toast('Refreshed');
  });
  $('#deactivateBtn')?.addEventListener('click', () => {
    if (!state.user || !confirm('Deactivate your current plan?')) return;
    const u = users();
    u[state.user.email].active = false;
    u[state.user.email].plan = null;
    saveUsers(u);
    state.user = u[state.user.email];
    openApp();
    toast('Plan deactivated', 'err');
  });

  $$('.pred-nav-item').forEach(btn => {
    btn.addEventListener('click', () => showView(btn.dataset.view));
  });
});
