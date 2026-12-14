// App controller: view switching, login, the card loop, sync cadence, boss key.
import {
  sendSms,
  loginPhone,
  importCookies,
  logout as apiLogout,
  checkLogin,
  putSync,
  mlog,
} from './api.js';
import { loadSession, buildSyncPayload, buildMlog } from './study.js';

const $ = (id) => document.getElementById(id);
const appWindow = window.__TAURI__.window.getCurrentWindow();

let session = null;
let queue = [];
let pos = 0;
let answers = [];
let knownCount = 0;
let unknownCount = 0;
let startTime = 0;
let topmost = false;

// ---------- views ----------
function show(view) {
  for (const v of ['login', 'study', 'done']) {
    $('view-' + v).classList.toggle('hidden', v !== view);
  }
}

function setMsg(text, isError = true) {
  const el = $('login-msg');
  el.textContent = text || '';
  el.style.color = isError ? '#a75c4a' : '#4a7c59';
}

// ---------- login ----------
let smsCooldown = 0;

async function startStudy() {
  show('study');
  setMsg('');
  try {
    session = await loadSession();
    queue = [...session.queue];
    pos = 0;
    answers = [];
    knownCount = 0;
    unknownCount = 0;
    startTime = Date.now();
    const st = session.statuses || {};
    const taskLabel =
      st.a_count !== undefined ? `新 ${st.a_count - (st.a_finished_count || 0)} / 复 ${st.c_count - (st.c_finished_count || 0)}` : '';
    $('book-name').textContent =
      session.bookName + (taskLabel ? `（${taskLabel}）` : '');
    if (queue.length === 0) {
      $('done-title').textContent = '今日任务已完成 🎉';
      $('done-detail').textContent = '新词和复习词都清空了，去手机上看打卡吧。';
      show('done');
      return;
    }
    renderCard();
  } catch (e) {
    console.error(e);
    if (String(e).includes('401') || /登录|过期/.test(String(e))) {
      setMsg('登录信息过期，请重新登录');
      show('login');
    } else {
      $('done-title').textContent = '加载失败';
      $('done-detail').textContent = String(e.message || e);
      show('done');
    }
  }
}

async function tryAutoLogin() {
  try {
    const r = await checkLogin();
    if (r.status === 200) return startStudy();
  } catch (e) {
    console.warn('auto login probe failed:', e);
  }
  show('login');
}

// ---------- card loop ----------
function currentCard() {
  return queue[pos];
}

function renderCard() {
  const c = currentCard();
  if (!c) return finishSession();
  const isNew = !c.isReview;
  $('card-tag').textContent = isNew ? '新词' : '复习';
  $('card-tag').classList.toggle('review', !isNew);

  // recall phase: new words show the word, reviews show the definition
  const showWordFirst = isNew;
  $('card-word').textContent = showWordFirst ? c.word : '❓';
  $('card-word').classList.toggle('masked', !showWordFirst);
  $('card-pron').textContent = showWordFirst ? pronText(c) : '';
  $('card-def').textContent = showWordFirst ? '' : c.cnDef;
  $('card-example').textContent = '';

  $('phase-recall').classList.remove('hidden');
  $('phase-answer').classList.add('hidden');
  $('phase-spell').classList.add('hidden');
  updateProgress();
}

function pronText(c) {
  const parts = [];
  if (c.ipaUk) parts.push(`UK ${c.ipaUk}`);
  if (c.ipaUs && c.ipaUs !== c.ipaUk) parts.push(`US ${c.ipaUs}`);
  return parts.join('  ');
}

function playAudio(c) {
  const url = c.audioUk || c.audioUs;
  if (!url) return;
  try {
    new Audio(url).play().catch(() => {});
  } catch {}
}

function reveal() {
  const c = currentCard();
  if (!c) return;
  $('card-word').textContent = c.word;
  $('card-word').classList.remove('masked');
  $('card-pron').textContent = pronText(c);
  const defHtml = c.senses.length
    ? c.senses
        .slice(0, 4)
        .map((s) => (s.pos ? `<span class="pos">${escapeHtml(s.pos)}.</span> ` : '') + escapeHtml(s.cn))
        .join('<br>')
    : escapeHtml(c.cnDef);
  $('card-def').innerHTML = defHtml || '（无释义）';
  playAudio(c);
  $('phase-recall').classList.add('hidden');
  $('phase-answer').classList.remove('hidden');
}

function updateProgress() {
  const total = queue.length;
  $('study-progress').textContent = `${pos} / ${total}`;
  $('progress-bar').style.width = total ? `${(pos / total) * 100}%` : '0%';
  $('study-stat').textContent = `✓ ${knownCount}  ✗ ${unknownCount}`;
}

function answer(known, { viaSpell = false } = {}) {
  const c = currentCard();
  if (!c) return;
  answers.push({ card: c, known });
  if (known) knownCount++; else unknownCount++;
  if (!known && !c._requeued) {
    // unknown words come back once at the end of the session (official behavior)
    c._requeued = true;
    queue.push(c);
  }
  pos++;
  // fire-and-forget side effects so double clicks can't double-answer
  mlog(buildMlog(c, known)).catch((e) => console.warn('mlog failed:', e));
  // periodic sync every 10 answers, like the web client
  if (answers.length % 10 === 0) flushSync(false).catch((e) => console.warn('sync failed:', e));
  renderCard();
}

let syncing = false;

async function flushSync(final) {
  if (!session || answers.length === 0 || syncing) return;
  syncing = true;
  try {
    const payload = buildSyncPayload(answers, session, (Date.now() - startTime) / 1000);
    const r = await putSync(session.bookId, payload);
    if (final && r.status !== 200 && r.status !== 201) {
      console.warn('final sync status', r.status, r.body);
    }
    if (r.status === 200 || r.status === 201) {
      answers = [];
      startTime = Date.now(); // learning_time is per-sync-window
    }
  } catch (e) {
    console.warn('sync failed:', e);
  } finally {
    syncing = false;
  }
}

async function finishSession() {
  await flushSync(true);
  const mins = Math.max(1, Math.round((Date.now() - startTime) / 60000));
  $('done-title').textContent = '今日完成 🎉';
  $('done-detail').textContent = `共 ${knownCount + unknownCount} 个作答：认识 ${knownCount}，不认识 ${unknownCount}。进度已同步，手机上可见。`;
  show('done');
}

// ---------- spelling ----------
let spellLock = false;

function enterSpellMode() {
  $('phase-answer').classList.add('hidden');
  $('phase-spell').classList.remove('hidden');
  const input = $('input-spell');
  input.value = '';
  spellLock = false;
  input.focus();
}

/** Show the word + definition without switching phases (spelling feedback). */
function revealWordOnly() {
  const c = currentCard();
  if (!c) return;
  $('card-word').textContent = c.word;
  $('card-word').classList.remove('masked');
  $('card-pron').textContent = pronText(c);
  $('card-def').innerHTML =
    (c.senses.length
      ? c.senses
          .slice(0, 4)
          .map((s) => (s.pos ? `<span class="pos">${escapeHtml(s.pos)}.</span> ` : '') + escapeHtml(s.cn))
          .join('<br>')
      : escapeHtml(c.cnDef)) || '（无释义）';
}

function submitSpell() {
  const c = currentCard();
  if (!c || spellLock) return;
  const typed = $('input-spell').value.trim().toLowerCase();
  if (!typed) return;
  const ok = typed === String(c.word).trim().toLowerCase();
  if (ok) {
    answer(true);
  } else {
    // wrong spelling: flash the correct word, then move on as "unknown"
    spellLock = true;
    $('input-spell').classList.add('wrong');
    revealWordOnly();
    setTimeout(() => {
      $('input-spell').classList.remove('wrong');
      spellLock = false;
      answer(false, { viaSpell: true });
    }, 900);
  }
}

// ---------- misc UI ----------
async function toggleTopmost() {
  topmost = !topmost;
  await appWindow.setAlwaysOnTop(topmost);
  $('btn-topmost').classList.toggle('active', topmost);
}

function hideWindow() {
  appWindow.hide();
}

// ---------- wiring ----------
window.addEventListener('DOMContentLoaded', () => {
  // boss key: Esc hides instantly
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      hideWindow();
      return;
    }
    // card shortcuts only when not typing
    const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName || '');
    if (typing) {
      if (e.key === 'Enter' && document.activeElement.id === 'input-spell') submitSpell();
      return;
    }
    if (e.code === 'Space') {
      e.preventDefault();
      if (!$('phase-recall').classList.contains('hidden')) reveal();
    } else if (e.key === '1') {
      if (!$('phase-answer').classList.contains('hidden')) answer(true);
    } else if (e.key === '2') {
      if (!$('phase-answer').classList.contains('hidden')) answer(false);
    } else if (e.key === '3') {
      if (!$('phase-answer').classList.contains('hidden')) enterSpellMode();
    }
  });

  $('btn-hide').addEventListener('click', hideWindow);
  $('btn-topmost').addEventListener('click', toggleTopmost);

  $('btn-sms').addEventListener('click', async () => {
    const phone = $('input-phone').value.trim();
    if (!/^1\d{10}$/.test(phone)) return setMsg('请输入 11 位手机号');
    $('btn-sms').disabled = true;
    smsCooldown = 60;
    const tick = setInterval(() => {
      $('btn-sms').textContent = `${smsCooldown--}s`;
      if (smsCooldown <= 0) {
        clearInterval(tick);
        $('btn-sms').disabled = false;
        $('btn-sms').textContent = '发送验证码';
      }
    }, 1000);
    try {
      const r = await sendSms(phone);
      if (r.status === 200 || r.status === 201) setMsg('验证码已发送', false);
      else setMsg(
        `发送失败 (${r.status})：${r.body?.msg || ''}。扇贝登录带阿里云人机验证，桌面端过不去——请用上方 Cookie 导入（推荐）`
      );
    } catch (e) {
      setMsg(`发送失败：${e}`);
      $('btn-sms').disabled = false;
      clearInterval(tick);
    }
  });

  $('btn-login').addEventListener('click', async () => {
    const phone = $('input-phone').value.trim();
    const code = $('input-code').value.trim();
    if (!/^1\d{10}$/.test(phone) || !/^\d{4,6}$/.test(code)) return setMsg('请填写手机号和验证码');
    $('btn-login').disabled = true;
    try {
      const r = await loginPhone(phone, code);
      $('btn-login').disabled = false;
      if (r.status === 200 || r.status === 201) {
        console.debug('[login] response:', r.body);
        await startStudy();
      } else {
        setMsg(`登录失败 (${r.status})：${r.body?.msg || '验证码错误'}`);
      }
    } catch (e) {
      $('btn-login').disabled = false;
      setMsg(`登录失败：${e}`);
    }
  });

  $('btn-cookie').addEventListener('click', async () => {
    const ck = $('input-cookie').value.trim();
    if (!ck || !ck.includes('=')) return setMsg('请粘贴浏览器 Cookie 整串');
    if (!/auth_token|sessionid|auth/i.test(ck)) {
      return setMsg('Cookie 里没找到登录凭证（auth_token），请确认复制的是 apiv3 请求的 Cookie 头');
    }
    $('btn-cookie').disabled = true;
    try {
      const r0 = await importCookies(ck);
      console.debug('[login] imported cookies:', r0);
      const r = await checkLogin();
      $('btn-cookie').disabled = false;
      if (r.status === 200) await startStudy();
      else setMsg(`Cookie 无效 (${r.status})：${r.body?.msg || '请重新复制完整 Cookie'}`);
    } catch (e) {
      $('btn-cookie').disabled = false;
      setMsg(`导入失败：${e}`);
    }
  });

  $('btn-reveal').addEventListener('click', reveal);
  $('btn-know').addEventListener('click', () => answer(true));
  $('btn-dont').addEventListener('click', () => answer(false));
  $('btn-spell').addEventListener('click', enterSpellMode);

  $('btn-logout').addEventListener('click', async () => {
    await apiLogout();
    session = null;
    show('login');
  });

  $('btn-reload').addEventListener('click', startStudy);

  tryAutoLogin();
});

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (m) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[m]));
}
