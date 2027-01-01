<div align="center">

# 420router

**A self-hosted LLM gateway for Claude Code, Codex and Cursor**

420router routes requests across 150+ providers through OpenAI-compatible and Anthropic APIs.<br>Switch models without changing client settings, set spending limits and track usage by API key.

[![License: MIT](https://img.shields.io/badge/license-MIT-34e2a0.svg)](LICENSE)
![Node](https://img.shields.io/badge/node-22%2B-34e2a0.svg)
![Providers](https://img.shields.io/badge/providers-150%2B-34e2a0.svg)
![Tests](https://img.shields.io/badge/tests-5%2C800%2B-34e2a0.svg)

[Quick start](#quick-start) · [Highlights](#highlights) · [All features](#all-features) · [Architecture](#architecture) · [Configuration](#configuration) · [Origin](#origin-and-credits)

<img src="docs/screenshots/overview.png" alt="420router overview page" width="900">

</div>

## Why 420router

- **Automatic failover:** choose the next account or model to try when a provider is down or rate-limited.
- **Spend controls:** set daily, weekly or monthly budgets by team, provider or model.
- **Subscription tracking:** see what is left of every plan, how long it lasts, and early resets of Claude and Codex.
- **Local storage:** the gateway runs as one Node.js process with SQLite. No external database or queue is required.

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
3. Create a key under **API keys**.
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

The dashboard has setup guides for the other clients under **Connect a tool**.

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

## Highlights

### See what runs out first

The Limits page shows every provider with what is left of its plan and how long it lasts at your pace. What runs out first is on top. For each provider you see the models that use it up, and you can cap the effort of a model or send it somewhere else until the limit resets.

<img src="docs/screenshots/limits.png" alt="Limits page with all providers and the accounts of the chosen one" width="900">

[Read more about the Limits page](docs/limits.md#the-limits-page)

### Limits on every level

Set dollar limits per day, week or month for everything, one provider or one model. Limit how many agents run at the same time. Keep a share of a borrowed subscription for its owner. When a provider or model reaches its limit, a combo moves on to its next model, so the client still gets an answer.

<table>
<tr>
<td width="50%"><img src="docs/screenshots/spend-limits.png" alt="Dollar limits of an account by month and by model"></td>
<td width="50%"><img src="docs/screenshots/agent-limits.png" alt="Agent limits for a provider and its models"></td>
</tr>
</table>

| Limit | Applies to | Example |
| --- | --- | --- |
| Spend | person, team or project | $150 per month, but $15 per day for Opus |
| Agents | provider and model | 8 requests at once, 4 of them for Opus |
| Usage cap | Claude account | stop at 80 % of the weekly limit |
| Usage hours | borrowed account | weekends only, keep 60 % for the owner |
| Key rules | API key | 60 requests per minute, selected models only |

[Read more about limits](docs/limits.md)

### Claude and Codex resets

420router notices when a weekly limit is reset, also when that happens days early, and when an account receives a reset token. You see the next reset of every account, redeem tokens with a click and get early resets as Discord alerts on as many as 10 webhooks.

<img src="docs/screenshots/events.png" alt="Events page with next resets, early resets and reset tokens" width="900">

[Read more about resets and events](docs/resets.md)

### Every new model, ready to copy

The Models page lists the main models of your accounts with the exact id to copy. New releases appear on their own, with a note whether your router can use them right away.

<table>
<tr>
<td width="50%"><img src="docs/screenshots/models.png" alt="Main models with copy buttons, prices and context size"></td>
<td width="50%"><img src="docs/screenshots/releases.png" alt="New releases with their status"></td>
</tr>
</table>

### Prices that know the time

DeepSeek and others charge double at peak hours. 420router bills each request with the rate of its time, and you can set peak hours for any model yourself.

<img src="docs/screenshots/peak-pricing.png" alt="Pricing page with peak and off-peak rates" width="900">

[Read more about peak prices](docs/pricing.md)

### Measure speed yourself

Probe tasks send a short prompt on a schedule and record the time to the first token and the tokens per second, for any chat provider and account.

<img src="docs/screenshots/probes.png" alt="Probe tasks with tokens per second" width="900">

## All features

### Routing

- **150+ providers** through API keys, OAuth accounts or any OpenAI or Anthropic compatible URL
- **Combos**: one model name for a chain of models, with fallback, auto spread, round robin, smart routing or fusion ([guide](docs/combos.md))
- **Steps** in a combo: pick the accounts, switch steps on and off and see which ones are ready
- **Free models**: a list of everything that costs nothing, with what is left of each limit ([guide](docs/free-models.md))
- **Auto Spread**: parallel agents share your accounts, and each conversation stays where its prompt cache is ([guide](docs/combos.md#auto-spread))
- **Effort limit** per combo, so no client asks for more reasoning than you want ([guide](docs/combos.md#effort-limit))
- **Fast mode** for Claude and Codex models, per combo or requested by the client ([guide](docs/fast-mode.md))
- **Model updates**: combos and aliases that point to an older or retired model get a one-click suggestion
- **Several accounts per provider**, with priorities, sticky sessions and automatic failover on rate limits
- **Long conversations**: only the new messages of a turn are uploaded, so the first token comes sooner even with many screenshots ([guide](docs/threads.md))
- **Recovery of interrupted answers**: if a provider drops the connection, the router asks again and the agent keeps working ([guide](docs/recovery.md))
- **Format translation** between OpenAI Chat, OpenAI Responses, Anthropic Messages, Gemini and provider-specific protocols
- **Media**: images, video, speech, transcription, embeddings, web search and page fetch
- **Proxy pools** per account

### Hybrid CLS-v2 for local models

If you run your own model weights, [Hybrid CLS-v2](integrations/hybrid_cls/README.md) lets you compare compressed context with the standard KV cache. Track memory, cache hits and prefill latency under **Usage > Hybrid CLS**. Compression can lose details.

This optional Python service is off by default. It does not change hosted API requests or bills.

### Limits and access

- **Spend limits** in dollars by day, week or month, for everything, a provider or a model
- **Agent limits** per provider, per model and per account
- **Model rules** on the Limits page: cap the effort or reroute a model until its limit resets
- **Usage caps** and **usage hours** per account, with an owner's share and exceptions
- **Key rules**: requests per minute, allowed models, forced model, reasoning effort and an extra prompt
- **Accounts and templates**, and an audit log
- **Share links**: client setup, usage, charts and limits for one key, without a login ([guide](docs/access.md#share-links))
- **Operators**: logins that see usage and add providers, but cannot delete or change anything ([guide](docs/access.md#operators))
- **Login** with password, OIDC, SAML or Discord

### Subscriptions

- **History** for regular and early resets, reset tokens and reached weekly limits of Claude and Codex
- **Limits page** with the quota of all accounts, an estimate of how long they last, and reset tokens to redeem ([guide](docs/limits.md#the-limits-page))
- **Plans and balances** of OpenScale, DeepRelay, API Volta, OpenCode Go and others
- **Discord alerts** for early resets and new tokens, to several webhooks
- **Auto-ping** that starts the 5-hour window right after a reset or at fixed times

### Observability

- **Overview** with cost, cache hit rate, error rate and everything that needs attention
- **Live view and sessions**: running requests, tokens per second, history per coding session
- **Usage** by provider, model, key and client, still fast with hundreds of thousands of requests
- **Errors**: every failed upstream attempt, even if a fallback answered the request
- **Cache rewrites with their cause**: see why a conversation was billed in full again ([guide](docs/caching.md))
- **Speed tests** and the **Models page** with new releases
- **Peak and off-peak prices**, editable for every model

### Dashboard

- **Search** with Ctrl+K: every page, setting, provider, combo, key and tool, in English and German and with small typos
- **Settings** in one place, with the full version history and a link to report a bug
- **Works on a phone**, in light and dark mode
- **Accessible**: keyboard navigation and names for screen readers

### Token savings

- **Tool output compression** for `git diff`, `grep`, `ls`, logs and more
- **Cache-safe rewriting**, so compression does not break the provider's prompt cache
- **Warm cache routing**, a running conversation stays on the account that holds its cache
- **Cheap compaction**, compact requests read the cache instead of writing the whole context again
- **Cache keep-alive**: large conversations stay cached during a break ([guide](docs/caching.md#cache-keep-alive))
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
<tr>
<td><img src="docs/screenshots/search.png" alt="Search that opens a setting directly"></td>
<td><img src="docs/screenshots/settings.png" alt="Settings with version, bug report and version history"></td>
</tr>
</table>

<sub>All screenshots show invented demo data.</sub>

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
| `integrations/hybrid_cls` | Optional Python service for local model inference ([setup](integrations/hybrid_cls/README.md)) |
| `cli` | Optional command line launcher |
| `tests` | Vitest suite |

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

## Help and versions

- Found a bug? [Open an issue](https://github.com/btobiasde/420router/issues/new/choose). The link under **Settings > System and about** fills in your version.
- Every version is listed in the [changelog](CHANGELOG.md) and under [releases](https://github.com/btobiasde/420router/releases).

## Development

```bash
npm run dev                                       # http://localhost:20127
cd tests && npm install && npx vitest run         # tests
LIVE_TESTS=1 npx vitest run                       # also tests that call real providers
```

## Origin and credits

420router started as a fork of [9Router](https://github.com/decolua/9router) by decolua and its contributors, whose full commit history is part of this repository. It also contains work from [9router_wyx0](https://github.com/Wisyam/9router_wyx0) by Wisyam.

Since then it has been heavily edited and partly rewritten: a new dashboard, accounts and spend limits, agent limits, usage hours and caps, reset events, peak pricing, sessions, probes, error tracking, usage rollups and many fixes in the routing engine. It is maintained independently and is not affiliated with 9Router. Some internal names, such as the `~/.9router` data folder, are unchanged so that existing installations keep working.

## License

420router is [MIT licensed](LICENSE). The optional [Hybrid CLS-v2 dependency](integrations/hybrid_cls/README.md#license) is separately licensed under MITNC-1.0 and is not bundled.
