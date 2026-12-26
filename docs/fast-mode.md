# Fast mode

Anthropic and OpenAI offer some models in a fast mode: the same model with a higher output speed at a higher price. 420router can switch it on for a combo, passes it through for clients that ask for it and books it at the right price.

## Switch it on

**For a combo**: click the bolt next to the strategy on the **Combos** page. It appears when at least one model of the combo supports fast mode. Every request to this combo then runs fast. Members without fast mode run at standard speed.

**From the client**:

| Client sends | Claude models | Codex models |
| --- | --- | --- |
| `speed: "fast"` (Anthropic format) | Fast mode | Fast mode |
| `service_tier: "fast"` or `"priority"` (OpenAI format) | Standard speed | Fast mode |

A service tier is not turned into Claude fast mode on purpose: on a Claude subscription it would spend usage credits that nobody asked for.

## Supported models

| Provider | Models | Billing |
| --- | --- | --- |
| Claude | Fable 5.2, Mythos 5.2, Opus 5.5, Opus 5 (needs access from Anthropic) | 2x the price. Subscriptions pay from usage credits, which must be turned on at claude.ai |
| Codex | All chat models | Uses the limits of the ChatGPT plan faster |

Opus 5.6 has no fast mode on the Claude API. The router removes `speed` for models without fast mode, so the request does not fail.

## When fast mode is refused

Fast mode has its own limits. If the provider refuses a fast request, the router sends it again at standard speed right away. The account is not locked and the client gets a normal answer.

Fast mode then pauses for this account and model: 10 minutes after a rate limit, or longer if the provider asks for it, and 30 minutes when fast mode is not available, for example without usage credits. The pause avoids switching back and forth, because fast and standard requests do not share a prompt cache and each switch writes the conversation again.

## Costs

Fast requests are booked at twice the standard rate, including cache reads and writes, and count towards spend limits like that. The log marks them with `FAST`. The cost estimate on the Insights page does not know the speed yet and shows fast requests at the standard price.

## Claude Code

`/fast` checks with Anthropic whether fast mode is available before it offers it. Behind a gateway with only `ANTHROPIC_AUTH_TOKEN` set, this check fails. According to the [Claude Code documentation](https://code.claude.com/docs/en/fast-mode), `CLAUDE_CODE_SKIP_FAST_MODE_ORG_CHECK=1` skips it.
