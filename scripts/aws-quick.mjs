#!/usr/bin/env node
// One entry for the AWS Quick flow, from registration through the desktop callback.
// Attaches to an already-open Chrome. Does not close the browser.
//
//   node scripts/aws-quick.mjs status
//   node scripts/aws-quick.mjs register [--email user00N@example.com]
//   node scripts/aws-quick.mjs otp            # needs AWS_QUICK_OTP
//   node scripts/aws-quick.mjs password       # needs AWS_QUICK_PASSWORD
//   node scripts/aws-quick.mjs skip
//   node scripts/aws-quick.mjs save 003
//   node scripts/aws-quick.mjs switch 001
//   node scripts/aws-quick.mjs callback '<login or authorize url>'
//
// Registration uses the isolated Chrome on port 9333 (AWS_QUICK_SIGNUP_CDP_PORT).
// Switching and callbacks use the desktop Chrome on port 9241 (AWS_QUICK_DESKTOP_CDP / AWS_QUICK_CDP).

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  SCRIPTS_DIR,
  accountsDir,
  dataDir,
  displayName,
  emailDomain,
  emailPrefix,
  findChrome,
  registerProfileDir,
  signupCdpPort,
} from './paths.mjs';

const SIGNUP = path.join(SCRIPTS_DIR, 'signup.mjs');
const SWITCH = path.join(SCRIPTS_DIR, 'switch-account.mjs');
const CALLBACK = path.join(SCRIPTS_DIR, 'get-callback.mjs');
const ACCOUNTS_DIR = accountsDir();
const SIGNUP_CDP_PORT = signupCdpPort();
const REGISTER_PROFILE = registerProfileDir();

const args = process.argv.slice(2);
const cmd = args[0] || 'status';

function flag(name, fallback = '') {
  const i = args.indexOf(name);
  if (i >= 0 && args[i + 1]) return args[i + 1];
  return fallback;
}

function run(file, argv, env = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [file, ...argv], {
      stdio: 'inherit',
      env: { ...process.env, ...env },
    });
    child.on('exit', (code) => resolve(code ?? 1));
  });
}

function knownNumbers() {
  const nums = new Set();
  if (fs.existsSync(ACCOUNTS_DIR)) {
    for (const name of fs.readdirSync(ACCOUNTS_DIR)) {
      const m = name.match(/^awsquick(\d+)\.json$/);
      if (m) nums.add(Number(m[1]));
    }
  }
  const accountsPath = path.join(dataDir(), 'accounts.json');
  if (fs.existsSync(accountsPath)) {
    try {
      const accounts = JSON.parse(fs.readFileSync(accountsPath, 'utf8'));
      for (const key of Object.keys(accounts)) {
        const n = Number(String(key).replace(/^awsquick/, ''));
        if (Number.isFinite(n)) nums.add(n);
      }
    } catch {}
  }
  return [...nums].sort((a, b) => a - b);
}

function nextEmail() {
  const nums = knownNumbers();
  const next = (nums[nums.length - 1] || 0) + 1;
  return `${emailPrefix()}${String(next).padStart(3, '0')}@${emailDomain()}`;
}

async function portUp(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(2000) });
    return res.ok;
  } catch {
    return false;
  }
}

async function ensureSignupChrome() {
  if (await portUp(SIGNUP_CDP_PORT)) return { started: false, port: SIGNUP_CDP_PORT };
  fs.mkdirSync(REGISTER_PROFILE, { recursive: true });
  const logPath = path.join(dataDir(), 'register-chrome.log');
  const log = fs.openSync(logPath, 'a');
  const chrome = findChrome();
  const child = spawn(chrome, [
    `--user-data-dir=${REGISTER_PROFILE}`,
    `--remote-debugging-port=${SIGNUP_CDP_PORT}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--window-size=1280,900',
    'about:blank',
  ], {
    detached: true,
    stdio: ['ignore', log, log],
    env: { ...process.env },
  });
  child.unref();
  for (let i = 0; i < 20; i++) {
    if (await portUp(SIGNUP_CDP_PORT)) {
      return { started: true, port: SIGNUP_CDP_PORT, profile: REGISTER_PROFILE, chrome, log: logPath };
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`isolated signup Chrome did not start on port ${SIGNUP_CDP_PORT} (binary: ${chrome})`);
}

function usage() {
  console.error(`usage: node scripts/aws-quick.mjs <command>

  status                 show current login and which accounts have saved cookies
  register [--email x]   start the next signup in isolated Chrome; stop at email OTP
  otp                    fill 6-digit code from AWS_QUICK_OTP
  password               fill password from AWS_QUICK_PASSWORD
  skip                   skip welcome / onboarding; stop on chat
  save 001|003           save AWS cookies from the current browser as that account
  switch 001|003         restore saved cookies for that account
  callback '<url>'       open login/authorize URL; click Allow access; print 127.0.0.1 callback`);
}

async function main() {
  if (cmd === 'status') {
    process.exit(await run(SWITCH, ['status']));
  }
  if (cmd === 'save' || cmd === 'switch') {
    process.exit(await run(SWITCH, [cmd, args[1] || '']));
  }
  if (cmd === 'callback') {
    const url = args[1] || '';
    process.exit(await run(CALLBACK, [url]));
  }
  if (cmd === 'register') {
    const email = flag('--email', nextEmail());
    const chrome = await ensureSignupChrome();
    console.error(JSON.stringify({ email, signupChrome: chrome, dataDir: dataDir() }));
    const code = await run(SIGNUP, ['start', '--email', email, '--name', displayName()], {
      AWS_QUICK_CDP: `http://127.0.0.1:${SIGNUP_CDP_PORT}`,
    });
    process.exit(code);
  }
  if (cmd === 'otp' || cmd === 'password' || cmd === 'skip') {
    if (!(await portUp(SIGNUP_CDP_PORT))) {
      console.error(`isolated signup Chrome on port ${SIGNUP_CDP_PORT} is not running`);
      process.exit(1);
    }
    process.exit(await run(SIGNUP, [cmd], {
      AWS_QUICK_CDP: `http://127.0.0.1:${SIGNUP_CDP_PORT}`,
    }));
  }
  usage();
  process.exit(2);
}

main().catch((err) => {
  console.error(err && err.message ? err.message : err);
  process.exit(1);
});
