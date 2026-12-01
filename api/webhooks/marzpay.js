const { getPayment, savePayment, verifyWebhookSignature, json } = require('../../lib/marz');

module.exports = async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-MarzPay-Timestamp, X-MarzPay-Signature');
    return res.end();
  }
  if (req.method !== 'POST') return json(res, 405, { status: 'error', message: 'Method not allowed' });

  const rawBody =
    typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});

  if (!verifyWebhookSignature(rawBody, req.headers)) {
    return json(res, 401, { status: 'error', message: 'Invalid signature' });
  }

  let payload = {};
  try {
    payload = typeof req.body === 'object' && req.body ? req.body : JSON.parse(rawBody || '{}');
  } catch {
    return json(res, 400, { status: 'error', message: 'Invalid JSON' });
  }

  const eventType = payload.event_type || '';
  const tx = payload.transaction || {};
  const collection = payload.collection || {};
  const reference = tx.reference || payload.reference;

  console.log(`[webhook] ${eventType || 'unknown'} ref=${reference || 'n/a'}`);

  if (!reference) {
    return json(res, 200, { status: 'ok', message: 'No reference; ignored' });
  }

  let status = tx.status || 'unknown';
  if (eventType === 'collection.completed') status = 'completed';
  if (eventType === 'collection.failed') status = 'failed';
  if (eventType === 'collection.cancelled') status = 'cancelled';

  let planFromMeta = null;
  let emailFromMeta = null;
  if (Array.isArray(payload.metadata)) {
    for (const item of payload.metadata) {
      if (item && typeof item === 'object') {
        if (item.plan) planFromMeta = item.plan;
        if (item.email) emailFromMeta = item.email;
      }
    }
  }

  const existing = getPayment(reference) || {};
  savePayment(reference, {
    status,
    event_type: eventType,
    plan: planFromMeta || existing.plan || null,
    amount: (tx.amount && tx.amount.raw) || existing.amount || null,
    phone: collection.phone_number || tx.phone_number || existing.phone || null,
    email: emailFromMeta || existing.email || null,
    provider: collection.provider || tx.provider || null,
    provider_transaction_id: collection.provider_transaction_id || null,
    completedAt: status === 'completed' ? Date.now() : existing.completedAt || null,
    webhookPayload: {
      event_type: eventType,
      status,
      amount: tx.amount,
      charge: tx.charge,
      net_amount: tx.net_amount
    }
  });

  return json(res, 200, { status: 'ok', received: eventType, reference });
};
