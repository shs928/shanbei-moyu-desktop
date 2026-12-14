// CDP driver: talks to the running app's WebView2 (remote-debugging-port=9222)
// and invokes the real Tauri commands for end-to-end verification.
const PORT = 9222;
const COOKIE = process.argv[2];
if (!COOKIE) {
  console.error('usage: node cdp_driver.mjs "<cookie header>"');
  process.exit(1);
}

async function main() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const page = list.find((t) => t.type === 'page' && t.url.includes('tauri'));
  if (!page) throw new Error('no tauri page target: ' + JSON.stringify(list.map((t) => t.type + ':' + t.url)));
  console.log('target:', page.url);

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

  let msgId = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  };
  const call = (method, params = {}) =>
    new Promise((res) => {
      const id = ++msgId;
      pending.set(id, res);
      ws.send(JSON.stringify({ id, method, params }));
    });
  const evalJs = async (expression) => {
    const r = await call('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (r.result?.exceptionDetails) {
      return { error: r.result.exceptionDetails.exception?.description || 'exception' };
    }
    return r.result?.result?.value;
  };

  // 1) import cookies through the real command
  console.log('\n=== import_cookies ===');
  console.log(await evalJs(
    `window.__TAURI__.core.invoke('import_cookies', { cookieHeader: ${JSON.stringify(COOKIE)} })`
  ));

  // 2) check login through the real command
  console.log('\n=== check_login ===');
  const login = await evalJs(
    `(async () => { const r = await window.__TAURI__.core.invoke('api_request', { method: 'GET', path: '/wordsapp/user_material_books/current' }); return { status: r.status, msg: r.body && r.body.msg }; })()`
  );
  console.log(login);

  // 3) full session load through the real frontend modules
  console.log('\n=== loadSession (real module) ===');
  const session = await evalJs(`(async () => {
    const { loadSession } = await import('/study.js');
    try {
      const s = await loadSession();
      return {
        bookId: s.bookId, bookName: s.bookName, dictId: s.dictId, userId: s.userId,
        queueLen: s.queue.length,
        firstCard: s.queue[0] ? { itemId: s.queue[0].itemId, word: s.queue[0].word, uk: s.queue[0].uk, cnDef: (s.queue[0].cnDef || '').slice(0, 60), senses: s.queue[0].senses.length } : null,
      };
    } catch (e) { return { error: String(e && e.message || e) }; }
  })()`);
  console.log(JSON.stringify(session, null, 2));

  ws.close();
}

main().catch((e) => { console.error('DRIVER ERROR:', e.message); process.exit(1); });
