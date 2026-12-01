/**
 * Shared MarzPay helpers (used by server.js and Vercel /api routes)
 */

const https = require('https');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MARZ_AUTH =
  process.env.MARZPAY_AUTH ||
  'Basic bWFyel8zM1hnVm1EVkIwa2RoMUhhOkowbzhQWXg0c0lrOERCVHpqUmd2RDJ5UXB0TGNsVzFW';
const MARZ_HOST = 'wallet.wearemarz.com';
const WEBHOOK_SECRET = process.env.MARZPAY_WEBHOOK_SECRET || '';

// On Vercel use /tmp; locally/Render use project data/
const IS_SERVERLESS = !!(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const DATA_DIR = IS_SERVERLESS ? '/tmp/aviasignals-data' : path.join(process.cwd(), 'data');
const PAYMENTS_FILE = path.join(DATA_DIR, 'payments.json');

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(PAYMENTS_FILE)) fs.writeFileSync(PAYMENTS_FILE, '{}', 'utf8');
}

function loadPayments() {
  ensureDataDir();
  try {
    return JSON.parse(fs.readFileSync(PAYMENTS_FILE, 'utf8') || '{}');
  } catch {
    return {};
  }
}

function savePayments(map) {
  ensureDataDir();
  fs.writeFileSync(PAYMENTS_FILE, JSON.stringify(map, null, 2), 'utf8');
}

function savePayment(reference, record) {
  const map = loadPayments();
  map[reference] = { ...(map[reference] || {}), ...record, updatedAt: Date.now() };
  savePayments(map);
  return map[reference];
}

function getPayment(reference) {
  return loadPayments()[reference] || null;
}

function formatPhone(phone) {
  phone = String(phone || '').replace(/\s+/g, '');
  if (/^0[67]/.test(phone)) phone = '+256' + phone.slice(1);
  if (/^256/.test(phone) && !phone.startsWith('+')) phone = '+' + phone;
  return phone;
}

function marzRequest(method, apiPath, body) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const opts = {
      hostname: MARZ_HOST,
      path: `/api/v1${apiPath}`,
      method,
      headers: {
        Authorization: MARZ_AUTH,
        Accept: 'application/json',
        ...(payload
          ? {
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(payload)
            }
          : {})
      }
    };

    const req = https.request(opts, (up) => {
      const chunks = [];
      up.on('data', (c) => chunks.push(c));
      up.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = {};
        try {
          json = JSON.parse(text);
        } catch {}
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

  const expected = crypto
    .createHmac('sha256', WEBHOOK_SECRET)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');

  const match = String(signatureHeader).match(/v1=([a-f0-9]+)/i);
  const received = match ? match[1] : '';
  if (!received || received.length !== expected.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(received, 'utf8'), Buffer.from(expected, 'utf8'));
  } catch {
    return false;
  }
}

function callbackUrlFromReq(req) {
  const publicUrl = (process.env.PUBLIC_URL || '').replace(/\/$/, '');
  if (publicUrl) return `${publicUrl}/api/webhooks/marzpay`;

  const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000';
  const proto = req.headers['x-forwarded-proto'] || 'https';
  return `${proto}://${host}/api/webhooks/marzpay`;
}

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-MarzPay-Timestamp, X-MarzPay-Signature');
  res.end(JSON.stringify(body));
}

module.exports = {
  marzRequest,
  formatPhone,
  savePayment,
  getPayment,
  verifyWebhookSignature,
  callbackUrlFromReq,
  json,
  crypto
};
