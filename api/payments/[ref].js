const { getPayment, json } = require('../../lib/marz');

module.exports = async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Origin', '*');
    return res.end();
  }
  if (req.method !== 'GET') return json(res, 405, { status: 'error', message: 'Method not allowed' });

  const ref = req.query.ref;
  if (!ref) return json(res, 400, { status: 'error', message: 'Missing reference' });

  const payment = getPayment(ref);
  if (!payment) {
    return json(res, 404, { status: 'error', message: 'Payment not found', reference: ref });
  }

  return json(res, 200, {
    status: 'success',
    data: {
      reference: payment.reference,
      status: payment.status,
      plan: payment.plan,
      amount: payment.amount,
      phone: payment.phone,
      email: payment.email,
      event_type: payment.event_type || null,
      completedAt: payment.completedAt || null,
      provider_transaction_id: payment.provider_transaction_id || null
    }
  });
};
