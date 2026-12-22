<div align="center">

# 420router

**One self-hosted endpoint for every AI provider, with fallback, quotas, spend limits and live observability.**

[![License: MIT](https://img.shields.io/badge/license-MIT-34e2a0.svg)](LICENSE)
![Node](https://img.shields.io/badge/node-22%2B-34e2a0.svg)
![Providers](https://img.shields.io/badge/providers-150%2B-34e2a0.svg)
![Tests](https://img.shields.io/badge/tests-5%2C300%2B-34e2a0.svg)

[Quick start](#quick-start) · [Features](#features) · [Architecture](#architecture) · [Configuration](#configuration) · [Origin](#origin-and-credits)

<img src="docs/screenshots/overview.png" alt="420router overview page" width="900">

</div>

Point Claude Code, Codex, Cursor or any OpenAI or Anthropic client at one URL. 420router picks the account, translates the format, keeps the prompt cache warm, falls back when something breaks and shows you what it cost.

## In production

Measured on our own instance over 100 days (13 September to 22 December 2026):

| | |
| --- | --- |
| **133 billion** | tokens routed |
| **754,000** | requests, 144,310 of them on the busiest day |
| **86 %** | of all prompt tokens served from the provider's cache, 93 % in the last 30 days |
| **10 ms** | median router overhead per request (p90 45 ms, p99 307 ms) |
| **59 models** | from 13 providers in use |

## Quick start

You need Node.js 22 or newer.

```bash
git clone https://github.com/btobiasde/420router.git
cd 420router
npm install
npm run build
```

Set the secrets before the first start. The first start creates the admin account from `INITIAL_PASSWORD`.

```bash
export INITIAL_PASSWORD='choose-a-password'
export JWT_SECRET="$(openssl rand -hex 32)"
export API_KEY_SECRET="$(openssl rand -hex 32)"
export PORT=20128
node .next/standalone/custom-server.js
```

Keep `JWT_SECRET` and `API_KEY_SECRET` the same across restarts.

1. Open `http://localhost:20128` and log in as `admin`.
2. Add an account or API key under **Providers**.
3. Create a key under **Endpoint**.
4. Send a request:

```bash
curl http://localhost:20128/v1/chat/completions \
  -H "Authorization: Bearer YOUR_ROUTER_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model": "cc/claude-opus-5-6", "messages": [{"role": "user", "content": "Hello"}]}'
```

For Claude Code, set two variables:

```bash
export ANTHROPIC_BASE_URL=http://localhost:20128
export ANTHROPIC_AUTH_TOKEN=YOUR_ROUTER_KEY
```

The dashboard has setup guides for the other clients under **CLI Tools**.

<details>
<summary><b>Docker</b></summary>

```bash
docker build -t 420router .
docker run -d --name 420router -p 20128:20128 \
  -v 420router-data:/app/data \
  -e INITIAL_PASSWORD='choose-a-password' \
  -e JWT_SECRET="$(openssl rand -hex 32)" \
  -e API_KEY_SECRET="$(openssl rand -hex 32)" \
  420router
```

</details>

## Features

### Routing

- **150+ providers** through API keys, OAuth accounts or any OpenAI or Anthropic compatible URL
- **Combos**: one model name for a chain of models, with fallback, round robin, smart routing or fusion
- **Several accounts per provider**, with priorities, sticky sessions and automatic failover on rate limits
- **Usage hours**: share an account with its owner by allowing it only on certain days and times, with a weekly reserve that respects the provider's reset
- **Agent limits**: a maximum number of requests running at the same time, per provider and per model
- **Usage caps** per account, so the router stops before a subscription limit does
- **Format translation** between OpenAI Chat, OpenAI Responses, Anthropic Messages, Gemini and provider-specific protocols
- **Proxy pools** per connection

### Observability

- **Overview** with cost, cache hit rate, error rate and everything that needs attention
- **Live view and sessions**: running requests, tokens per second, history per coding session
- **Errors**: every failed upstream attempt, even if a fallback answered the request
- **Models page**: copy the exact id of every model, and see new releases and whether the router can use them yet
- **Events**: regular and early limit resets and reset tokens of Claude and Codex accounts
- **Probe tasks** you manage in the dashboard, measuring real tokens per second for any chat provider
- **Limits** of all subscriptions in one place, with Discord alerts for early resets to one or several webhooks
- **Peak and off-peak prices**: requests are billed with the rate valid at their time, built in for DeepSeek, OpenCode Go and others, editable for every model

### Access control

- **Accounts and templates** with their own keys, allowed models and monthly USD limits
- **Key rules**: forced model, reasoning effort and request limits
- **Login** with password, OIDC, SAML or Discord
- **Share links** for a key's usage, and an audit log

### Token savings

- **Tool output compression** for `git diff`, `grep`, `ls`, logs and more
- **Cache-safe rewriting**, so compression does not break the provider's prompt cache
- **Optional Headroom and prompt filters**

<table>
<tr>
<td width="50%"><img src="docs/screenshots/usage.png" alt="Usage page with tokens, cache and cost"></td>
<td width="50%"><img src="docs/screenshots/combos.png" alt="Combos with fallback chains"></td>
</tr>
<tr>
<td><img src="docs/screenshots/accounts.png" alt="Accounts with priorities and usage hours"></td>
<td><img src="docs/screenshots/errors.png" alt="Failed upstream attempts over time"></td>
</tr>
</table>

<sub>The screenshots show invented demo data.</sub>

## Architecture

```
client ── /v1/* ──► auth, limits ──► combo ──► account ──► translate ──► provider
                                       ▲          │
                                       └─ fallback ┘         usage, cost, errors ──► SQLite
```

| Path | Content |
| --- | --- |
| `src/app` | Next.js dashboard and API routes |
| `src/sse` | Request entry: authentication, combos, account selection |
| `open-sse` | Routing engine: providers, executors, translators, token savers |
| `src/lib/db` | SQLite storage, migrations and usage rollups |
| `cli` | Optional command line launcher |
| `tests` | Vitest suite |

Everything runs in one process with one SQLite file. There is no external database, queue or cache to operate.

### API

| Endpoint | Format |
| --- | --- |
| `/v1/chat/completions` | OpenAI Chat |
| `/v1/responses` | OpenAI Responses |
| `/v1/messages` | Anthropic Messages |
| `/v1beta/models/*` | Gemini |
| `/v1/embeddings`, `/v1/images/generations`, `/v1/videos/generations` | OpenAI |
| `/v1/audio/speech`, `/v1/audio/transcriptions` | OpenAI |
| `/v1/search`, `/v1/web/fetch` | Web search and page fetch |
| `/v1/models` | Available models with capabilities |

## Configuration

| Variable | Purpose | Default |
| --- | --- | --- |
| `INITIAL_PASSWORD` | Password of the first admin, required | |
| `ADMIN_USERNAME` | Name of the first admin | `admin` |
| `JWT_SECRET` | Signs dashboard sessions, required | |
| `API_KEY_SECRET` | Signs router keys, required | |
| `PORT` | Port of the server | `20128` in Docker |
| `DATA_DIR` | Folder for database and state | `~/.9router` |
| `AUTH_COOKIE_SECURE` | Set to `true` behind HTTPS | `false` |

[`.env.example`](.env.example) lists the rest. Everything else is configured in the dashboard.

### Security

- Put the router behind HTTPS before you expose it, and leave **Require API key** on.
- The database contains provider tokens. Protect the data folder and its backups.
- Some providers do not allow their subscriptions to be used through a proxy. The dashboard warns you there; check the terms of your provider.

## Development

```bash
npm run dev                                       # http://localhost:20127
cd tests && npm install && npx vitest run         # tests
LIVE_TESTS=1 npx vitest run                       # also tests that call real providers
```

## Origin and credits

420router started as a fork of [9Router](https://github.com/decolua/9router) by decolua and its contributors, whose full commit history is part of this repository. It also contains work from [9router_wyx0](https://github.com/Wisyam/9router_wyx0) by Wisyam.

Since then it has been heavily edited and partly rewritten: a new dashboard, accounts and spend limits, usage hours and caps, sessions, probes, error tracking, usage rollups and many fixes in the routing engine. It is maintained independently and is not affiliated with 9Router. Some internal names, such as the `~/.9router` data folder, are unchanged so that existing installations keep working.

## License

[MIT](LICENSE)
