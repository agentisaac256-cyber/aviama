const { marzRequest, savePayment, json } = require('../../lib/marz');

module.exports = async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Origin', '*');
    return res.end();
  }
  if (req.method !== 'GET') return json(res, 405, { status: 'error', message: 'Method not allowed' });

  const ref = req.query.ref;
  if (!ref) return json(res, 400, { status: 'error', message: 'Missing reference' });

  try {
    const result = await marzRequest('GET', `/transactions/${encodeURIComponent(ref)}`);
    const st =
      result.data?.data?.transaction?.status ||
      result.data?.data?.status ||
      result.data?.status;

    if (st && ['completed', 'success', 'failed', 'cancelled', 'sandbox'].includes(st)) {
      const normalized = st === 'success' || st === 'sandbox' ? 'completed' : st;
      savePayment(ref, { status: normalized, lastPolled: Date.now() });
    }

    return json(res, result.status || 200, result.data);
  } catch (err) {
    console.error(err);
    return json(res, 500, { status: 'error', message: 'Could not check payment status.' });
  }
};
