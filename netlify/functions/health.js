const MODEL = '@cf/zai-org/glm-4.7-flash';

const json = (statusCode, body) => ({
  statusCode,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  body: JSON.stringify(body)
});

exports.handler = async event => {
  if (event.httpMethod !== 'GET') return json(405, { error: 'Method not allowed' });
  const accountId = String(process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const tokenPresent = Boolean(String(process.env.CLOUDFLARE_API_TOKEN || '').trim());
  const configured = Boolean(accountId && tokenPresent && /^[a-f0-9]{32}$/i.test(accountId));
  const enabled = process.env.CLOUDFLARE_AI_ENABLED === 'true';
  const ready = configured && enabled;
  return json(200, {
    ok: true,
    provider: 'Cloudflare Workers AI',
    model: MODEL,
    configured,
    enabled,
    quota: null,
    features: { chat: ready, coder: ready, writer: ready, study: ready, voiceInput: true }
  });
};
