# Prompt caching

Providers bill the part of a request they already know at a fraction of the input price. On Anthropic a cache read costs 0.1x, writing the same tokens for an hour costs 2x. In long coding sessions the cache decides most of the bill, so 420router protects it, shows when it was lost and can keep it alive during a break.

## Why was the cache lost?

A **rewrite** is a request that writes a large part of the conversation to the cache again (more than 30,000 tokens and more than 30 percent of the prompt). The **Sessions** page shows them per conversation, and the drawer of a session lists the last 20 with their cause:

| Cause | Meaning |
| --- | --- |
| First request | A new conversation, there was nothing to read |
| Large new content | Earlier turns were read, a big file or tool result was added |
| Cache expired | The pause was longer than the cache lives |
| Tools or system prompt changed | For example an MCP server connected in the middle of a session |
| Client changed an earlier message | For example old tool outputs were cleared |
| Another account | The conversation moved to an account without its cache |
| Settings changed | Thinking, effort or tool choice |
| Prefix unchanged | Nothing changed in the request, the provider wrote again |

To find the cause, the router compares each request with the previous one of the same conversation. It keeps hashes, sizes and positions in memory, never content.

## Cache keep-alive

Anthropic forgets a conversation one hour after its last use. Coming back after 65 minutes means paying for the whole context again. With keep-alive the router repeats the last request shortly before the hour is over and hangs up once the provider has read the cache. That read starts a new hour.

Keep-alive is **off by default**. Switch it on under **Sessions > Cache keep-alive**.

| Setting | Default | Meaning |
| --- | --- | --- |
| Ping after idle minutes | 55 | 10 to 58, the cache lives 60 minutes |
| Pings per pause | 1 | Each ping extends the cache by up to an hour |
| Minimum context | 200,000 tokens | Smaller conversations are cheap to write again |
| Excluded keys | none | Conversations of these keys are never pinged |

In the list of warm conversations you can ping one right away, keep it warm for 4, 12 or 24 hours, or stop its pings. The session drawer offers the same.

### Is it worth it?

A ping costs one cache read (0.1x) of the context. A rewrite costs 2x. One ping therefore pays off if at least one in about 20 pauses ends with you coming back in the extra hour. More pings cover longer breaks but also cost money for every conversation you never return to, so start with one.

### Good to know

- Only conversations on Anthropic are pinged, other providers do not document how long their cache lives.
- The last request of a qualifying conversation is kept **in memory only**, compressed and limited to 512 MB in total. Nothing is written to disk. After a restart a conversation is covered again from its next request.
- A ping uses the account that holds the cache. Its locks, usage caps and usage hours apply, and no other account steps in.
- Pings are booked like any request, under the endpoint `/keepalive` and the client `keepalive`. They count towards spend limits.
- If three pings within an hour find no cache, keep-alive pauses itself for an hour and says so on the page.
