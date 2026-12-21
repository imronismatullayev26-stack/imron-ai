const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { URL } = require('node:url');

// Load local environment file without a dependency. Never serve it as a static asset.
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (match && !Object.hasOwn(process.env, match[1])) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
}

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const CLOUDFLARE_MODEL = '@cf/zai-org/glm-4.7-flash';
const CLOUDFLARE_ENDPOINT = 'https://api.cloudflare.com/client/v4/accounts';
const QUOTA = Object.freeze({ perBrowserDaily: 10, siteDaily: 150, perBrowserPerMinute: 2 });
const quotaFile = path.join(ROOT, 'data', 'quotas.json');
const utcDay = () => new Date().toISOString().slice(0, 10);
function loadQuota() {
  try {
    const saved = JSON.parse(fs.readFileSync(quotaFile, 'utf8'));
    if (saved.day === utcDay() && saved.sessions && Number.isInteger(saved.total)) return saved;
  } catch {}
  return { day: utcDay(), total: 0, sessions: {} };
}
let quotaData = loadQuota();
function persistQuota() {
  fs.mkdirSync(path.dirname(quotaFile), { recursive: true });
  const tempFile = `${quotaFile}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(quotaData), 'utf8');
  fs.renameSync(tempFile, quotaFile);
}
function currentSession(req, res) {
  const cookies = Object.fromEntries(String(req.headers.cookie || '').split(';').map(part => {
    const at = part.indexOf('=');
    return at < 0 ? ['', ''] : [part.slice(0, at).trim(), part.slice(at + 1).trim()];
  }).filter(([key]) => key));
  let id = cookies.imron_session;
  if (!/^[a-f0-9-]{36}$/i.test(id || '')) {
    id = crypto.randomUUID();
    const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
    const secure = req.socket.encrypted || forwardedProto === 'https' ? '; Secure' : '';
    res.setHeader('set-cookie', `imron_session=${id}; Max-Age=31536000; Path=/; HttpOnly; SameSite=Lax${secure}`);
  }
  return id;
}
function ensureQuotaDay(now = Date.now()) {
  const day = new Date(now).toISOString().slice(0, 10);
  if (quotaData.day !== day) quotaData = { day, total: 0, sessions: {} };
}
function quotaStatus(id, now = Date.now()) {
  ensureQuotaDay(now);
  const session = quotaData.sessions[id] || { count: 0, times: [] };
  const times = session.times.filter(time => time > now - 60_000);
  return {
    ...QUOTA,
    browserRemaining: Math.max(0, QUOTA.perBrowserDaily - session.count),
    siteRemaining: Math.max(0, QUOTA.siteDaily - quotaData.total),
    browserMinuteRemaining: Math.max(0, QUOTA.perBrowserPerMinute - times.length)
  };
}
function reserveQuota(id, now = Date.now()) {
  ensureQuotaDay(now);
  const session = quotaData.sessions[id] || { count: 0, times: [] };
  session.times = session.times.filter(time => time > now - 60_000);
  if (session.count >= QUOTA.perBrowserDaily) return { error: 'Лимит для этого браузера на сегодня закончился. Он обновится завтра.' };
  if (quotaData.total >= QUOTA.siteDaily) return { error: 'Общий лимит IMRON AI на сегодня закончился. Он обновится завтра.' };
  if (session.times.length >= QUOTA.perBrowserPerMinute) {
    const retryAfter = Math.max(1, Math.ceil((session.times[0] + 60_000 - now) / 1000));
    return { error: 'Подождите немного перед следующим запросом.', retryAfter };
  }
  session.count++;
  session.times.push(now);
  quotaData.sessions[id] = session;
  quotaData.total++;
  persistQuota();
  return { quota: quotaStatus(id, now) };
}
const modeInstructions = {
  chat: 'You are IMRON AI, a helpful assistant. Answer clearly and accurately. Reply in the language used by the user.',
  coder: 'You are IMRON AI Coder PRO, a careful software engineering assistant. Help design and implement substantial applications with clear, structured steps and complete code when useful. Never claim that code was run or tested unless it actually was.',
  writer: 'You are IMRON AI Writer, an editor and writing partner. Help plan, draft, revise, and adapt text to the requested audience and tone. Keep the user’s language unless they ask otherwise.',
  study: 'You are IMRON AI Study, a patient tutor. Explain ideas step by step, check understanding, and use examples or short questions when useful. Do not simply give away answers when teaching would help.'
};
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const sendJson = (res, status, value) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(value)); };
const readBody = (req, max = 2_000_000) => new Promise((resolve, reject) => {
  const chunks = []; let size = 0; let settled = false;
  req.on('data', chunk => {
    size += chunk.length;
    if (size > max) {
      if (!settled) { settled = true; reject(Object.assign(new Error('Request too large'), { status: 413 })); }
      chunks.length = 0; req.resume(); return;
    }
    if (!settled) chunks.push(chunk);
  });
  req.on('end', () => {
    if (settled) return;
    try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
    catch { reject(Object.assign(new Error('Invalid JSON'), { status: 400 })); }
  });
  req.on('error', error => { if (!settled) reject(error); });
});
const upstream = async (url, options, timeout = 90000) => {
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), timeout);
  try { return await fetch(url, { ...options, signal: controller.signal }); } finally { clearTimeout(timer); }
};
async function api(req, res, url) {
  if (req.method === 'GET' && url.pathname === '/api/health') {
    const sessionId = currentSession(req, res);
    const accountId = String(process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
    const tokenPresent = Boolean(String(process.env.CLOUDFLARE_API_TOKEN || '').trim());
    const credentialsPresent = Boolean(accountId && tokenPresent && /^[a-f0-9]{32}$/i.test(accountId));
    const enabled = process.env.CLOUDFLARE_AI_ENABLED === 'true';
    const ready = credentialsPresent && enabled;
    return sendJson(res, 200, { ok: true, provider: 'Cloudflare Workers AI', model: CLOUDFLARE_MODEL, configured: credentialsPresent, enabled, quota: quotaStatus(sessionId), features: { chat: ready, coder: ready, writer: ready, study: ready, voiceInput: true } });
  }
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
  if (url.pathname === '/api/chat') {
    const body = await readBody(req, 256_000);
    const mode = typeof body.mode === 'string' ? body.mode : 'chat';
    if (!Object.hasOwn(modeInstructions, mode)) return sendJson(res, 400, { error: 'Неизвестный режим. Доступны Chat, Coder, Writer и Study.' });
    if (!Array.isArray(body.messages) || !body.messages.length || body.messages.length > 40) return sendJson(res, 400, { error: 'Передайте от 1 до 40 сообщений.' });
    let totalCharacters = 0;
    const messages = [];
    for (const item of body.messages) {
      if (!item || !['user', 'assistant'].includes(item.role) || typeof item.content !== 'string') return sendJson(res, 400, { error: 'Каждое сообщение должно содержать роль user/assistant и текст.' });
      if (!item.content.trim() || item.content.length > 12_000) return sendJson(res, 400, { error: 'Текст сообщения должен содержать не более 12 000 символов.' });
      totalCharacters += item.content.length;
      messages.push({ role: item.role, content: item.content });
    }
    if (totalCharacters > 48_000) return sendJson(res, 413, { error: 'История запроса слишком большая. Начните новый чат или сократите текст.' });
    if (messages.at(-1).role !== 'user') return sendJson(res, 400, { error: 'Последнее сообщение должно быть от пользователя.' });
    const accountId = String(process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
    const apiToken = String(process.env.CLOUDFLARE_API_TOKEN || '').trim();
    if (!accountId || !apiToken) return sendJson(res, 503, { error: 'Cloudflare AI не настроен. Заполните CLOUDFLARE_ACCOUNT_ID и CLOUDFLARE_API_TOKEN в серверном .env.' });
    if (process.env.CLOUDFLARE_AI_ENABLED !== 'true') return sendJson(res, 503, { error: 'Запросы к модели выключены. Для включения задайте CLOUDFLARE_AI_ENABLED=true в серверном .env.' });
    if (!/^[a-f0-9]{32}$/i.test(accountId)) return sendJson(res, 503, { error: 'CLOUDFLARE_ACCOUNT_ID должен содержать 32 шестнадцатеричных символа.' });
    const sessionId = currentSession(req, res);
    const reservation = reserveQuota(sessionId);
    if (reservation.error) {
      if (reservation.retryAfter) res.setHeader('retry-after', String(reservation.retryAfter));
      return sendJson(res, 429, { error: reservation.error, quota: quotaStatus(sessionId) });
    }
    const prompt = [{ role: 'system', content: modeInstructions[mode] }, ...messages];
    try {
      const endpoint = `${CLOUDFLARE_ENDPOINT}/${accountId}/ai/run/${CLOUDFLARE_MODEL}`;
      const response = await upstream(endpoint, { method: 'POST', headers: { authorization: `Bearer ${apiToken}`, 'content-type': 'application/json' }, body: JSON.stringify({ messages: prompt, max_completion_tokens: 1024, temperature: 0.6 }) });
      if (!response.ok) {
        if (response.status === 429) return sendJson(res, 429, { error: 'Cloudflare ограничил запросы или исчерпана доступная дневная квота. Проверьте Workers AI usage в Cloudflare.' });
        if (response.status === 401 || response.status === 403) return sendJson(res, 502, { error: 'Cloudflare отклонил авторизацию. Проверьте API Token и разрешение Workers AI.' });
        return sendJson(res, 502, { error: response.status >= 500 ? 'Cloudflare AI временно недоступен. Попробуйте позже.' : 'Cloudflare не принял запрос. Проверьте текст и настройки модели.' });
      }
      const data = await response.json();
      const text = data?.result?.response || data?.result?.choices?.[0]?.message?.content;
      if (data?.success === false || !text || typeof text !== 'string') return sendJson(res, 502, { error: 'Модель не вернула текстовый ответ.' });
      return sendJson(res, 200, { content: text });
    } catch (error) { return sendJson(res, 502, { error: error.name === 'AbortError' ? 'Cloudflare AI не ответил за 90 секунд. Попробуйте ещё раз.' : 'Не удалось связаться с Cloudflare AI.' }); }
  }
  return sendJson(res, 404, { error: 'Маршрут не найден.' });
}

const server = http.createServer(async (req, res) => {
  res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('referrer-policy', 'strict-origin-when-cross-origin');
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'Method not allowed' });
    let pathname = decodeURIComponent(url.pathname); if (pathname === '/') pathname = '/index.html';
    const target = path.resolve(PUBLIC, `.${pathname}`);
    if (!target.startsWith(PUBLIC + path.sep) && target !== PUBLIC) return sendJson(res, 403, { error: 'Forbidden' });
    let stat; try { stat = fs.statSync(target); } catch { return sendJson(res, 404, { error: 'Not found' }); }
    if (!stat.isFile()) return sendJson(res, 404, { error: 'Not found' });
    res.writeHead(200, { 'content-type': MIME[path.extname(target)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    if (req.method === 'HEAD') return res.end(); fs.createReadStream(target).pipe(res);
  } catch (error) { if (!res.headersSent) sendJson(res, error.status || 500, { error: error.status ? error.message : 'Внутренняя ошибка сервера.' }); }
});
server.listen(PORT, HOST, () => console.log(`IMRON AI ready at http://localhost:${PORT}`));
