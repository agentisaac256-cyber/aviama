/**
 * AviaSignals — Node server
 * Static site + MarzPay proxy + webhooks + user store + admin API
 *
 * Run:  node server.js
 * Admin: email aviatorpredicta@gmail.com (or phone 0779019391) / password Ug2530050
 */

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const PAYMENTS_FILE = path.join(DATA_DIR, 'payments.json');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const NOTICES_FILE = path.join(DATA_DIR, 'notices.json');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');

const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/$/, '');
const WEBHOOK_SECRET = process.env.MARZPAY_WEBHOOK_SECRET || '';
const MARZ_AUTH =
  process.env.MARZPAY_AUTH ||
  'Basic bWFyel8zM1hnVm1EVkIwa2RoMUhhOkowbzhQWXg0c0lrOERCVHpqUmd2RDJ5UXB0TGNsVzFW';
const MARZ_HOST = 'wallet.wearemarz.com';

const ADMIN_PHONE = '0779019391';
const ADMIN_PHONE_NORM = '+256779019391';
const ADMIN_EMAIL = 'aviatorpredicta@gmail.com';
const ADMIN_PASSWORD = 'Ug2530050';
const SUPPORT_EMAIL = 'aviatorpredicta@gmail.com';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

function ensureData() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  for (const f of [PAYMENTS_FILE, USERS_FILE, NOTICES_FILE, SESSIONS_FILE]) {
    if (!fs.existsSync(f)) {
      const empty = f === NOTICES_FILE ? '[]' : '{}';
      fs.writeFileSync(f, empty, 'utf8');
    }
  }
}

function readJSON(file, fallback) {
  ensureData();
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8') || JSON.stringify(fallback));
  } catch {
    return fallback;
  }
}

function writeJSON(file, data) {
  ensureData();
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

function loadUsers() { return readJSON(USERS_FILE, {}); }
function saveUsers(u) { writeJSON(USERS_FILE, u); }
function loadPayments() { return readJSON(PAYMENTS_FILE, {}); }
function savePayments(m) { writeJSON(PAYMENTS_FILE, m); }
function savePayment(ref, record) {
  const map = loadPayments();
  map[ref] = { ...(map[ref] || {}), ...record, updatedAt: Date.now() };
  savePayments(map);
  return map[ref];
}
function getPayment(ref) { return loadPayments()[ref] || null; }
function loadNotices() { return readJSON(NOTICES_FILE, []); }
function saveNotices(n) { writeJSON(NOTICES_FILE, n); }
function loadSessions() { return readJSON(SESSIONS_FILE, {}); }
function saveSessions(s) { writeJSON(SESSIONS_FILE, s); }

function send(res, status, body, headers = {}) {
  const data = Buffer.isBuffer(body) ? body : (typeof body === 'string' ? body : JSON.stringify(body));
  res.writeHead(status, {
    'Content-Type': headers['Content-Type'] || 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Token, X-MarzPay-Timestamp, X-MarzPay-Signature',
    ...headers
  });
  res.end(data);
}

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function formatPhone(phone) {
  phone = String(phone || '').replace(/\s+/g, '');
  if (/^0[67]/.test(phone)) phone = '+256' + phone.slice(1);
  if (/^256/.test(phone) && !phone.startsWith('+')) phone = '+' + phone;
  return phone;
}

function callbackUrl(req) {
  if (PUBLIC_URL) return PUBLIC_URL + '/api/webhooks/marzpay';
  const host = req.headers['x-forwarded-host'] || req.headers.host || ('localhost:' + PORT);
  const proto = req.headers['x-forwarded-proto'] || 'http';
  return proto + '://' + host + '/api/webhooks/marzpay';
}

function token() { return crypto.randomBytes(24).toString('hex'); }

function getAdminToken(req) {
  return req.headers['x-admin-token'] || (req.headers.authorization || '').replace(/^Bearer\s+/i, '') || '';
}

function requireAdmin(req, res) {
  const t = getAdminToken(req);
  const sessions = loadSessions();
  if (!t || !sessions[t] || sessions[t].role !== 'admin') {
    send(res, 401, { status: 'error', message: 'Admin login required' });
    return null;
  }
  return sessions[t];
}

function publicUser(u) {
  if (!u) return null;
  return {
    email: u.email,
    name: u.name,
    phone: u.phone,
    plan: u.plan || null,
    active: !!u.active,
    balance: Number(u.balance || 0),
    paidConfirmed: !!u.paidConfirmed,
    expiresAt: u.expiresAt || null,
    createdAt: u.createdAt || null,
    notes: u.notes || ''
  };
}

function marzRequest(method, apiPath, body) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const opts = {
      hostname: MARZ_HOST,
      path: '/api/v1' + apiPath,
      method,
      headers: {
        Authorization: MARZ_AUTH,
        Accept: 'application/json',
        ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {})
      }
    };
    const req = https.request(opts, (up) => {
      const chunks = [];
      up.on('data', c => chunks.push(c));
      up.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = {};
        try { json = JSON.parse(text); } catch {}
        resolve({ status: up.statusCode, data: json });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function verifyWebhookSignature(rawBody, headers) {
  if (!WEBHOOK_SECRET) return true;
  const timestamp = headers['x-marzpay-timestamp'] || '';
  const signatureHeader = headers['x-marzpay-signature'] || '';
  if (!timestamp || !signatureHeader) return false;
  const expected = crypto.createHmac('sha256', WEBHOOK_SECRET).update(timestamp + '.' + rawBody).digest('hex');
  const match = String(signatureHeader).match(/v1=([a-f0-9]+)/i);
  const received = match ? match[1] : '';
  if (!received || received.length !== expected.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(received, 'utf8'), Buffer.from(expected, 'utf8'));
  } catch { return false; }
}

async function handleRegister(req, res) {
  const raw = await readRawBody(req);
  let body = {};
  try { body = JSON.parse(raw || '{}'); } catch {}
  const email = String(body.email || '').toLowerCase().trim();
  const name = String(body.name || '').trim();
  const phone = formatPhone(body.phone || '');
  const password = String(body.password || '');
  if (!email || !password || password.length < 4) {
    return send(res, 400, { status: 'error', message: 'Email and password (min 4 chars) required' });
  }
  const users = loadUsers();
  if (users[email]) return send(res, 409, { status: 'error', message: 'Account already exists' });
  users[email] = {
    email, name: name || email.split('@')[0], phone: phone || null, password,
    plan: null, active: false, balance: 0, paidConfirmed: false,
    expiresAt: null, createdAt: Date.now(), notes: ''
  };
  saveUsers(users);
  return send(res, 201, { status: 'success', user: publicUser(users[email]) });
}

async function handleLogin(req, res) {
  const raw = await readRawBody(req);
  let body = {};
  try { body = JSON.parse(raw || '{}'); } catch {}
  const email = String(body.email || '').toLowerCase().trim();
  const password = String(body.password || '');
  const users = loadUsers();
  const u = users[email];
  if (!u || u.password !== password) {
    return send(res, 401, { status: 'error', message: 'Invalid email or password' });
  }
  return send(res, 200, { status: 'success', user: publicUser(u) });
}

async function handleGetUser(req, res, email) {
  const users = loadUsers();
  const u = users[String(email).toLowerCase()];
  if (!u) return send(res, 404, { status: 'error', message: 'User not found' });
  return send(res, 200, { status: 'success', user: publicUser(u) });
}

async function handleSyncUser(req, res) {
  const raw = await readRawBody(req);
  let body = {};
  try { body = JSON.parse(raw || '{}'); } catch {}
  const email = String(body.email || '').toLowerCase().trim();
  if (!email) return send(res, 400, { status: 'error', message: 'Email required' });
  const users = loadUsers();
  if (!users[email]) {
    users[email] = {
      email, name: body.name || email.split('@')[0], phone: formatPhone(body.phone || '') || null,
      password: body.password || '', plan: null, active: false, balance: 0,
      paidConfirmed: false, expiresAt: null, createdAt: Date.now(), notes: ''
    };
  }
  if (body.plan) users[email].plan = body.plan;
  if (typeof body.active === 'boolean') users[email].active = body.active;
  if (body.phone) users[email].phone = formatPhone(body.phone);
  if (body.name) users[email].name = body.name;
  if (body.expiresAt) users[email].expiresAt = body.expiresAt;
  if (typeof body.balance === 'number') users[email].balance = body.balance;
  if (typeof body.paidConfirmed === 'boolean') users[email].paidConfirmed = body.paidConfirmed;
  saveUsers(users);
  return send(res, 200, { status: 'success', user: publicUser(users[email]) });
}

async function handleAdminLogin(req, res) {
  const raw = await readRawBody(req);
  let body = {};
  try { body = JSON.parse(raw || '{}'); } catch {}
  const phone = String(body.phone || body.number || '').replace(/\s+/g, '');
  const email = String(body.email || '').toLowerCase().trim();
  const password = String(body.password || '');
  const phoneOk =
    phone === ADMIN_PHONE || phone === ADMIN_PHONE_NORM ||
    formatPhone(phone) === ADMIN_PHONE_NORM || phone === '256779019391';
  const emailOk = email === ADMIN_EMAIL;
  if ((!phoneOk && !emailOk) || password !== ADMIN_PASSWORD) {
    return send(res, 401, { status: 'error', message: 'Invalid admin credentials' });
  }
  const t = token();
  const sessions = loadSessions();
  sessions[t] = { role: 'admin', phone: ADMIN_PHONE, email: ADMIN_EMAIL, createdAt: Date.now() };
  saveSessions(sessions);
  return send(res, 200, {
    status: 'success', token: t,
    admin: { phone: ADMIN_PHONE, email: ADMIN_EMAIL, supportEmail: SUPPORT_EMAIL }
  });
}

function handleAdminUsers(req, res) {
  if (!requireAdmin(req, res)) return;
  const list = Object.values(loadUsers()).map(publicUser)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  return send(res, 200, { status: 'success', users: list, total: list.length });
}

async function handleAdminUpdateUser(req, res, emailKey) {
  if (!requireAdmin(req, res)) return;
  const raw = await readRawBody(req);
  let body = {};
  try { body = JSON.parse(raw || '{}'); } catch {}
  const email = String(emailKey || body.email || '').toLowerCase().trim();
  const users = loadUsers();
  if (!users[email]) return send(res, 404, { status: 'error', message: 'User not found' });
  const u = users[email];
  if (body.name != null) u.name = String(body.name);
  if (body.phone != null) u.phone = formatPhone(body.phone) || u.phone;
  if (body.plan != null) u.plan = body.plan;
  if (typeof body.active === 'boolean') u.active = body.active;
  if (typeof body.paidConfirmed === 'boolean') {
    u.paidConfirmed = body.paidConfirmed;
    if (body.paidConfirmed) {
      u.active = true;
      if (!u.plan) u.plan = body.plan || 'pro';
      if (!u.expiresAt) u.expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;
    }
  }
  if (typeof body.balance === 'number') u.balance = body.balance;
  if (typeof body.addFunds === 'number') u.balance = Number(u.balance || 0) + body.addFunds;
  if (body.expiresAt != null) u.expiresAt = body.expiresAt;
  if (body.notes != null) u.notes = String(body.notes);
  if (body.password != null && String(body.password).length >= 4) u.password = String(body.password);
  u.updatedAt = Date.now();
  users[email] = u;
  saveUsers(users);
  return send(res, 200, { status: 'success', user: publicUser(u) });
}

async function handleAdminDeleteUser(req, res, emailKey) {
  if (!requireAdmin(req, res)) return;
  const email = String(emailKey || '').toLowerCase().trim();
  const users = loadUsers();
  if (!users[email]) return send(res, 404, { status: 'error', message: 'User not found' });
  delete users[email];
  saveUsers(users);
  return send(res, 200, { status: 'success', message: 'User deleted' });
}

async function handleAdminNotice(req, res) {
  if (!requireAdmin(req, res)) return;
  const raw = await readRawBody(req);
  let body = {};
  try { body = JSON.parse(raw || '{}'); } catch {}
  const title = String(body.title || 'Notice').trim();
  const message = String(body.message || '').trim();
  if (!message) return send(res, 400, { status: 'error', message: 'Message required' });
  const notices = loadNotices();
  const notice = {
    id: crypto.randomUUID(), title, message,
    target: body.target || 'all',
    email: body.email ? String(body.email).toLowerCase() : null,
    createdAt: Date.now(), active: true
  };
  notices.unshift(notice);
  saveNotices(notices.slice(0, 100));
  return send(res, 201, { status: 'success', notice });
}

function handleAdminNotices(req, res) {
  if (!requireAdmin(req, res)) return;
  return send(res, 200, { status: 'success', notices: loadNotices() });
}

function handlePublicNotices(req, res) {
  const email = String(new URL(req.url, 'http://x').searchParams.get('email') || '').toLowerCase().trim();
  const notices = loadNotices().filter(n => {
    if (!n.active) return false;
    if (n.target === 'all') return true;
    if (n.email && email && n.email === email) return true;
    return false;
  });
  return send(res, 200, { status: 'success', notices });
}

function handleAdminStats(req, res) {
  if (!requireAdmin(req, res)) return;
  const users = Object.values(loadUsers());
  const payments = Object.values(loadPayments());
  return send(res, 200, {
    status: 'success',
    stats: {
      totalUsers: users.length,
      activeUsers: users.filter(u => u.active).length,
      confirmedPaid: users.filter(u => u.paidConfirmed).length,
      totalBalance: users.reduce((s, u) => s + Number(u.balance || 0), 0),
      payments: payments.length,
      completedPayments: payments.filter(p => p.status === 'completed').length,
      supportEmail: SUPPORT_EMAIL
    }
  });
}

function handleAdminPayments(req, res) {
  if (!requireAdmin(req, res)) return;
  const list = Object.values(loadPayments()).sort(
    (a, b) => (b.createdAt || b.updatedAt || 0) - (a.createdAt || a.updatedAt || 0)
  );
  return send(res, 200, { status: 'success', payments: list });
}


/** Credit a completed payment to the user once (idempotent). */
function creditPaymentToUser(ref) {
  const payment = getPayment(ref);
  if (!payment) return { ok: false, message: 'Payment not found' };
  if (payment.status !== 'completed' && payment.status !== 'success' && payment.status !== 'sandbox') {
    return { ok: false, message: 'Payment not completed', payment };
  }
  if (payment.credited) {
    const users = loadUsers();
    const email = payment.email ? String(payment.email).toLowerCase() : null;
    return {
      ok: true,
      alreadyCredited: true,
      payment,
      user: email && users[email] ? publicUser(users[email]) : null
    };
  }

  const email = payment.email ? String(payment.email).toLowerCase() : null;
  if (!email || email === 'anonymous') {
    savePayment(ref, { credited: true, creditSkipped: 'no_email' });
    return { ok: true, payment, user: null, message: 'No user email on payment' };
  }

  const users = loadUsers();
  if (!users[email]) {
    users[email] = {
      email,
      name: email.split('@')[0],
      phone: payment.phone || null,
      password: '',
      plan: null,
      active: false,
      balance: 0,
      paidConfirmed: false,
      expiresAt: null,
      createdAt: Date.now(),
      notes: ''
    };
  }

  const amount = Number(payment.amount || 0);
  const plan = payment.plan || users[email].plan || 'pro';
  users[email].active = true;
  users[email].paidConfirmed = true;
  users[email].plan = plan;
  users[email].expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;
  users[email].balance = Number(users[email].balance || 0) + amount;
  if (payment.phone) users[email].phone = payment.phone;
  saveUsers(users);

  savePayment(ref, {
    credited: true,
    creditedAt: Date.now(),
    creditedAmount: amount,
    creditedEmail: email
  });

  return { ok: true, payment: getPayment(ref), user: publicUser(users[email]), creditedAmount: amount };
}

async function handleCollect(req, res) {
  const raw = await readRawBody(req);
  let body = {};
  try { body = JSON.parse(raw || '{}'); } catch {}
  const phone = formatPhone(body.phone);
  const amount = Number(body.amount);
  const plan = body.plan || 'pro';
  const email = (body.email || '').toLowerCase().trim();
  if (!/^\+256[0-9]{9}$/.test(phone)) {
    return send(res, 400, { status: 'error', message: 'Invalid phone. Use +2567XXXXXXXX (MTN or Airtel Uganda).' });
  }
  if (!amount || amount < 500) {
    return send(res, 400, { status: 'error', message: 'Amount must be at least UGX 500.' });
  }
  const reference = crypto.randomUUID();
  const cb = callbackUrl(req);
  savePayment(reference, {
    reference, status: 'pending', plan, amount, phone,
    email: email || null, createdAt: Date.now(), source: 'collect'
  });
  try {
    const result = await marzRequest('POST', '/collect-money', {
      amount, phone_number: phone, country: 'UG', reference,
      description: body.description || ('AviaSignals ' + plan + ' deposit'),
      callback_url: cb,
      metadata: [{ plan }, { email: email || 'anonymous', isPII: true }, { reference }]
    });
    const upstreamStatus =
      result.data?.data?.transaction?.status ||
      result.data?.status ||
      (result.status >= 200 && result.status < 300 ? 'processing' : 'error');
    savePayment(reference, {
      status: upstreamStatus === 'success' ? 'processing' : upstreamStatus,
      marzResponse: { httpStatus: result.status, message: result.data?.message }
    });
    return send(res, result.status || 200, { ...result.data, reference, callback_url: cb });
  } catch (err) {
    console.error('MarzPay collect error:', err.message);
    savePayment(reference, { status: 'error', error: err.message });
    return send(res, 500, { status: 'error', message: 'Could not reach payment provider. Try again.', reference });
  }
}

async function handleTransaction(req, res, ref) {
  try {
    const result = await marzRequest('GET', '/transactions/' + encodeURIComponent(ref));
    const st = result.data?.data?.transaction?.status || result.data?.data?.status || result.data?.status;
    if (st && ['completed', 'success', 'failed', 'cancelled', 'sandbox'].includes(st)) {
      const normalized = (st === 'success' || st === 'sandbox') ? 'completed' : st;
      savePayment(ref, { status: normalized, lastPolled: Date.now() });
      if (normalized === 'completed') creditPaymentToUser(ref);
    }
    return send(res, result.status || 200, result.data);
  } catch (err) {
    return send(res, 500, { status: 'error', message: 'Could not check payment status.' });
  }
}

function handlePaymentStatus(req, res, ref) {
  const payment = getPayment(ref);
  if (!payment) return send(res, 404, { status: 'error', message: 'Payment not found', reference: ref });
  return send(res, 200, {
    status: 'success',
    data: {
      reference: payment.reference, status: payment.status, plan: payment.plan,
      amount: payment.amount, phone: payment.phone, email: payment.email,
      event_type: payment.event_type || null, completedAt: payment.completedAt || null,
      provider_transaction_id: payment.provider_transaction_id || null
    }
  });
}

async function handleWebhook(req, res) {
  const rawBody = await readRawBody(req);
  if (!verifyWebhookSignature(rawBody, req.headers)) {
    return send(res, 401, { status: 'error', message: 'Invalid signature' });
  }
  let payload = {};
  try { payload = JSON.parse(rawBody || '{}'); } catch {
    return send(res, 400, { status: 'error', message: 'Invalid JSON' });
  }
  const eventType = payload.event_type || '';
  const tx = payload.transaction || {};
  const collection = payload.collection || {};
  const reference = tx.reference || payload.reference;
  if (!reference) return send(res, 200, { status: 'ok', message: 'No reference; ignored' });

  let status = tx.status || 'unknown';
  if (eventType === 'collection.completed') status = 'completed';
  if (eventType === 'collection.failed') status = 'failed';
  if (eventType === 'collection.cancelled') status = 'cancelled';

  let planFromMeta = null, emailFromMeta = null;
  if (Array.isArray(payload.metadata)) {
    for (const item of payload.metadata) {
      if (item && typeof item === 'object') {
        if (item.plan) planFromMeta = item.plan;
        if (item.email) emailFromMeta = item.email;
      }
    }
  }
  const existing = getPayment(reference) || {};
  const email = emailFromMeta || existing.email || null;
  const plan = planFromMeta || existing.plan || 'pro';
  const amount = (tx.amount && tx.amount.raw) || existing.amount || 0;

  savePayment(reference, {
    status, event_type: eventType, plan, amount,
    phone: collection.phone_number || tx.phone_number || existing.phone || null,
    email, provider: collection.provider || tx.provider || null,
    provider_transaction_id: collection.provider_transaction_id || null,
    completedAt: status === 'completed' ? Date.now() : (existing.completedAt || null)
  });

  if (status === 'completed') {
    creditPaymentToUser(reference);
  }
  return send(res, 200, { status: 'ok', received: eventType, reference });
}


async function handlePaymentConfirm(req, res, ref) {
  // Re-check upstream status, then credit once
  try {
    const result = await marzRequest('GET', '/transactions/' + encodeURIComponent(ref));
    const st = result.data?.data?.transaction?.status || result.data?.data?.status || result.data?.status;
    if (st && ['completed', 'success', 'sandbox'].includes(st)) {
      savePayment(ref, { status: 'completed', lastPolled: Date.now() });
    }
  } catch (_) {
    // continue with local status
  }

  let payment = getPayment(ref);
  if (!payment) {
    return send(res, 404, { status: 'error', message: 'Payment not found' });
  }

  // Allow body to attach email if missing
  if (req.method === 'POST') {
    try {
      const raw = await readRawBody(req);
      const body = JSON.parse(raw || '{}');
      if (body.email && !payment.email) {
        savePayment(ref, { email: String(body.email).toLowerCase().trim() });
        payment = getPayment(ref);
      }
      if (body.plan && !payment.plan) {
        savePayment(ref, { plan: body.plan });
        payment = getPayment(ref);
      }
    } catch (_) {}
  }

  if (payment.status !== 'completed' && payment.status !== 'success' && payment.status !== 'sandbox') {
    return send(res, 200, {
      status: 'pending',
      message: 'Payment not completed yet',
      data: { reference: ref, status: payment.status }
    });
  }

  const credited = creditPaymentToUser(ref);
  return send(res, 200, {
    status: 'success',
    message: credited.alreadyCredited ? 'Already credited' : 'Payment credited',
    data: {
      reference: ref,
      status: 'completed',
      credited: true,
      amount: credited.creditedAmount || payment.amount,
      user: credited.user
    }
  });
}

function serveStatic(req, res, pathname) {
  let filePath = path.join(ROOT, pathname === '/' ? 'index.html' : pathname);
  if (pathname === '/admin' || pathname === '/admin/') filePath = path.join(ROOT, 'admin.html');
  if (!filePath.startsWith(ROOT)) return send(res, 403, { status: 'error', message: 'Forbidden' });
  fs.readFile(filePath, (err, data) => {
    if (err) {
      if (pathname.startsWith('/admin')) {
        return fs.readFile(path.join(ROOT, 'admin.html'), (e2, html) => {
          if (e2) return send(res, 404, { status: 'error', message: 'Not found' });
          send(res, 200, html, { 'Content-Type': 'text/html; charset=utf-8' });
        });
      }
      return fs.readFile(path.join(ROOT, 'index.html'), (e2, html) => {
        if (e2) return send(res, 404, { status: 'error', message: 'Not found' });
        send(res, 200, html, { 'Content-Type': 'text/html; charset=utf-8' });
      });
    }
    const ext = path.extname(filePath).toLowerCase();
    send(res, 200, data, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://' + req.headers.host);
  const pathname = url.pathname;
  if (req.method === 'OPTIONS') return send(res, 204, '');
  try {
    if (req.method === 'POST' && pathname === '/api/register') return await handleRegister(req, res);
    if (req.method === 'POST' && pathname === '/api/login') return await handleLogin(req, res);
    if (req.method === 'POST' && pathname === '/api/users/sync') return await handleSyncUser(req, res);
    if (req.method === 'GET' && pathname.startsWith('/api/users/')) {
      return await handleGetUser(req, res, decodeURIComponent(pathname.replace('/api/users/', '')));
    }
    if (req.method === 'GET' && pathname === '/api/notices') return handlePublicNotices(req, res);
    if (req.method === 'POST' && pathname === '/api/collect-money') return await handleCollect(req, res);
    if (req.method === 'GET' && pathname.startsWith('/api/transactions/')) {
      return await handleTransaction(req, res, pathname.replace('/api/transactions/', ''));
    }
    if (req.method === 'GET' && pathname.startsWith('/api/payments/') && pathname.endsWith('/confirm')) {
      const ref = pathname.replace('/api/payments/', '').replace(/\/confirm$/, '');
      return await handlePaymentConfirm(req, res, ref);
    }
    if (req.method === 'POST' && pathname.startsWith('/api/payments/') && pathname.endsWith('/confirm')) {
      const ref = pathname.replace('/api/payments/', '').replace(/\/confirm$/, '');
      return await handlePaymentConfirm(req, res, ref);
    }
    if (req.method === 'GET' && pathname.startsWith('/api/payments/')) {
      return handlePaymentStatus(req, res, pathname.replace('/api/payments/', ''));
    }
    if (req.method === 'POST' && pathname === '/api/webhooks/marzpay') return await handleWebhook(req, res);
    if (req.method === 'GET' && pathname === '/api/balance') {
      const result = await marzRequest('GET', '/balance');
      return send(res, result.status || 200, result.data);
    }
    if (req.method === 'GET' && pathname === '/api/support') {
      return send(res, 200, { status: 'success', email: SUPPORT_EMAIL, phone: ADMIN_PHONE });
    }
    if (req.method === 'POST' && pathname === '/api/admin/login') return await handleAdminLogin(req, res);
    if (req.method === 'GET' && pathname === '/api/admin/users') return handleAdminUsers(req, res);
    if (req.method === 'GET' && pathname === '/api/admin/stats') return handleAdminStats(req, res);
    if (req.method === 'GET' && pathname === '/api/admin/payments') return handleAdminPayments(req, res);
    if (req.method === 'GET' && pathname === '/api/admin/notices') return handleAdminNotices(req, res);
    if (req.method === 'POST' && pathname === '/api/admin/notices') return await handleAdminNotice(req, res);
    if ((req.method === 'PUT' || req.method === 'PATCH' || req.method === 'POST') && pathname.startsWith('/api/admin/users/')) {
      return await handleAdminUpdateUser(req, res, decodeURIComponent(pathname.replace('/api/admin/users/', '')));
    }
    if (req.method === 'DELETE' && pathname.startsWith('/api/admin/users/')) {
      return await handleAdminDeleteUser(req, res, decodeURIComponent(pathname.replace('/api/admin/users/', '')));
    }
    if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res, pathname);
    return send(res, 405, { status: 'error', message: 'Method not allowed' });
  } catch (err) {
    console.error('Request error:', err);
    return send(res, 500, { status: 'error', message: 'Internal server error' });
  }
});

ensureData();
server.listen(PORT, () => {
  console.log('');
  console.log('  AviaSignals running → http://localhost:' + PORT);
  console.log('  Admin panel         → http://localhost:' + PORT + '/admin');
  console.log('  Support             → ' + SUPPORT_EMAIL);
  console.log('');
});
