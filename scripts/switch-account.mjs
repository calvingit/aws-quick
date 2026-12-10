#!/usr/bin/env node
// Switch the already-open Chrome between saved AWS Quick accounts by
// replacing only AWS cookies. Uses CDP directly; does not launch a new browser.
// Usage:
//   node switch-account.mjs status
//   node switch-account.mjs save 001
//   node switch-account.mjs switch 003

import fs from 'node:fs';
import {
  accountsDir,
  cookieFile,
  desktopCdpEndpoint,
  emailDomain,
  loadAccounts,
} from './paths.mjs';
import { attachPage, listPages } from './cdp.mjs';

const CDP = desktopCdpEndpoint();
const DIR = accountsDir();

function isAwsCookie(c) {
  const d = (c.domain || '').toLowerCase();
  const n = (c.name || '').toLowerCase();
  if (d.includes('quick.aws.com') || d.includes('signin.aws') || d.includes('awsapps.com')) return true;
  if (d.endsWith('aws.com') || d.includes('.aws.') || d.endsWith('.aws')) return true;
  if (d.includes('aws.amazon.com')) return true;
  if ((d === '.amazon.com' || d === 'amazon.com') && n.includes('aws')) return true;
  return false;
}

function toSetCookie(c) {
  const item = {
    name: c.name,
    value: c.value,
    domain: c.domain,
    path: c.path || '/',
    secure: !!c.secure,
    httpOnly: !!c.httpOnly,
  };
  if (c.expires && c.expires > 0 && !c.session) item.expires = c.expires;
  if (['Strict', 'Lax', 'None'].includes(c.sameSite)) item.sameSite = c.sameSite;
  return item;
}

function normalizeId(arg) {
  return String(arg || '').replace(/^awsquick/, '');
}

function savedAccounts(accounts) {
  return Object.keys(accounts).filter((id) => fs.existsSync(cookieFile(id, DIR)));
}

function accountIdsFromCookies(aws) {
  return [...new Set(aws.flatMap((c) => {
    const m = (c.path || '').match(/\/sn\/account\/(\d+)/);
    return m ? [m[1]] : [];
  }))];
}

function labelForAccountId(accounts, accountId) {
  const hit = Object.entries(accounts).find(([, a]) => a.accountId === accountId);
  return hit ? hit[0] : accountId;
}

async function readText(session) {
  try {
    const doc = await session.send('Runtime.evaluate', {
      expression: `(document.body && document.body.innerText) || ''`,
      returnByValue: true,
    }, 5000);
    return doc.result && doc.result.value ? doc.result.value : '';
  } catch {
    return '';
  }
}

async function tabUrls() {
  const pages = await listPages(CDP);
  return pages.map((p) => p.url || '');
}

function detectCurrent(accounts, text, urls, aws) {
  for (const [key, a] of Object.entries(accounts)) {
    if (text.includes(a.email) || urls.some((u) => u.includes(`/sn/account/${a.accountId}`))) return key;
  }
  const ids = accountIdsFromCookies(aws).map((id) => labelForAccountId(accounts, id));
  if (ids.length === 1 && accounts[ids[0]]) return ids[0];
  return null;
}

function emailsOnPage(text, accounts) {
  const found = new Set();
  for (const a of Object.values(accounts)) {
    if (a.email && text.includes(a.email)) found.add(a.email);
  }
  const domain = emailDomain().replace(/\./g, '\\.');
  const re = new RegExp(`[\\w.+-]+@${domain}`, 'gi');
  for (const m of text.match(re) || []) found.add(m);
  return [...found];
}

async function main() {
  const [cmd, arg] = process.argv.slice(2);
  if (!['status', 'save', 'switch'].includes(cmd)) {
    console.error('usage: node switch-account.mjs status|save|switch [001|002|...]');
    process.exit(2);
  }

  const accounts = loadAccounts();
  const { session } = await attachPage(CDP, (u) => u.includes('quick.aws.com') || u.includes('signin.aws'));
  const all = (await session.send('Network.getAllCookies')).cookies || [];
  const aws = all.filter(isAwsCookie);
  const urls = await tabUrls();
  const text = await readText(session);
  const current = detectCurrent(accounts, text, urls, aws);
  const cookieIds = accountIdsFromCookies(aws).map((id) => labelForAccountId(accounts, id));

  if (cmd === 'status') {
    console.log(JSON.stringify({
      current,
      emails: emailsOnPage(text, accounts),
      cookieAccountIds: cookieIds,
      savedAccounts: savedAccounts(accounts),
      awsCookies: aws.length,
      accountsDir: DIR,
      tabs: urls.map((u) => u.split('?')[0]),
    }, null, 2));
    session.ws.close();
    process.exit(0);
  }

  const id = normalizeId(arg);
  if (!accounts[id]) {
    console.error(`unknown account ${id}; known keys: ${Object.keys(accounts).join(', ')}`);
    process.exit(2);
  }

  if (cmd === 'save') {
    const file = cookieFile(id, DIR);
    fs.writeFileSync(file, JSON.stringify(aws, null, 2), { mode: 0o600 });
    console.log(JSON.stringify({ saved: id, awsCookies: aws.length, file }));
    session.ws.close();
    process.exit(0);
  }

  const file = cookieFile(id, DIR);
  if (!fs.existsSync(file)) {
    console.log(JSON.stringify({ ok: false, error: `no saved cookies for ${id}`, savedAccounts: savedAccounts(accounts) }, null, 2));
    session.ws.close();
    process.exit(1);
  }

  const target = accounts[id];
  const saved = JSON.parse(fs.readFileSync(file, 'utf8')).filter(isAwsCookie);

  if (current && current !== id) {
    fs.writeFileSync(cookieFile(current, DIR), JSON.stringify(aws, null, 2), { mode: 0o600 });
  }

  for (const c of aws) {
    const params = { name: c.name, domain: c.domain };
    if (c.path) params.path = c.path;
    await session.send('Network.deleteCookies', params);
  }
  await session.send('Network.setCookies', { cookies: saved.map(toSetCookie) });

  const dest = `https://quick.aws.com/sn/account/${target.accountId}/start/chat`;
  await session.send('Page.navigate', { url: dest });
  await new Promise((r) => setTimeout(r, 6000));

  const afterText = await readText(session);
  const afterUrls = await tabUrls();
  const ok = afterText.includes(target.email) || afterUrls.some((u) => u.includes(`/sn/account/${target.accountId}`));
  console.log(JSON.stringify({
    switchedTo: id,
    ok,
    previous: current,
    url: (afterUrls.find((u) => u.includes('/sn/account/')) || afterUrls[0] || '').split('?')[0],
    emailOnPage: emailsOnPage(afterText, accounts)[0] || null,
  }, null, 2));
  session.ws.close();
  process.exit(ok ? 0 : 1);
}

main().catch((err) => {
  console.error(err && err.message ? err.message : err);
  process.exit(1);
});
