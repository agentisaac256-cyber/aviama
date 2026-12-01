const { marzRequest, json } = require('../lib/marz');

module.exports = async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Origin', '*');
    return res.end();
  }
  if (req.method !== 'GET') return json(res, 405, { status: 'error', message: 'Method not allowed' });

  try {
    const result = await marzRequest('GET', '/balance');
    return json(res, result.status || 200, result.data);
  } catch (err) {
    return json(res, 500, { status: 'error', message: 'Balance check failed' });
  }
};
