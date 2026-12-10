# aws-quick

Skill and scripts for AWS Quick Suite: register an account, switch between saved accounts by restoring cookies in an already-open Chrome, and collect a `127.0.0.1` / `localhost` desktop callback URL.

This repository **is** the skill. Point any local coding agent at `SKILL.md`, or run the CLI yourself:

```bash
npm install
cp accounts.example.json data/accounts.json   # then edit
# edit data/accounts.json with your emails and AWS account IDs

node scripts/aws-quick.mjs status
```

Full operator instructions (in Simplified Chinese): see [`SKILL.md`](./SKILL.md).

## Requirements

- Node.js 18+
- A headed Chrome/Chromium with remote debugging enabled
- Playwright (`npm install`) for the signup stages only; switch/callback use raw CDP

## Safety

Do not commit `data/`, `accounts.json`, cookie JSON files, screenshots, OTP codes, or passwords. Secrets go in environment variables (`AWS_QUICK_OTP`, `AWS_QUICK_PASSWORD`), never in chat logs if you can avoid it.
