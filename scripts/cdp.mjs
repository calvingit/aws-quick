// Minimal CDP helper for an already-open Chrome. No Playwright.
export async function httpJson(base, path, method = 'GET') {
  const res = await fetch(base + path, { method });
  const text = await res.text();
  try { return JSON.parse(text); } catch { return text; }
}

export function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let nextId = 0;
  const pending = new Map();
  const listeners = [];
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : ev.data.toString());
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else p.resolve(msg.result);
      return;
    }
    for (const fn of listeners) fn(msg);
  });
  const opened = new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve);
    ws.addEventListener('error', () => reject(new Error('cdp websocket failed')));
  });
  function send(method, params = {}, timeoutMs = 15000) {
    const id = ++nextId;
    ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          reject(new Error('timeout ' + method));
        }
      }, timeoutMs);
    });
  }
  return { ws, opened, send, onEvent: (fn) => listeners.push(fn) };
}

export async function listPages(base) {
  const list = await httpJson(base, '/json/list');
  return (Array.isArray(list) ? list : []).filter((t) => t.type === 'page');
}

export async function openBlankTab(base) {
  const version = await httpJson(base, '/json/version');
  const browser = connect(version.webSocketDebuggerUrl);
  await browser.opened;
  const created = await browser.send('Target.createTarget', { url: 'about:blank' });
  browser.ws.close();
  const pages = await listPages(base);
  const page = pages.find((t) => t.id === created.targetId);
  if (!page) throw new Error('could not open a tab in the existing Chrome');
  return page;
}

export async function attachPage(base, prefer) {
  const pages = await listPages(base);
  let page = null;
  if (prefer) page = pages.find((t) => prefer(t.url || ''));
  if (!page) {
    page = pages.find((t) => {
      const u = t.url || '';
      return u && !u.startsWith('chrome') && !u.startsWith('devtools');
    });
  }
  if (!page) page = await openBlankTab(base);
  const session = connect(page.webSocketDebuggerUrl);
  await session.opened;
  await session.send('Network.enable').catch(() => {});
  await session.send('Page.enable').catch(() => {});
  await session.send('Runtime.enable').catch(() => {});
  return { page, session, pages };
}
