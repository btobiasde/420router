# Limits

420router has limits on four levels. They work together, and the strictest one wins.

| Level | Protects | Where |
| --- | --- | --- |
| [Spend limits](#spend-limits) | your budget, per person or team | Access |
| [Key rules](#key-rules) | a single API key | Endpoint |
| [Agent limits](#agent-limits) | a provider or model from too many parallel requests | Providers > a provider |
| [Usage caps and usage hours](#usage-caps-and-usage-hours) | a subscription account | Providers > a provider > an account |

## Spend limits

An account under **Access** stands for a person, team or project and can own several keys. Its rules apply to all of its keys together.

A rule has three parts:

- **Scope**: everything, one provider or one model
- **Amount**: US dollars at list price
- **Period**: day, week or month in UTC, weeks start on Monday

An account can have up to 50 rules, for example $150 per month overall, but at most $15 per day for `cc/claude-opus-5-6`. In addition you can block providers and models, or allow only selected ones. Write a model the way clients send it (`cc/claude-opus-5-6`), or without the prefix to cover it at every provider. Templates store a set of rules that you can apply to new accounts.

When a rule is reached, the request gets status 429 with the rule and the time of the reset:

```
Daily limit for cc/claude-opus-5-6 reached ($15.00). Resets Dec 23, 00:00 UTC.
```

Good to know:

- Spend is read at most every 15 seconds, and requests that are already running finish. An account can therefore end slightly above its limit.
- Keys without an account and keys of an admin have no spend limit.
- Subscription accounts are counted at list price as well, so the limit measures use and not your invoice.

![Spend limits of an account](screenshots/spend-limits.png)

## Key rules

Each key can have its own rules:

- requests per minute
- allowed models and combos
- a forced model, whatever the client asks for
- a fixed reasoning effort
- an additional system prompt

## Agent limits

An agent limit is the number of chat requests that may run at the same time. You can set one for a whole provider and one for each of its models. Both apply.

When a limit is reached:

- a **combo** moves on to its next model at once
- a **direct request** waits up to 30 seconds for a free slot, in order of arrival, and then gets status 429 with `Retry-After`
- a request with the header `X-Wait-For-Slot: false` does not wait

A full limit never locks an account. Slots are counted in memory, so a restart begins at zero. One coding agent can send several requests at once, for example through subagents, and then uses several slots.

![Agent limits of a provider](screenshots/agent-limits.png)

## Usage caps and usage hours

**Usage caps** are available for Claude accounts. The router stops using an account at a percentage of its 5-hour or weekly limit and takes the next account. You can allow a capped account to help out when every other account is capped too.

**Usage hours** are for accounts that belong to somebody else. The router uses the account only on the days and at the times you allow.

- **Owner's share**: keeps a part of the weekly limit for the owner until the next weekly reset. Works with providers that report a weekly limit, such as Claude, Codex, OpenCode Go, Kimi and GLM.
- **Fresh session**: stops early enough for the owner to start with a new 5-hour session.
- **Exceptions**: allow or block the account until a certain time.

Outside its hours the router uses the next account or combo model. Answers that are already running finish.
