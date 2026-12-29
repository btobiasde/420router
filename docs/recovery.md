# Recovery of interrupted answers

A provider can drop the connection in the middle of an answer. A coding agent then stops with an error, or works with half a tool call. 420router holds each turn back until it is complete. If the stream breaks, the router asks again and the agent only sees the finished answer.

## What happens

1. The router collects the answer and sends a ping every 15 seconds, so the client does not time out.
2. If the turn is complete, it goes to the client in one piece.
3. If it was cut off, empty or contains broken tool arguments, the router discards it and tries again, up to 3 times after 0.5, 1.5 and 4 seconds.
4. If no attempt succeeds, the client gets a single error and no partial tool call.

In a combo, a retry prefers the next model or step. Each attempt goes through the same access rules, spend limits and agent slots as a new request.

## Which requests are covered

Streaming requests to `/v1/messages` from Claude Code, or from any client that sends its own tools. These stay as they were:

- requests without streaming and all other endpoints
- requests with hosted tools, MCP servers or a container, because the provider may already have run something

An answer that ends with a refusal, at the token limit or at a stop sequence is not repeated. Neither is a request the provider rejected.

## Good to know

- Text appears **at the end of each turn** instead of word by word.
- A retry can cost **additional tokens**, because the provider may bill the interrupted attempt.
- Answers are held in memory only, up to 32 MB per request and 128 MB in total. Above that the router passes the stream on without further retries.

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `MESSAGE_RECOVERY` | on | `off` turns recovery off and streams word by word again |
| `MESSAGE_COMPATIBLE_IDLE_MS` | `90000` | Time without progress after which a stream from an OpenAI compatible provider counts as interrupted |
