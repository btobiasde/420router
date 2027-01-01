# Access and share links

There are three ways to give someone else access, from least to most:

| Way | For | What they get |
| --- | --- | --- |
| [Share link](#share-links) | the person who uses a key | usage, limits and the key itself, without a login |
| User login | a person with their own keys | their own keys, spending and limits |
| [Operator login](#operators) | someone who helps to run the router | usage of everyone, combos and adding providers |

## Share links

A share link opens a page for one API key: requests, tokens, cost and cache hit rate, a chart by model, the key's spend limits and its latest requests. It needs no login.

Create one under **API keys** with **Share link** in the menu of a key, or under **People and spend** for keys that belong to an account. The tab **Share links** on the Endpoint page lists all links. There you can copy a link again, change when it expires, or revoke it.

### Set up a client

1. Open the link and choose your app under **Client setup**. Claude Code Desktop and Claude Code CLI have different instructions.
2. Check the operating system and select a model. The list uses the router's local catalog and respects the key and account restrictions. If no model is listed, ask the sender to check access.
3. Follow the steps for your app. Copy the individual fields, commands or configuration using the buttons, then send a message and check **Recent requests**.

For Claude Code CLI, **Try once** starts a session in your terminal. **Save for later** shows how to update your settings file. The preview masks the key, but the copy button includes the real key. Keep it out of chat, Git and shared terminal history.

![Share page of a key](screenshots/share-page.png)

Good to know:

- Anyone with the link can also reveal the key and regenerate it. Treat it like the key itself.
- A key has one active link. Creating a new one stops the old one at once.
- The secret is the part after `#`. Browsers do not send it to the server with the page address, so it does not show up in access logs.
- The router checks a link against a hash. It also keeps an encrypted copy, so that admins can show the link again. The encryption key comes from `JWT_SECRET`. If you change that value, existing links keep working but can no longer be shown.
- Links from older versions can be shown again after they have been opened once.

![Share links on the Endpoint page](screenshots/share-links.png)

## Operators

An operator is a login for someone who helps you, but should not be able to break anything. Create it under **People and spend > Users > New user** with the role **Operator**.

| Operators can | Operators cannot |
| --- | --- |
| see usage, costs and failed requests of all keys and accounts | see or create API keys and share links |
| see combos | create, change or delete combos |
| add accounts and custom providers | edit, switch off, reorder or delete providers and accounts |
| test an account | open settings, token savers, sessions or user management |

![What an operator sees](screenshots/operator.png)

New accounts are placed behind the existing ones, and an operator cannot replace an account that already exists. Providers that need their own server address or a file from the server, such as Azure, GitLab, Cursor or Kiro, have to be added by an admin.

The rules are enforced on the server with an allowlist in `src/lib/auth/operatorPolicy.js`. A new API route is closed for operators until it is added there. Locking a user or changing the role ends their sessions at once.
