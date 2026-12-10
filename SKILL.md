---
name: aws-quick
description: >-
  注册 AWS Quick 账号、在已打开的 Chrome 里用已保存 cookie 切换账号，或从桌面端登录/授权地址拿到 127.0.0.1 回调时使用。
---

# AWS Quick

从账号注册、切换账号，到拿桌面端回调地址，都走本 skill 的脚本。仓库根目录就是 skill 目录。

```bash
cd <本 skill 目录>
npm install
node scripts/aws-quick.mjs <command>
```

| 命令 | 作用 |
| --- | --- |
| `status` | 看当前登录账号，以及哪些账号已经存了 cookie |
| `register [--email x]` | 在独立 Chrome（默认端口 9333）里开始注册下一个账号，停在邮箱验证码 |
| `otp` | 填 6 位验证码，从环境变量 `AWS_QUICK_OTP` 读取 |
| `password` | 填密码，从环境变量 `AWS_QUICK_PASSWORD` 读取 |
| `skip` | 跳过欢迎页和引导，停在聊天页 |
| `save 001\|003` | 把当前浏览器里的 AWS cookie 存成这个账号 |
| `switch 001\|003` | 用已保存的 cookie 切换账号 |
| `callback '<url>'` | 打开登录/授权地址，有 Allow access 就点，输出 127.0.0.1 / localhost 回调 |

## 适用对象

任意本机 coding agent 或人工操作都可以用。不依赖 Grok Bot、保险柜登录 id、Secure Form，或固定的 `/workspace` 路径。

## 安装与本地数据

1. `npm install`（注册阶段需要 Playwright；切换和回调只用 CDP）。
2. 准备账号表：
   ```bash
   mkdir -p data
   cp accounts.example.json data/accounts.json
   ```
   按自己的邮箱和 AWS 账户号改 `data/accounts.json`。真实 cookie、账户表、Chrome user-data 都放在数据目录里，**不要提交到 git**。
3. 数据目录解析顺序：
   - 环境变量 `AWS_QUICK_DATA`（若已设置）
   - 若本机仍存在 `/workspace/aws-quick-profiles/accounts`，沿用该目录（兼容旧布局）
   - 否则用 skill 旁的 `data/`（已在 `.gitignore`）

Cookie 文件形如 `accounts/awsquick001.json`，权限建议 `0600`。

## 环境变量

| 变量 | 作用 | 默认 |
| --- | --- | --- |
| `AWS_QUICK_DATA` | 本地数据根目录 | 见上文 |
| `AWS_QUICK_EMAIL_DOMAIN` | 自动生成下一个邮箱时的域名 | `example.com` |
| `AWS_QUICK_EMAIL_PREFIX` | 邮箱本地部分前缀 | `awsquick` |
| `AWS_QUICK_DISPLAY_NAME` | 注册时填写的显示名 | `Operator` |
| `AWS_QUICK_OTP` | 6 位邮箱验证码 | （必填，跑 `otp` 时） |
| `AWS_QUICK_PASSWORD` | 注册密码 | （必填，跑 `password` 时） |
| `AWS_QUICK_CDP` | 覆盖当前命令使用的 CDP 地址 | 视命令而定 |
| `AWS_QUICK_DESKTOP_CDP` | 桌面 Chrome（switch / callback / save） | `http://127.0.0.1:9241` |
| `AWS_QUICK_SIGNUP_CDP_PORT` | 注册用独立 Chrome 端口 | `9333` |
| `AWS_QUICK_CHROME` | 启动注册 Chrome 时的可执行文件 | 自动探测常见路径 |

验证码和密码只通过环境变量交给脚本，不要写进聊天记录，脚本也不会打印这些值。

示例：

```bash
export AWS_QUICK_EMAIL_DOMAIN=example.com
export AWS_QUICK_EMAIL_PREFIX=awsquick
export AWS_QUICK_DISPLAY_NAME=Operator
```

## Chrome / CDP 规则

- **注册**：独立 Chrome，默认调试端口 `9333`。`register` 在端口无响应时，会用空的 `cdp-profile-register` 用户目录启动，**不加** `--incognito`。整段注册期间不要关这个窗口。
- **切换 / 保存 cookie / 回调**：接到**已经打开**的桌面 Chrome（默认 `9241`）。不要为这些命令新开无头浏览器；新开的浏览器 cookie 是空的，换不到现有窗口。
- 脚本结束时**不**调用 `browser.close()`，也不要点 Sign out。
- 切换只删除、只写入 AWS 相关站点 cookie，不清其他网站 cookie。
- 不要用「每个账号一个长期独立 Chrome profile」来切换；本 skill 采用的是在同一桌面 Chrome 里 **clear-and-restore cookie**。

启动桌面 Chrome 示例（端口按你的环境改）：

```bash
google-chrome --remote-debugging-port=9241 --user-data-dir="$HOME/.aws-quick-desktop" --no-first-run
```

## 不要用带旧账号 cookie 的浏览器注册

已打开的桌面浏览器里可能残留其他 AWS Quick 账号的 cookie。刷新或打开注册地址会进到旧账号。不要用桌面端口做 `register`。

## 注册步骤

1. `node scripts/aws-quick.mjs register`  
   未传 `--email` 时，按已有序号生成下一个  
   `{prefix}{NNN}@{domain}`。  
   注册地址：`https://signup.aws.amazon.com/billing/signup/service?app=AmazonQuickSuite&tier=free`  
   若打开后直接进了某个已登录的 Quick 首页，说明 cookie 没清干净，停下来，不要在旧账号里继续。
2. 验证码 6 位、约 30 分钟有效。由操作者从邮箱取出后注入环境变量（不要刷新注册页）：
   ```bash
   AWS_QUICK_OTP=123456 node scripts/aws-quick.mjs otp
   ```
3. Create your password 页：
   ```bash
   AWS_QUICK_PASSWORD='...' node scripts/aws-quick.mjs password
   ```
4. 免费档。不绑卡，不选付费，营销勾选按自己需要处理。
5. 欢迎页和后续引导：
   ```bash
   node scripts/aws-quick.mjs skip
   ```
6. 成功标准：聊天页邮箱是新邮箱。把邮箱、账户号记进 `data/accounts.json`，再从注册用 Chrome 保存 cookie：
   ```bash
   AWS_QUICK_CDP=http://127.0.0.1:9333 node scripts/aws-quick.mjs save 00N
   ```

## 切换和回调

- `node scripts/aws-quick.mjs switch 00N`：先尽量把当前账号 cookie 写回磁盘，再清 AWS cookie，写入目标账号 cookie，并打开该账号聊天页。
- 操作者发来桌面登录或 OIDC 授权地址后，**只跑一次** `callback`：
  ```bash
  node scripts/aws-quick.mjs callback 'https://...'
  ```
- 页面上有 **Allow access** 就点。最终交付物**只有** `127.0.0.1` 或 `localhost` 回调地址（脚本 JSON 里的 `callbackUrl`）。本机若显示连接被拒绝，通常是因为监听该端口的桌面端在另一台电脑上，地址本身仍可交给那边使用。
- 每次重新打开授权地址都会发新的 `code`。不要为了测试再重放操作者已经要的那条授权 URL。

## 已知行为（诚实说明）

这些现象在现网注册页上出现过，脚本只做了有限防护：

- `register` 有时会在姓名页之前结束，并报告 `stage: unknown`。
- `otp` / `password` 可能已经点过 Continue，但 JSON 仍报 `unknown`（页面文案未匹配到已知阶段）。
- 旧版曾在找到 **0** 个密码框时仍点 Continue；当前脚本在 `passwordFields === 0` 时**不会**点 Continue。
- `skip` 可能被加载遮罩挡住点击；失败时会把原因写进 `skipped`。

## 速度

能脚本化的点击不要拆成多次浏览器代理往返。唯一必须等操作者的是 6 位邮箱验证码。
