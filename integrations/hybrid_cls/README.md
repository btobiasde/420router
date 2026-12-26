# Hybrid CLS-v2 for self-hosted language models

[Hybrid CLS-v2](https://github.com/Symbolia-Assurance/hybrid-cls-v2) compresses long prompts into model adapters and a smaller cache of selected tokens. This optional Python service lets 420router switch between CLS and the standard KV cache for each request. It supports text chat with JSON or SSE streaming.

**Use it only if you run the model yourself.** It needs access to the weights and cannot lower a hosted API bill. Compression can lose details even without a spill. Use standard KV when exact recall matters.

## Start the service

You need Git, Python, a compatible PyTorch build and a local Hugging Face model with safetensors weights, a chat template and supported LoRA projection layers. Run from the repository root:

```sh
python -m venv .venv-cls
. .venv-cls/bin/activate
python -m pip install -r integrations/hybrid_cls/requirements.txt

export HYBRID_CLS_MODEL_PATH=/path/to/local/model
export HYBRID_CLS_MODEL_ID=local-instruct
export HYBRID_CLS_API_KEY="$(openssl rand -hex 32)"

python -I -m uvicorn --app-dir . --factory integrations.hybrid_cls.server:create_app_from_env \
  --host 127.0.0.1 --port 8765 --workers 1 --no-access-log
```

On Windows with Git Bash, activate with `. .venv-cls/Scripts/activate`. Store the generated service key securely and reuse it across restarts. Never give it to router clients. The service loads local files only and does not run remote model code.

Run **one worker per model**. Each worker loads its own weights, serializes generation and keeps an independent session cache. Allow enough memory for weights, prefill and full KV fallback. The per-session register budget does not cap total GPU memory.

## Connect 420router

1. In **Providers**, create a dedicated **OpenAI Compatible** node with **Chat Completions**, prefix `lab` and base URL `http://127.0.0.1:8765/v1`. Add a connection using the service key.
2. In **Token Saver > Hybrid CLS**, select the connection and click **Check connection**. Verify the model and device, enable CLS and save. This registers `lab/local-instruct` in the model catalog. Only the verified connection, endpoint and model receive the policy.
3. Send a text request through 420router using a **router key**. Repeat it with the same session ID to check reuse. With a short prompt, select **CLS-v2** instead of **Auto** for this test.

```sh
curl http://localhost:20128/v1/chat/completions \
  -H "Authorization: Bearer $ROUTER_KEY" \
  -H "X-Session-Id: ledger-demo" \
  -H "Content-Type: application/json" \
  -d '{"model":"lab/local-instruct","messages":[
    {"role":"system","content":"The warehouse ledger lists three deliveries. The first arrived on Monday, the second on Wednesday and the third on Friday."},
    {"role":"user","content":"When did the second delivery arrive?"}
  ]}'
```

4. Open **Usage > Hybrid CLS**. Check **Routing reasons** and **Session hits**, then compare prefill times and memory with **Standard KV**. Operators can read reports. Only admins can change settings or clear the cache.

Loopback works only when router and model service share a network namespace. Otherwise use a private HTTPS endpoint ending in `/v1` reachable from the router. Preserve `X-Hybrid-CLS-*` headers in both directions. Redirects and credentials in URLs are not supported.

## Routing and session isolation

| Mode | Behavior |
| --- | --- |
| Off (default) | No CLS policy or measurement. The service uses standard KV. |
| Auto | Use CLS for warm sessions, long contexts or expected reuse at or above the configured threshold. |
| CLS-v2 | Request compression regardless of the automatic thresholds. |
| Standard KV | Use the full prompt and record a baseline in Usage. |

A prefix shorter than 16 tokens, a spill or failed CLS preparation falls back to full KV on the same model. The adapter does not support tools, vision, audio, embeddings or structured output.

- **Session reuse** requires matching token prefixes and is isolated by connection, model, authenticated key and conversation. Send a unique `X-Session-Id` per conversation. Otherwise the router uses its first-turn identity. Without an identity the service does not cache the session.
- **Incremental updates** extend a verified prefix. They are off by default because the update can lose details. Edits rebuild the context. Changing register parameters clears incompatible sessions on the next CLS preparation.
- **Clear session cache** drops all sessions on the worker, including other connections sharing it. Disabling CLS alone does not erase the cache. Use separate workers for different trust domains.

## Reading the metrics

Reports use ten-minute SQLite aggregates over the last 60 days. They store no prompts, responses, keys or session IDs. Ordinary router request logging is separate.

- **Prefill** includes context preparation and any full KV fallback. **Avg CLS query** measures the first forward pass after prefill, not generation or queue time.
- **Register**, **unpacked adapters** and **KV** are separate memory measurements. Status totals cover cached sessions. Usage peaks are per request, not total GPU allocation. Some Transformers caches use native storage instead of the selected 4/8-bit packing.
- **Spills** indicate fallback, not necessarily failure. Missing metrics and failed preparations count as errors. Routing decisions are recorded at response headers. For later stream failures, check **Usage > Errors**.

## Optional settings

| Service variable | Default |
| --- | --- |
| `HYBRID_CLS_DEVICE` | `auto` (also `cpu`, `mps`, `cuda` or `cuda:0`; CUDA needs BF16) |
| `HYBRID_CLS_MAX_INPUT_TOKENS` | 131072, subject to the model window |
| `HYBRID_CLS_MAX_OUTPUT_TOKENS` | 8192 |
| `HYBRID_CLS_DEFAULT_MAX_TOKENS` | 1024 |
| `HYBRID_CLS_MAX_BODY_BYTES` | 8388608 |
| `HYBRID_CLS_MAX_QUEUE` | 8 including the active request; excess requests return 429 |

On the router, `HYBRID_CLS_HEADER_TIMEOUT_MS` defaults to the first-chunk timeout, subject to the connection timeout floor.

## Tests

```sh
python -I -B -m pytest integrations/hybrid_cls/tests --import-mode=importlib -p no:cacheprovider -q
(cd tests && npx vitest run --config ./vitest.config.js unit/hybrid-cls.test.js unit/operator-role.test.js)
```

The CPU tests build a tiny random Llama locally. They verify routing, generation and isolation, not answer quality. Tested with Python 3.13, Torch 2.9.1, Transformers 4.57.6 and Hybrid CLS-v2 1.3.1.

## License

The optional dependency uses [LicenseRef-MITNC-1.0](https://github.com/Symbolia-Assurance/hybrid-cls-v2/blob/66e2e2fd84e93e45c6133c9abe747a16440a624e/LICENSE), not standard MIT. Review section 2 before use or redistribution. Preserve the required notices and exclusions if distributing the dependency or a derivative. No upstream source or model weights are bundled here.
