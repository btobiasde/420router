# Changelog

## Unreleased

### Added

- Peak and off-peak prices by time of day, with Chinese public holidays
- Probe tasks for any chat provider, managed in the dashboard
- Models page with copyable ids, pinned models and new releases
- Event log for limit resets and reset tokens of Claude and Codex accounts
- Several Discord webhooks per alert
- Agent limits per provider and per model
- Guides for limits, resets and peak prices
- Running conversations stay on the account that holds their prompt cache
- Share links can be created, shown again, extended and revoked from the Endpoint page
- Share page with a chart by model, cache hit rate, token mix and a 24 hour view
- Operator role: sees usage and combos and adds providers, but cannot delete or change anything
- Guide for share links and operators
- About page in the settings with version, license and credits

### Changed

- The 420router name in the sidebar opens the repository

### Fixed

- Claude Code no longer stops with "The response stream was malformed": keep-alive pings are only sent between two events
- Reroute rules can point at custom providers by their prefix
- The share page can be scrolled
- The menu of an API key is no longer cut off in short lists
- Changing the effort inside a Claude conversation no longer throws away its prompt cache
- Kilo Code and OpenCode get Claude's full output limit, so large files are no longer cut at 32,000 tokens
- OpenAI clients see `length` when a Claude answer ends because the context window is full
- Custom prompts with blank lines are no longer added again on every retry
- Custom prompts always follow the client's own system prompt, so the prompt cache stays valid
- The error page lists requests rejected by a key limit or an agent limit
- Requests that are cancelled or break off mid-stream now appear in usage, costs and limits
- Requests cancelled by the client no longer count as failed in the session list
- One-hour cache writes of Claude are billed at their real price, twice the input price
- Claude clients see real token counts on OpenAI-compatible providers, so automatic compaction starts at the right time
- Claude Code requests to other Claude-format providers keep a stable prompt prefix
- The last use of a model or key shows the exact time right after midnight
- Compact requests keep the prompt cache: injected prompts and effort no longer change the cached prefix
- Tool results of Claude conversations are written to the prompt cache once instead of twice
- OpenAI-compatible providers report real usage with cached tokens instead of an estimate
- Prices of Claude Opus 5.6 and Sonnet 5.6
- Spend limits and model restrictions written with a router id such as `cc/claude-opus-5-6` now apply
- Background services start with the server instead of with the first dashboard visit
- Claude 5.6 requests with forced tool use or disabled thinking no longer fail

## 1.1.0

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
