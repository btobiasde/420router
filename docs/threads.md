# Long conversations

Coding agents resend the whole conversation with every turn. With screenshots and large tool outputs that quickly reaches tens of megabytes, and most of the wait before the first token is the upload. The router shortens it in three ways.

## Message threads to Anthropic

A Claude conversation over 500 KB continues as a thread: the router sends only the new messages of a turn. Tokens, cache hits and answers stay the same. If Anthropic refuses a thread, the router sends the full request before the model starts, so nothing is lost.

It is on by default. Switch it off with `UPSTREAM_THREADS=off`.

## Message threads for clients

`/v1/messages` accepts the `thread` field for every provider and every combo. A client that supports it sends only its new messages to the router.

Claude Code uses it with:

```bash
export CLAUDE_CODE_TETHER_LIVE=1
```

Conversations stay in the memory of the router for one hour, up to 1 GB in total. Nothing is written to disk. A client that refers to an unknown conversation gets `thread_not_found` and sends everything once more. Switch it off with `MESSAGE_THREADS=off`.

## Removed screenshots and cleared tool outputs

Some clients replace old screenshots with a note or clear old tool outputs to save space. On Claude that rewrites the prompt cache, which costs more than it saves. The router puts the original content back while the conversation fits.

## Updates without losing the cache

With two containers behind a proxy, the new one can take over the conversations of the old one before it receives traffic. Set the same `DRAIN_TOKEN` in both, and `HANDOVER_URL` to the address of the running container. The data goes from container to container only.
