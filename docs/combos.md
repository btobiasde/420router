# Combos

A combo is one model name for a chain of models. Clients ask for the combo, and the router picks the model and the account.

## Steps

Open **Combos > Edit** to build the chain. Each step has:

- **Model**: the same model can appear in several steps
- **Accounts**: all accounts of the provider, or only selected ones
- **On/off switch**: a step that is off keeps its settings and is not used

The dot next to a step and its accounts shows whether they are ready, full or limited right now.

With the fallback strategy, steps are tried from top to bottom. A step whose accounts are full or limited is skipped at once if another step follows. If all later steps fail as well, because of limits, missing credit or server errors, the request waits for a free slot in the full step.

Example for a plan with a fixed number of agents and a prepaid key behind it:

| Step | Model | Accounts |
| --- | --- | --- |
| 1 | `os/deepseek-v4.1-flash` | plan key |
| 2 | `os/deepseek-v4.1-flash` | pay-as-you-go key |
| 3 | `ocg/deepseek-v4.1-flash` | all accounts |

Good to know:

- Routing rules that rewrite a model do not apply to steps with selected accounts.
- The context size reported for a combo is the smallest of its steps.

## Effort limit

**Effort limit** is the highest reasoning effort a combo may ask for: `xhigh`, `high`, `medium` or `low`. Higher requests are lowered to it. Lower efforts, no effort and "none" stay as they are.

Some providers do not know every level and would round it up. The router then uses the highest level they have below the limit. The limit also applies to an effort set by a key rule or a model suffix.

## Auto Spread

With the strategy **Auto Spread**, parallel agents share the accounts of a combo. Every conversation gets a place on one account and stays there, because a prompt cache belongs to one account. A large conversation that moves has to be read again in full.

The roles follow from the chain:

- Accounts with agent slots share the agents. Set them as **Max concurrent agents** in the settings of an account ([guide](limits.md#agent-slots-of-an-account)).
- When their slots are taken, the steps without slots take over in the order of the chain.
- The last step is the reserve if it has no slots. It is used last, and no agent stays there.
- If no account in the chain has slots, all accounts share the agents evenly.

A conversation keeps its place during short breaks and moves only when its account is limited, failing or full. New agents avoid an account with many errors or slow answers while others have room. Places are stored, so agents find their account again after a restart.

The combo list shows how many agents each account has, with their client, context size and state.
