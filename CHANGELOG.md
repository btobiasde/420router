# Changelog

## 1.1.0

First public release of 420router, based on 9Router 0.5.119.

### Added

- New dashboard with an overview page, live view, sessions and errors
- Accounts, templates, monthly USD limits, share links and an audit log
- Usage hours and usage caps per provider account
- Agent limits per provider and per model
- Speed probes and a page for all subscription limits
- Login through Discord and Discord alerts for early limit resets
- Usage rollups, so statistics stay fast with hundreds of thousands of requests

### Fixed

- Usage statistics no longer contain full API keys
- Gemini Web requests no longer fail on an undefined variable
- Nested database transactions work on Node.js versions before 22.16

The history before this release is in the [9Router changelog](https://github.com/decolua/9router/blob/master/CHANGELOG.md).
