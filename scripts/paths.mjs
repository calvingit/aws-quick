// Shared path and config helpers for the aws-quick skill.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
export const SCRIPTS_DIR = path.dirname(__filename);
export const SKILL_DIR = path.resolve(SCRIPTS_DIR, '..');

const LEGACY_PROFILES = '/workspace/aws-quick-profiles';

export function dataDir() {
  if (process.env.AWS_QUICK_DATA) return path.resolve(process.env.AWS_QUICK_DATA);
  if (fs.existsSync(path.join(LEGACY_PROFILES, 'accounts'))) return LEGACY_PROFILES;
  const beside = path.join(SKILL_DIR, 'data');
  fs.mkdirSync(beside, { recursive: true });
  return beside;
}

export function accountsDir() {
  const dir = path.join(dataDir(), 'accounts');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function statePath() {
  return path.join(dataDir(), 'state.json');
}

export function registerProfileDir() {
  return path.join(dataDir(), 'cdp-profile-register');
}

export function accountsConfigPath() {
  return path.join(dataDir(), 'accounts.json');
}

export function loadAccounts() {
  const p = accountsConfigPath();
  if (!fs.existsSync(p)) {
    const example = path.join(SKILL_DIR, 'accounts.example.json');
    throw new Error(
      `missing accounts.json at ${p}. Copy ${example} to that path and fill in your accounts.`,
    );
  }
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

export function emailDomain() {
  return process.env.AWS_QUICK_EMAIL_DOMAIN || 'example.com';
}

export function emailPrefix() {
  return process.env.AWS_QUICK_EMAIL_PREFIX || 'awsquick';
}

export function displayName() {
  return process.env.AWS_QUICK_DISPLAY_NAME || 'Operator';
}

export function signupCdpPort() {
  return Number(process.env.AWS_QUICK_SIGNUP_CDP_PORT || 9333);
}

export function desktopCdpEndpoint() {
  return process.env.AWS_QUICK_DESKTOP_CDP || process.env.AWS_QUICK_CDP || 'http://127.0.0.1:9241';
}

export function signupCdpEndpoint() {
  // Prefer an explicit AWS_QUICK_CDP when the entry script already set it.
  if (process.env.AWS_QUICK_CDP) return process.env.AWS_QUICK_CDP;
  return `http://127.0.0.1:${signupCdpPort()}`;
}

export function findChrome() {
  if (process.env.AWS_QUICK_CHROME) return process.env.AWS_QUICK_CHROME;
  const candidates = [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return 'google-chrome';
}

export function cookieFile(id, accountsDirPath = accountsDir()) {
  const n = String(id).replace(/^awsquick/, '');
  return path.join(accountsDirPath, `awsquick${n}.json`);
}
