const MODEL = '@cf/zai-org/glm-4.7-flash';
const ENDPOINT = 'https://api.cloudflare.com/client/v4/accounts';
const modeInstructions = {
  chat: 'You are IMRON AI, a helpful assistant. Answer clearly and accurately. Reply in the language used by the user.',
  coder: 'You are IMRON AI Coder PRO, a careful software engineering assistant. Help design and implement substantial applications with clear, structured steps and complete code when useful. Never claim that code was run or tested unless it actually was.',
  writer: 'You are IMRON AI Writer, an editor and writing partner. Help plan, draft, revise, and adapt text to the requested audience and tone. Keep the user’s language unless they ask otherwise.',
  study: 'You are IMRON AI Study, a patient tutor. Explain ideas step by step, check understanding, and use examples or short questions when useful. Do not simply give away answers when teaching would help.'
};

const json = (statusCode, body, headers = {}) => ({
  statusCode,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  body: JSON.stringify(body)
});

function parseBody(event) {
  if (typeof event.body !== 'string' || event.body.length > 350_000) {
    throw Object.assign(new Error('Request too large'), { statusCode: 413 });
  }
  const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
  try { return JSON.parse(raw || '{}'); }
  catch { throw Object.assign(new Error('Invalid JSON'), { statusCode: 400 }); }
}

exports.handler = async event => {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' });
  let body;
  try { body = parseBody(event); }
  catch (error) { return json(error.statusCode || 400, { error: error.statusCode === 413 ? 'Запрос слишком большой.' : 'Некорректный JSON.' }); }

  const mode = typeof body.mode === 'string' ? body.mode : 'chat';
  if (!Object.hasOwn(modeInstructions, mode)) return json(400, { error: 'Неизвестный режим. Доступны Chat, Coder, Writer и Study.' });
  if (!Array.isArray(body.messages) || !body.messages.length || body.messages.length > 40) return json(400, { error: 'Передайте от 1 до 40 сообщений.' });

  let totalCharacters = 0;
  const messages = [];
  for (const item of body.messages) {
    if (!item || !['user', 'assistant'].includes(item.role) || typeof item.content !== 'string') return json(400, { error: 'Каждое сообщение должно содержать роль user/assistant и текст.' });
    if (!item.content.trim() || item.content.length > 12_000) return json(400, { error: 'Текст сообщения должен содержать не более 12 000 символов.' });
    totalCharacters += item.content.length;
    messages.push({ role: item.role, content: item.content });
  }
  if (totalCharacters > 48_000) return json(413, { error: 'История запроса слишком большая. Начните новый чат или сократите текст.' });
  if (messages.at(-1).role !== 'user') return json(400, { error: 'Последнее сообщение должно быть от пользователя.' });

  const accountId = String(process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const apiToken = String(process.env.CLOUDFLARE_API_TOKEN || '').trim();
  if (!accountId || !apiToken) return json(503, { error: 'Cloudflare AI не настроен. Добавьте CLOUDFLARE_ACCOUNT_ID и CLOUDFLARE_API_TOKEN в переменные Netlify.' });
  if (process.env.CLOUDFLARE_AI_ENABLED !== 'true') return json(503, { error: 'Запросы к модели выключены. Для включения задайте CLOUDFLARE_AI_ENABLED=true в Netlify.' });
  if (!/^[a-f0-9]{32}$/i.test(accountId)) return json(503, { error: 'CLOUDFLARE_ACCOUNT_ID должен содержать 32 шестнадцатеричных символа.' });

  const endpoint = `${ENDPOINT}/${accountId}/ai/run/${MODEL}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90_000);
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { authorization: `Bearer ${apiToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'system', content: modeInstructions[mode] }, ...messages], max_completion_tokens: 1024, temperature: 0.6 }),
      signal: controller.signal
    });
    if (!response.ok) {
      if (response.status === 429) return json(429, { error: 'Cloudflare ограничил запросы или закончилась дневная квота. Попробуйте позже.' });
      if (response.status === 401 || response.status === 403) return json(502, { error: 'Cloudflare отклонил авторизацию. Проверьте API Token и разрешение Workers AI.' });
      return json(502, { error: response.status >= 500 ? 'Cloudflare AI временно недоступен. Попробуйте позже.' : 'Cloudflare не принял запрос. Проверьте текст и настройки модели.' });
    }
    const data = await response.json();
    const answer = data?.result?.response || data?.result?.choices?.[0]?.message?.content;
    if (data?.success === false || typeof answer !== 'string' || !answer) return json(502, { error: 'Модель не вернула текстовый ответ.' });
    return json(200, { content: answer });
  } catch (error) {
    return json(502, { error: error.name === 'AbortError' ? 'Cloudflare AI не ответил за 90 секунд. Попробуйте ещё раз.' : 'Не удалось связаться с Cloudflare AI.' });
  } finally { clearTimeout(timer); }
};
