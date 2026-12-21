const $ = s => document.querySelector(s);
const state = { mode: 'chat', chats: loadChats(), activeId: null, busy: false, attachments: [] };
const modes = {
  chat: { title: 'AI Chat', hint: 'IMRON AI' },
  coder: { title: 'AI Coder PRO', hint: 'AI Coder PRO' },
  writer: { title: 'AI Writer', hint: 'AI Writer' },
  study: { title: 'AI Study', hint: 'AI Study' }
};
function loadChats() { try { const chats = JSON.parse(localStorage.getItem('imron-chats') || '[]'); return Array.isArray(chats) ? chats.filter(chat => chat && typeof chat.id === 'string' && Array.isArray(chat.messages)).map(chat => ({ ...chat, mode: modes[chat.mode] ? chat.mode : 'chat', title: String(chat.title || 'Новый чат'), messages: chat.messages.filter(m => m && ['user', 'assistant'].includes(m.role) && typeof m.content === 'string') })) : []; } catch { return []; } }
function saveChats() { try { localStorage.setItem('imron-chats', JSON.stringify(state.chats.slice(0, 40))); } catch { toast('Не удалось сохранить историю в этом браузере.'); } renderHistory(); }
function toast(message) { const el = $('#toast'); el.textContent = message; el.classList.add('show'); clearTimeout(toast.timer); toast.timer = setTimeout(() => el.classList.remove('show'), 3200); }
async function api(path, data) { const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) }); const json = await r.json().catch(() => ({})); if (!r.ok) throw new Error(json.error || `Ошибка ${r.status}`); return json; }
function renderHistory() {
  const box = $('#historyList'); box.replaceChildren();
  $('#historyEmpty').hidden = state.chats.length > 0;
  state.chats.forEach(chat => { const b = document.createElement('button'); b.className = `history-entry${chat.id === state.activeId ? ' active' : ''}`; b.textContent = chat.title; b.title = chat.title; b.onclick = () => openChat(chat.id); box.append(b); });
}
function selectMode(mode) {
  const previousChat = state.chats.find(chat => chat.id === state.activeId);
  if (previousChat && previousChat.mode !== mode) state.activeId = null;
  state.mode = mode; document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
  const m = modes[mode]; $('#topTitle').textContent = m.title; $('#composerHint').textContent = m.hint;
  const prompts = { chat: 'Спросите что угодно…', coder: 'Опишите задачу или вставьте код…', writer: 'Что хотите написать или отредактировать?', study: 'Какую тему хотите изучить?' };
  $('#promptInput').placeholder = prompts[mode]; $('#promptInput').setAttribute('aria-label', m.hint); $('#messages').replaceChildren(); $('#resultArea').replaceChildren(); $('#sidebar').classList.remove('open'); $('#promptInput').rows = 1;
  const activeChat = state.chats.find(chat => chat.id === state.activeId);
  if (activeChat) { $('#welcome').classList.add('hidden'); $('#workspace').classList.remove('hidden'); activeChat.messages.forEach(message => appendMessage(message.role, message.display || message.content)); }
  else { $('#workspace').classList.add('hidden'); $('#welcome').classList.remove('hidden'); }
}
function appendMessage(role, content, host = $('#messages')) {
  const row = document.createElement('article'); row.className = `message ${role}`; const avatar = document.createElement('div'); avatar.className = 'message-avatar'; avatar.textContent = role === 'user' ? 'Я' : '✦'; const body = document.createElement('div'); body.className = 'message-body';
  const parts = String(content).split(/```([^\n`]*)\n([\s\S]*?)```/g);
  for (let i = 0; i < parts.length; i += 3) {
    const text = parts[i]; if (text) { const p = document.createElement('p'); p.textContent = text.trim(); body.append(p); }
    if (i + 2 < parts.length) { const pre = document.createElement('pre'); const code = document.createElement('code'); code.textContent = parts[i + 2].replace(/\n$/, ''); if (parts[i + 1]) code.dataset.language = parts[i + 1]; pre.append(code); body.append(pre); }
  }
  row.append(avatar, body); host.append(row);
  if (host === $('#messages')) requestAnimationFrame(() => { const workspace = $('#workspace'); workspace.scrollTop = workspace.scrollHeight; });
  return row;
}
function openChat(id) { const chat = state.chats.find(c => c.id === id); if (!chat) return; state.activeId = id; selectMode(chat.mode || 'chat'); renderHistory(); }
function newChat() { state.activeId = null; state.attachments = []; renderAttachments(); $('#messages').replaceChildren(); $('#resultArea').replaceChildren(); $('#workspace').classList.add('hidden'); $('#welcome').classList.remove('hidden'); $('#promptInput').value = ''; selectMode('chat'); $('#workspace').classList.add('hidden'); $('#welcome').classList.remove('hidden'); }
function titleFrom(s) { return s.length > 34 ? `${s.slice(0, 34)}…` : s; }
async function send() {
  if (state.busy) return; const text = $('#promptInput').value.trim(); if (!text) return;
  const mode = state.mode;
  if (!state.activeId) { state.activeId = crypto.randomUUID(); state.chats.unshift({ id: state.activeId, title: titleFrom(text), mode, messages: [] }); }
  const chat = state.chats.find(c => c.id === state.activeId); chat.mode = mode;
  $('#welcome').classList.add('hidden'); $('#workspace').classList.remove('hidden');
  const display = state.attachments.length ? `${text}\n\n📎 ${state.attachments.map(f => f.name).join(', ')}` : text;
  const context = state.attachments.length ? `${text}\n\nПрикреплённые файлы (текстовый контекст):\n${state.attachments.map(f => `--- ${f.name} ---\n${f.text}`).join('\n\n')}` : text;
  chat.messages.push({ role: 'user', content: context, display }); appendMessage('user', display); state.attachments = []; renderAttachments(); $('#promptInput').value = ''; $('#promptInput').style.height = 'auto';
  state.busy = true; $('#sendButton').disabled = true; const pending = appendMessage('assistant', 'Отправляю запрос…'); pending.querySelector('.message-body').classList.add('thinking');
  try { const data = await api('/api/chat', { mode, messages: chat.messages.slice(-40) }); pending.remove(); chat.messages.push({ role: 'assistant', content: data.content }); appendMessage('assistant', data.content); }
  catch (e) { pending.remove(); appendMessage('assistant', `Запрос не выполнен: ${e.message}`); }
  finally { state.busy = false; $('#sendButton').disabled = false; saveChats(); checkHealth(); }
}
function startVoice() {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) { toast('Распознавание речи не поддерживается этим браузером.'); return; }
  const rec = new Recognition(); rec.lang = 'ru-RU'; rec.interimResults = true; rec.continuous = false; const btn = $('#voiceButton'); btn.classList.add('recording');
  rec.onresult = e => { let value = ''; for (let i = 0; i < e.results.length; i++) value += e.results[i][0].transcript; $('#promptInput').value = value; $('#promptInput').dispatchEvent(new Event('input')); };
  rec.onerror = e => toast(e.error === 'not-allowed' ? 'Разрешите доступ к микрофону в настройках браузера.' : `Ошибка микрофона: ${e.error}`); rec.onend = () => btn.classList.remove('recording');
  try { rec.start(); } catch { btn.classList.remove('recording'); toast('Не удалось запустить микрофон.'); }
}
document.querySelectorAll('.nav-item').forEach(b => b.addEventListener('click', () => selectMode(b.dataset.mode)));
$('#newChat').onclick = newChat; $('#sendButton').onclick = send; $('#voiceButton').onclick = startVoice; $('#mobileMenu').onclick = () => $('#sidebar').classList.toggle('open');
$('#clearHistory').onclick = () => { state.chats = []; state.activeId = null; saveChats(); $('#messages').replaceChildren(); $('#workspace').classList.add('hidden'); $('#welcome').classList.remove('hidden'); };
$('#attachButton').onclick = () => $('#fileInput').click();
function renderAttachments() {
  const box = $('#attachmentList'); box.replaceChildren();
  state.attachments.forEach((file, index) => { const chip = document.createElement('span'); chip.className = 'attachment-chip'; const name = document.createElement('span'); name.textContent = `▤ ${file.name}`; const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = '×'; remove.title = `Убрать ${file.name}`; remove.setAttribute('aria-label', `Убрать файл ${file.name}`); remove.onclick = () => { state.attachments.splice(index, 1); renderAttachments(); }; chip.append(name, remove); box.append(chip); });
}
$('#fileInput').addEventListener('change', async e => {
  const files = [...e.target.files]; e.target.value = '';
  for (const file of files) {
    if (state.attachments.length >= 3) { toast('Можно прикрепить не более 3 файлов.'); break; }
    if (file.size > 12000) { toast(`${file.name}: максимум 12 КБ на файл.`); continue; }
    const text = await file.text();
    if (text.includes('\u0000')) { toast(`${file.name}: поддерживаются только текстовые файлы.`); continue; }
    if (state.attachments.reduce((n, f) => n + f.text.length, 0) + text.length > 18000) { toast('Суммарный текст файлов не должен превышать 18 000 символов.'); continue; }
    state.attachments.push({ name: file.name, text });
  }
  renderAttachments(); if (state.attachments.length) $('#promptInput').focus();
});
$('#promptInput').addEventListener('input', e => { e.target.style.height = 'auto'; e.target.style.height = `${Math.min(e.target.scrollHeight, 160)}px`; });
$('#promptInput').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
document.addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); newChat(); $('#promptInput').focus(); } });
function updateQuota(quota) {
  const note = $('#quotaNote');
  if (!quota) { note.textContent = 'Ограничения приложения выключены; дневная квота Cloudflare всё равно действует.'; return; }
  if (quota.browserRemaining === 0) note.textContent = 'Ваши запросы на сегодня закончились · сброс в 00:00 UTC';
  else if (quota.siteRemaining === 0) note.textContent = 'Общий лимит на сегодня закончился · сброс в 00:00 UTC';
  else note.textContent = `Осталось вам ${quota.browserRemaining}/${quota.perBrowserDaily} · всем ${quota.siteRemaining}/${quota.siteDaily} сегодня · ${quota.browserMinuteRemaining}/${quota.perBrowserPerMinute} в минуту. Ошибки считаются; Cloudflare может ограничить раньше.`;
}
async function checkHealth() { try { const r = await fetch('/api/health'); const data = await r.json(); const ready = data.features.chat; $('#connectionStatus').textContent = ready ? 'Cloudflare AI готов' : data.configured ? 'AI-запросы выключены' : 'Нужна настройка Cloudflare'; $('#topStatus').textContent = ready ? 'GLM 4.7 Flash' : data.configured ? 'AI выключен' : 'Настройка Cloudflare'; document.querySelector('.online-dot').style.background = ready ? '#8ccba8' : '#d9a762'; updateQuota(data.quota); } catch { $('#connectionStatus').textContent = 'Сервер недоступен'; $('#topStatus').textContent = 'Нет соединения'; $('#quotaNote').textContent = 'Не удалось проверить лимиты Cloudflare.'; } }
$('#composerHint').textContent = modes[state.mode].hint; renderHistory(); checkHealth();
$('.more-button').addEventListener('click', () => toast('Подключение AI настраивается через переменные окружения сервера.'));
