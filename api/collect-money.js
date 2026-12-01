const { marzRequest, formatPhone, savePayment, callbackUrlFromReq, json, crypto } = require('../lib/marz');

module.exports = async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    return res.end();
  }
  if (req.method !== 'POST') return json(res, 405, { status: 'error', message: 'Method not allowed' });

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const phone = formatPhone(body.phone);
    const amount = Number(body.amount);
    const plan = body.plan || 'pro';
    const email = (body.email || '').toLowerCase().trim();

    if (!/^\+256[0-9]{9}$/.test(phone)) {
      return json(res, 400, {
        status: 'error',
        message: 'Invalid phone. Use +2567XXXXXXXX (MTN or Airtel Uganda).'
      });
    }
    if (!amount || amount < 500) {
      return json(res, 400, { status: 'error', message: 'Amount must be at least UGX 500.' });
    }

    const reference = crypto.randomUUID();
    const cb = callbackUrlFromReq(req);

    savePayment(reference, {
      reference,
      status: 'pending',
      plan,
      amount,
      phone,
      email: email || null,
      createdAt: Date.now(),
      source: 'collect'
    });

    const result = await marzRequest('POST', '/collect-money', {
      amount,
      phone_number: phone,
      country: 'UG',
      reference,
      description: body.description || `AviaSignals ${plan} deposit`,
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

    return json(res, result.status || 200, {
      ...result.data,
      reference,
      callback_url: cb
    });
  } catch (err) {
    console.error(err);
    return json(res, 500, {
      status: 'error',
      message: 'Could not reach payment provider. Try again.'
    });
  }
};
