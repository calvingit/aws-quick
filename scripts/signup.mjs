#!/usr/bin/env node
/**
 * AWS Quick signup helper.
 * Stages stop at secrets: OTP and password are never printed.
 *
 *   node signup.mjs start --email user001@example.com --name Operator
 *   AWS_QUICK_OTP=123456 node signup.mjs otp
 *   AWS_QUICK_PASSWORD='...' node signup.mjs password
 *   node signup.mjs skip
 *   node signup.mjs status
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { dataDir, displayName, signupCdpEndpoint, statePath } from './paths.mjs';

const STATE = statePath();
const SIGNUP = 'https://signup.aws.amazon.com/billing/signup/service?app=AmazonQuickSuite&tier=free';
const CDP = signupCdpEndpoint();

const args = process.argv.slice(2);
const cmd = args[0] || 'status';
function flag(name, fallback = '') {
  const i = args.indexOf(name);
  if (i >= 0 && args[i + 1]) return args[i + 1];
  return fallback;
}

function saveState(obj) {
  fs.mkdirSync(path.dirname(STATE), { recursive: true });
  const prev = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : {};
  fs.writeFileSync(STATE, JSON.stringify({ ...prev, ...obj, updatedAt: new Date().toISOString() }, null, 2));
}
function loadState() {
  if (!fs.existsSync(STATE)) return {};
  return JSON.parse(fs.readFileSync(STATE, 'utf8'));
}

async function launch() {
  // Attach to the long-lived headed Chrome. Closing a persistent context drops
  // the AWS signup session ("couldn't verify your sign up session").
  const browser = await chromium.connectOverCDP(CDP);
  const context = browser.contexts()[0];
  const pages = context.pages();
  let page = pages.find(p => /profile\.aws\.amazon\.com|signin\.aws|quick\.aws\.com|signup\.aws/i.test(p.url()))
    || pages.find(p => p.url() && p.url() !== 'about:blank' && !p.url().startsWith('chrome'))
    || pages[0]
    || await context.newPage();
  page.setDefaultTimeout(15000);
  return { context, page, browser };
}

async function dismissCookies(page) {
  const decline = page.getByRole('button', { name: /^Decline$/i });
  if (await decline.count()) {
    try { await decline.first().click({ timeout: 2000 }); } catch {}
  }
}

async function bodyText(page) {
  try { return await page.locator('body').innerText(); } catch { return ''; }
}

function classify(url, text) {
  const t = text || '';
  if (/verify your email/i.test(t) || /verification code/i.test(t)) return 'otp';
  if (/create your password/i.test(t)) return 'password';
  if (/skip to start chatting/i.test(t)) return 'welcome';
  if (/how can i help/i.test(t) && /quick/i.test(t)) return 'chat';
  if (/enter your name/i.test(t) || (/your name|full name|display name/i.test(t) && /continue/i.test(t))) return 'name';
  if (/sign up for free/i.test(t) && /quick\.aws\.com/.test(url)) return 'landing';
  if (/get started/i.test(t) && /email/i.test(t)) return 'email';
  return 'unknown';
}

async function waitForKnownStage(page, ms = 12000) {
  const end = Date.now() + ms;
  let snap = await snapshot(page);
  while (Date.now() < end && (snap.stage === 'unknown' || !(snap.text || '').trim())) {
    await page.waitForTimeout(400);
    snap = await snapshot(page);
  }
  return snap;
}

async function snapshot(page) {
  const url = page.url();
  const text = await bodyText(page);
  const stage = classify(url, text);
  return { url, stage, text };
}

async function clickContinue(page) {
  const btn = page.getByRole('button', { name: /^Continue$/i });
  await btn.first().click();
}

async function fillEmail(page, email) {
  const input = page.locator('input[type="email"]').first();
  await input.waitFor({ state: 'visible' });
  await input.fill(email);
  await clickContinue(page);
}

async function fillName(page, name) {
  const byLabel = page.getByLabel(/^Name$/i);
  const target = (await byLabel.count()) ? byLabel.first() : page.locator('input[type="text"]:visible').first();
  await target.click();
  await target.fill(name);
  const btn = page.locator('[data-testid="signup-next-button"]').first();
  if (await btn.isDisabled().catch(() => false)) {
    await target.fill('');
    await target.pressSequentially(name, { delay: 20 });
  }
  await btn.click();
}

async function report(page, extra = {}) {
  const snap = await snapshot(page);
  const shotDir = dataDir();
  fs.mkdirSync(shotDir, { recursive: true });
  const shot = path.join(shotDir, `stage-${snap.stage}.png`);
  try { await page.screenshot({ path: shot, fullPage: false }); } catch {}
  const out = {
    stage: snap.stage,
    url: snap.url,
    screenshot: shot,
    ...extra,
  };
  console.log(JSON.stringify(out, null, 2));
  saveState({ stage: snap.stage, url: snap.url });
  return snap;
}

async function start() {
  const email = flag('--email');
  const name = flag('--name', displayName());
  if (!email) {
    console.error('missing --email');
    process.exit(2);
  }
  const { page } = await launch();
  const before = await snapshot(page);
  if (before.stage === 'otp' || before.stage === 'name' || before.stage === 'password') {
    saveState({ email, name });
    await report(page, { email, name, note: 'already mid-signup; did not reload' });
    return;
  }
  await page.goto(SIGNUP, { waitUntil: 'domcontentloaded' });
  await waitForKnownStage(page);
  await dismissCookies(page);

  for (let i = 0; i < 6; i++) {
    const snap = await snapshot(page);
    if (snap.stage === 'otp') break;
    if (snap.stage === 'email' || snap.stage === 'landing') {
      if (snap.stage === 'landing') {
        await page.goto(SIGNUP, { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(1000);
      }
      await fillEmail(page, email);
      await page.waitForTimeout(1500);
      continue;
    }
    if (snap.stage === 'name') {
      await fillName(page, name);
      await page.waitForTimeout(1500);
      continue;
    }
    // unknown: try name if a text input exists and email already submitted
    const textInputs = page.locator('input[type="text"]:visible');
    if (await textInputs.count()) {
      await textInputs.first().fill(name);
      const cont = page.getByRole('button', { name: /^Continue$/i });
      if (await cont.count()) await cont.first().click();
      await page.waitForTimeout(1500);
      continue;
    }
    break;
  }
  saveState({ email, name });
  await report(page, { email, name });
  /* keep CDP browser open */
}

async function otp() {
  const code = process.env.AWS_QUICK_OTP || '';
  if (!/^\d{6}$/.test(code)) {
    console.error('AWS_QUICK_OTP must be a 6-digit code');
    process.exit(2);
  }
  const { page } = await launch();
  await page.waitForTimeout(500);
  let snap = await snapshot(page);
  if (snap.stage !== 'otp') {
    const st = loadState();
    if (st.url) {
      await page.goto(st.url, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(1500);
    }
  }
  const codeBox = page.getByPlaceholder(/6-digit/i);
  if (await codeBox.count()) {
    await codeBox.first().fill(code);
  } else {
    const visible = page.locator('input:visible');
    await visible.first().fill(code);
  }
  await clickContinue(page);
  await page.waitForTimeout(2500);
  await report(page);
  /* keep CDP browser open */
}

async function password() {
  const pw = process.env.AWS_QUICK_PASSWORD || '';
  const { page } = await launch();
  let snap = await snapshot(page);
  if (snap.stage !== 'password') {
    const st = loadState();
    if (st.url && !page.url().includes('signup')) {
      await page.goto(st.url, { waitUntil: 'domcontentloaded' }).catch(() => {});
      await page.waitForTimeout(1000);
      snap = await snapshot(page);
    }
  }
  if (!pw) {
    await report(page, { note: 'password page ready; set AWS_QUICK_PASSWORD and re-run' });
    /* keep CDP browser open */
    return;
  }
  const fields = page.locator('input[type="password"]:visible');
  const n = await fields.count();
  if (n === 0) {
    await report(page, { passwordFields: 0, note: 'no password fields found; did not click Continue' });
    /* keep CDP browser open */
    return;
  }
  for (let i = 0; i < n; i++) await fields.nth(i).fill(pw);
  await clickContinue(page);
  await page.waitForTimeout(3000);
  await report(page, { passwordFields: n });
  /* keep CDP browser open */
}

async function skip() {
  const { page } = await launch();
  const st = loadState();
  if (st.url && (page.url() === 'about:blank' || page.url() === '')) {
    await page.goto(st.url, { waitUntil: 'domcontentloaded' }).catch(() => {});
  }
  const skipped = [];
  for (let i = 0; i < 8; i++) {
    const text = await bodyText(page);
    const skipLink = page.getByText(/Skip to start chatting/i);
    if (await skipLink.count()) {
      try {
        await skipLink.first().click({ timeout: 3000 });
        skipped.push('Skip to start chatting');
        await page.waitForTimeout(1200);
        continue;
      } catch (err) {
        skipped.push(`Skip blocked: ${err && err.message ? err.message : 'click failed'}`);
        break;
      }
    }
    if (/major upgrade/i.test(text)) {
      const close = page.getByRole('button', { name: /close|dismiss|not now|skip/i });
      if (await close.count()) {
        await close.first().click();
        skipped.push('upgrade dialog');
        await page.waitForTimeout(800);
        continue;
      }
      await page.keyboard.press('Escape');
      skipped.push('upgrade dialog escape');
      await page.waitForTimeout(500);
      continue;
    }
    const later = page.getByRole('button', { name: /^(Skip|Not now|Maybe later|Skip for now)$/i });
    if (await later.count()) {
      const label = (await later.first().innerText()).trim();
      await later.first().click();
      skipped.push(label);
      await page.waitForTimeout(800);
      continue;
    }
    break;
  }
  await report(page, { skipped });
  /* keep CDP browser open */
}

async function resume() {
  const name = flag('--name', loadState().name || displayName());
  const { page } = await launch();
  await page.waitForTimeout(2000);
  for (let i = 0; i < 6; i++) {
    const snap = await snapshot(page);
    if (snap.stage === 'otp' || snap.stage === 'password' || snap.stage === 'welcome' || snap.stage === 'chat') break;
    if (snap.stage === 'name') {
      await fillName(page, name);
      await page.waitForTimeout(2000);
      continue;
    }
    break;
  }
  await report(page);
  /* keep CDP browser open */
}

async function status() {
  const { page } = await launch();
  await report(page, { saved: loadState() });
  /* keep CDP browser open */
}

const map = { start, resume, otp, password, skip, status };
if (!map[cmd]) {
  console.error('usage: node signup.mjs start|otp|password|skip|status');
  process.exit(2);
}
await map[cmd]();
process.exit(0);
