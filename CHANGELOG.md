# Changelog

## 1.25.0 (2027-01-01)

### Added

- What's new: every version with its changes is in the settings under System and about
- Report a bug: a link in the menu, the settings and the search opens a GitHub issue with the version filled in
- The search finds every page, tab and setting, all providers, accounts, combos, API keys and tools, in English and German and with small typos. A setting opens right where it is

### Changed

- Settings are one page with sections that switch at once. Every change says whether it was saved, and a failed one goes back to the old value
- The overview loads its chart library later, and pages that were open before show their last numbers at once
- Testing the OIDC login no longer saves the form
- The button to shut down the router is gone, the server had it disabled

### Fixed

- Providers, Combos and the overview no longer jump while loading, and the tabs on a phone have their place from the start
- The Providers page no longer builds its content twice after a reload
- Switches and input fields have a name for screen readers
- The menu at the top right closes with Escape

## 1.24.0 (2027-01-01)

### Added

- New Limits page. All providers with their limits on the left, the chosen one with accounts, models and speed on the right, and an overall status on top
- An estimate of how long each limit or balance lasts at the current pace
- What uses a limit: the models of the last 24 hours with their share, effort and API keys
- Rules for a model on the Limits page: cap its effort or send it somewhere else, until the limit resets or until the rule is removed. They reach the model inside combos as well
- Tokens per second and time to the first token per provider, model and account, for an hour, a day or a week
- Plan and balance of OpenScale, DeepRelay and API Volta accounts
- Custom providers show their own logo

### Changed

- Auto Spread follows the order of the steps. A plan behind a step without a limit waits until the steps before it are full or limited
- The filters and sort options on the Limits page are gone. The list shows everything, what runs out first is on top

### Fixed

- An exhausted DeepRelay plan pauses until the time the provider reports and returns on its own
- A plan with all agent slots busy no longer counts as depleted
- The Claude logo has no white corners in dark mode

## 1.21.0 (2026-12-31)

### Added

- A page for free models at OpenRouter, OpenCode Zen and OpenCode Go. It is checked every hour, shows what is left of each limit, and each model can be tested and put into a combo. Guide in `docs/free-models.md`
- Agent limit per account, asked for when a key is added and changed with one click in the account table

### Changed

- The navigation has 12 entries instead of 20. Related pages are tabs in the header, old links keep working
- The overview starts with the accounts: agents running, speed, plan left, errors and state
- Used combos come first, account names replace counts, and steps that are off are folded
- All row menus use one component that opens next to its button and is never cut off by a table

### Fixed

- Auto Spread treated a provider with a plan limit and one account as an overflow account
- The limits headline names the limit that runs out first, not always the weekly one
- The Combos page no longer waits for the search for newer models
- `/dashboard/media-providers` returned 404

## 1.19.1 (2026-12-30)

Version numbers now follow the router this repository is built from, so 1.16 to 1.18 are left out here.

### Added

- Message threads to Anthropic. A Claude conversation over 500 KB continues as a thread, so a turn sends only its new messages. Measured with 40 MB of screenshots: first token after 2.0 s instead of 4.3 s, same tokens and cache hits. Switch off with `UPSTREAM_THREADS=off`
- Message threads for clients. `/v1/messages` accepts the `thread` field for every provider and combo, Claude Code uses it with `CLAUDE_CODE_TETHER_LIVE=1`. Switch off with `MESSAGE_THREADS=off`
- A new container can take over running conversations from the one it replaces, with `DRAIN_TOKEN`
- Guide in `docs/threads.md`

### Fixed

- Screenshots that Claude Code replaces with a note in long conversations are put back, so the prompt cache is not rewritten
- Tool outputs that Kilo Code and OpenCode clear are restored on Claude up to 750K tokens of context
- GPT models no longer fill in every optional tool parameter. Tools go to the Responses API with `strict: false`
- A second complete but empty answer in a row is passed on instead of being reported as an interrupted stream
- A changed date in a long system prompt is reported as a changed system prompt, not as a cache problem of the provider

## 1.15.0 (2026-12-29)

### Added

- Interrupted answers are recovered for coding agents on `/v1/messages`. The router holds each turn until it is complete and retries up to three times, in combos with the next model or step first. Partial tool calls no longer reach the client
- Guide in `docs/recovery.md`

### Changed

- Covered requests show their text at the end of each turn instead of word by word, and retries can use additional tokens. `MESSAGE_RECOVERY=off` restores the previous behavior

## 1.14.0 (2026-12-28)

### Added

- Combos are built from steps. Each step has a model, optional accounts and an on/off switch, and shows whether it is ready, full or limited. The same model can appear in several steps
- New combo strategy Auto Spread: parallel agents share the accounts of a combo, and each conversation stays on the account that holds its prompt cache. Places survive a restart
- Effort limit per combo. Requests above it are lowered, lower efforts stay as they are
- OneProvider as a provider, with balance, prices and model list. Claude models use the Anthropic endpoint. Tested against a mock server only
- Guide for combos in `docs/combos.md`

### Changed

- When all agent slots of a plan are taken, the request moves to the next free account at once instead of waiting at the provider. A full plan no longer locks the account or counts as an error, and conversations return to it when a slot is free

## 1.13.0 (2026-12-28)

### Added

- Share links now include setup instructions for Claude Code Desktop, Claude Code CLI, Codex, Cursor and other clients. Choose an app, operating system and model to get the matching settings or commands
- The model picker respects key and account restrictions without contacting upstream providers. The API key stays masked in configuration previews

## 1.12.6 (2026-12-28)

### Fixed

- Codex early resets now require two matching readings. A delayed response from the old window no longer undoes a confirmed reset in Limits
- Weekly Codex limits reported as the primary window are labeled Weekly in Limits and Discord and no longer trigger a 5-hour auto-ping

## 1.12.5 (2026-12-28)

### Fixed

- DeepSeek, OpenScale and OpenRouter now receive the effort level supported by the selected model and endpoint. OpenRouter also keeps explicit effort for models outside the local catalog
- Compatible providers show the thinking selector again. Copied model IDs and test requests include the selected suffix where supported
- Claude quota refreshes recover after a temporary failure. Session and weekly reset times also appear when the usage response reports them only in `limits`

## 1.12.4 (2026-12-27)

### Fixed

- Custom providers now receive explicit reasoning levels and off requests in the format of their endpoint, even for model names outside the catalog
- Combo members keep their own effort suffix on fallback. API key rules still take priority, and provider defaults no longer replace an explicit client choice
- Codex receives effort changes made during a conversation. Models with a dedicated `max` or `xhigh` variant no longer route to `high` instead

## 1.12.3 (2026-12-26)

### Fixed

- A combo whose models are all limited sends `Retry-After` with the time when the first of them works again. If one of them failed for another reason, no wait is sent

## 1.12.2 (2026-12-26)

### Fixed

- When every Codex account has reached its limit, the error message and `Retry-After` name the real reset, also for a weekly limit that is days away
- Requests turned away because every account is limited now count as errors on the Live page and under Usage > Errors. A request that another combo model answers does not count
- The Live page shows the plan limits of Codex accounts, and resets that are more than a day away show their date

## 1.12.1 (2026-12-26)

### Fixed

- Insights now prices long context and fast requests like the booked cost. A migration adds two columns to the usage rollup and the last 60 days are repaired in the background
- Request timings keep their own model, provider and account when several requests of a session run at the same time
- Large new content in a conversation is no longer reported as a provider cache rewrite
- A combo with one remaining member streams its answer right away
- Claude clients stay connected while a Codex model thinks without sending data
- Non-streaming answers from Codex keep the cached token count
- Codex accounts stay locked until the reported session reset, and a redeemed reset credit frees them at once
- A missing model returns 404 instead of 429
- Automatic speed probes pause for 15 minutes when a plan has ended

## 1.12.0 (2026-12-26)

### Added

- [Hybrid CLS-v2](integrations/hybrid_cls/README.md) for self-hosted text models, with optional per-connection controls, session caching and standard KV fallback. Disabled by default.
- Hybrid CLS reports under Usage with memory, prefill times, cache hits, spills and routing reasons by model and connection.

## 1.11.0 (2026-12-26)

### Added

- Fast mode for Claude and Codex: a switch per combo, and `speed: "fast"` from Anthropic clients also works on Codex models
- Guide for fast mode

### Changed

- GPT 6.3 Astra, 6.2 Astra and 6.2 Sol on Codex show the 872k context window that Codex accepts

### Fixed

- A refused fast mode request no longer counts as an account error, it is repeated at standard speed
- Fast requests are booked at the fast mode price

## 1.10.0 (2026-12-24)

### Added

- Cache keep-alive: the router can repeat the last request of a large Claude conversation shortly before its cache expires, with settings, statistics and controls per conversation on the Sessions page (off by default)
- Guide for prompt caching

### Changed

- A large new tool result is no longer counted as an unexplained cache rewrite

### Fixed

- The Errors page names the Claude limit and its reset instead of just "Error"
- A missing or retired model no longer marks the whole account as unavailable

## 1.9.0 (2026-12-24)

### Added

- Combos and aliases that point to an older or retired model get a suggestion on the Combos page, with one click to switch or ignore

## 1.8.0 (2026-12-24)

### Added

- Sessions show why a conversation was written to the prompt cache again

### Changed

- Clients receive the token counts of the provider unchanged, without the 2000 extra input tokens
- Heartbeats and dropped thinking blocks are logged less often

### Fixed

- Claude answers that the client cut off are booked with their received output instead of one token
- The upload time of a request includes the upload when a reverse proxy buffers it (`X-Upload-Time`)
- Requests to `/v1/v1/...` no longer appear as a second endpoint
- The retry after a token refresh keeps the stream mode of the first attempt

## 1.7.3 (2026-12-24)

### Fixed

- Thinking blocks of newer Claude models stay in the conversation history

## 1.7.2 (2026-12-24)

### Fixed

- The prompt cache survives when Kilo Code or OpenCode clear old tool outputs

## 1.7.1 (2026-12-24)

### Fixed

- Claude Code no longer stops with "The response stream was malformed": keep-alive pings are only sent between two events

## 1.7.0 (2026-12-23)

### Added

- Operators see the account limits read-only

## 1.6.0 (2026-12-23)

### Added

- About page in the settings with version, license and credits

### Changed

- The 420router name in the sidebar opens the repository

## 1.5.0 (2026-12-23)

### Added

- Share links can be created, shown again, extended and revoked from the Endpoint page
- Share page with a chart by model, cache hit rate, token mix and a 24 hour view
- Operator role: sees usage and combos and adds providers, but cannot delete or change anything
- Guide for share links and operators

### Fixed

- The share page can be scrolled
- The menu of an API key is no longer cut off in short lists

## 1.4.6 (2026-12-23)

### Fixed

- Reroute rules can point at custom providers by their prefix

## 1.4.5 (2026-12-23)

### Fixed

- Changing the effort inside a Claude conversation no longer throws away its prompt cache
- Kilo Code and OpenCode get Claude's full output limit, so large files are no longer cut at 32,000 tokens
- OpenAI clients see `length` when a Claude answer ends because the context window is full

## 1.4.4 (2026-12-23)

### Fixed

- Custom prompts with blank lines are no longer added again on every retry
- Custom prompts always follow the client's own system prompt, so the prompt cache stays valid
- The error page lists requests rejected by a key limit or an agent limit

## 1.4.3 (2026-12-23)

### Fixed

- Requests that are cancelled or break off mid-stream now appear in usage, costs and limits
- Requests cancelled by the client no longer count as failed in the session list

## 1.4.2 (2026-12-23)

### Fixed

- One-hour cache writes of Claude are billed at their real price, twice the input price

## 1.4.1 (2026-12-23)

### Fixed

- Claude clients see real token counts on OpenAI-compatible providers, so automatic compaction starts at the right time

## 1.4.0 (2026-12-23)

### Added

- Running conversations stay on the account that holds their prompt cache

### Fixed

- Claude Code requests to other Claude-format providers keep a stable prompt prefix
- The last use of a model or key shows the exact time right after midnight

## 1.3.4 (2026-12-23)

### Added

- Guides for limits, resets and peak prices

### Fixed

- Spend limits and model restrictions written with a router id such as `cc/claude-opus-5-6` now apply

## 1.3.3 (2026-12-23)

### Fixed

- Tool results of Claude conversations are written to the prompt cache once instead of twice

## 1.3.2 (2026-12-23)

### Fixed

- Compact requests keep the prompt cache: injected prompts and effort no longer change the cached prefix
- OpenAI-compatible providers report real usage with cached tokens instead of an estimate

## 1.3.1 (2026-12-22)

### Fixed

- Background services start with the server instead of with the first dashboard visit

## 1.3.0 (2026-12-22)

### Added

- Peak and off-peak prices by time of day, with Chinese public holidays
- Probe tasks for any chat provider, managed in the dashboard
- Models page with copyable ids, pinned models and new releases
- Event log for limit resets and reset tokens of Claude and Codex accounts
- Several Discord webhooks per alert

### Fixed

- Prices of Claude Opus 5.6 and Sonnet 5.6
- Claude 5.6 requests with forced tool use or disabled thinking no longer fail

## 1.2.0 (2026-12-22)

### Added

- Agent limits per provider and per model

## 1.1.0 (2026-12-22)

First public release of 420router, based on 9Router 0.5.119.

### Added

- New dashboard with an overview page, live view, sessions and errors
- Accounts, templates, monthly USD limits, share links and an audit log
- Usage hours and usage caps per provider account
- Speed probes and a page for all subscription limits
- Login through Discord and Discord alerts for early limit resets
- Usage rollups, so statistics stay fast with hundreds of thousands of requests

### Fixed

- Usage statistics no longer contain full API keys
- Gemini Web requests no longer fail on an undefined variable
- Nested database transactions work on Node.js versions before 22.16

The history before this release is in the [9Router changelog](https://github.com/decolua/9router/blob/master/CHANGELOG.md).
