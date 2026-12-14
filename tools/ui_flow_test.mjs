// UI-level test: drives the real DOM (textarea + import button) via CDP.
const COOKIE = process.argv[2];
const tabList = await fetch('http://127.0.0.1:9222/json').then(r => r.json());
const page = tabList.find(t => t.type === 'page' && t.url.includes('tauri'));
if (!page) throw new Error('no tauri page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let msgId = 0; const pending = new Map();
ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const evalJs = (expression) => new Promise((res) => {
  const id = ++msgId; pending.set(id, res);
  ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true, userGesture: true } }));
});

const r = await evalJs(`(async () => {
  try { document.getElementById('btn-logout') && document.getElementById('btn-logout').click(); } catch(e) {}
  await new Promise(r => setTimeout(r, 800));
  const ta = document.getElementById('input-cookie');
  ta.value = ${JSON.stringify(COOKIE)};
  document.getElementById('btn-cookie').click();
  await new Promise(r => setTimeout(r, 5000));
  return {
    loginMsg: document.getElementById('login-msg')?.textContent,
    studyVisible: !document.getElementById('view-study').classList.contains('hidden'),
    doneVisible: !document.getElementById('view-done').classList.contains('hidden'),
    doneTitle: document.getElementById('done-title')?.textContent,
    doneDetail: document.getElementById('done-detail')?.textContent,
    bookName: document.getElementById('book-name')?.textContent,
  };
})()`);
console.log('UI FLOW RESULT:', JSON.stringify(r.result?.result?.value, null, 2));
if (r.result?.exceptionDetails) console.log('EXC:', r.result.exceptionDetails.exception?.description);
ws.close();
