#!/usr/bin/env node
// Open an AWS Quick desktop/OIDC login URL in the already-open Chrome,
// click "Allow access" if that consent page appears, and print the
// 127.0.0.1 / localhost callback URL. Attaches over CDP. Does not launch
// or close the browser.
//
// Usage:
//   node get-callback.mjs '<login or authorize url>'
//
// Desktop CDP default http://127.0.0.1:9241, override with AWS_QUICK_CDP
// or AWS_QUICK_DESKTOP_CDP.

import { desktopCdpEndpoint } from './paths.mjs';
import { connect, httpJson } from './cdp.mjs';

const CDP = desktopCdpEndpoint();
const targetUrl = process.argv[2];

if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
  console.error("usage: node get-callback.mjs '<https login url>'");
  process.exit(2);
}

function isCallback(url) {
  if (!url) return false;
  try {
    const u = new URL(url);
    return u.hostname === '127.0.0.1' || u.hostname === 'localhost';
  } catch {
    return false;
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function pageInfo(send) {
  const doc = await send('Runtime.evaluate', {
    expression: `(() => {
      const text = (document.body && document.body.innerText) || '';
      const labels = [...document.querySelectorAll('button, a, [role=button], input[type=submit]')]
        .map(el => (el.innerText || el.value || el.getAttribute('aria-label') || '').trim())
        .filter(Boolean);
      const hasAllow = labels.some(t => t === 'Allow access');
      return JSON.stringify({ href: location.href, title: document.title, hasAllow, text: text.slice(0, 400) });
    })()`,
    returnByValue: true,
  });
  return JSON.parse(doc.result.value);
}

async function clickAllow(send) {
  const res = await send('Runtime.evaluate', {
    expression: `(() => {
      const els = [...document.querySelectorAll('button, a, [role=button], input[type=submit]')];
      const btn = els.find(el => ((el.innerText || el.value || el.getAttribute('aria-label') || '').trim() === 'Allow access'));
      if (!btn) return 'not-found';
      btn.click();
      return 'clicked';
    })()`,
    returnByValue: true,
  });
  return res.result.value;
}

async function accountIdsFromCookies(send) {
  try {
    const all = await send('Network.getAllCookies');
    const ids = new Set();
    for (const c of all.cookies || []) {
      const m = (c.path || '').match(/\/sn\/account\/(\d+)/);
      if (m) ids.add(m[1]);
    }
    return [...ids];
  } catch {
    return [];
  }
}

async function tabUrl(targetId) {
  const list = await httpJson(CDP, '/json/list');
  const hit = (Array.isArray(list) ? list : []).find((t) => t.id === targetId);
  return hit ? hit.url : '';
}

const version = await httpJson(CDP, '/json/version');
const browser = connect(version.webSocketDebuggerUrl);
await browser.opened;
const created = await browser.send('Target.createTarget', { url: 'about:blank' });
browser.ws.close();

const targetId = created.targetId;
const list = await httpJson(CDP, '/json/list');
const pageTarget = (Array.isArray(list) ? list : []).find((t) => t.id === targetId);
if (!pageTarget || !pageTarget.webSocketDebuggerUrl) {
  console.error('could not open a tab in the existing Chrome');
  process.exit(1);
}

const page = connect(pageTarget.webSocketDebuggerUrl);
await page.opened;

const callbacks = [];
function remember(url) {
  if (isCallback(url) && !callbacks.includes(url)) callbacks.push(url);
}

page.onEvent((msg) => {
  if (msg.method === 'Network.requestWillBeSent') {
    remember(msg.params.request && msg.params.request.url);
    const redirect = msg.params.redirectResponse && (msg.params.redirectResponse.headers.location || msg.params.redirectResponse.headers.Location);
    remember(redirect);
  } else if (msg.method === 'Network.responseReceived') {
    const headers = (msg.params.response && msg.params.response.headers) || {};
    remember(headers.location || headers.Location);
    remember(msg.params.response && msg.params.response.url);
  } else if (msg.method === 'Page.frameNavigated' && msg.params.frame && !msg.params.frame.parentId) {
    remember(msg.params.frame.url);
  }
});

await page.send('Network.enable');
await page.send('Page.enable');
await page.send('Runtime.enable');

await page.send('Page.navigate', { url: targetUrl });

let clickedAllowAccess = false;
let consentSeen = false;
const deadline = Date.now() + 25000;

while (Date.now() < deadline) {
  const fromTab = await tabUrl(targetId);
  remember(fromTab);
  if (callbacks.length) break;

  let info = null;
  try { info = await pageInfo(page.send); } catch { info = null; }
  if (info && info.hasAllow && !clickedAllowAccess) {
    consentSeen = true;
    const clicked = await clickAllow(page.send);
    clickedAllowAccess = clicked === 'clicked';
  }
  await sleep(800);
}

const finalTab = await tabUrl(targetId);
remember(finalTab);
const accountIds = await accountIdsFromCookies(page.send);
page.ws.close();

const callbackUrl = callbacks[callbacks.length - 1] || null;
const result = {
  ok: Boolean(callbackUrl),
  callbackUrl,
  clickedAllowAccess,
  consentSeen,
  accountIds,
};
console.log(JSON.stringify(result, null, 2));
process.exit(callbackUrl ? 0 : 1);
