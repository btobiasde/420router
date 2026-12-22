import { describe, expect, it } from "vitest";
import "../translator/registerAll.js";
import { translateRequest } from "../../open-sse/translator/index.js";
import { FORMATS } from "../../open-sse/translator/formats.js";

// Cursor talks OpenAI chat/completions; we translate to Claude. Anthropic caches
// a byte-exact prefix: every byte before a cache_control marker must be
// identical between turn N and turn N+1, or the cache misses. Measured in prod:
// Claude Code (native) 96.5% cache-read, Cursor (translated) 43.8%.
// These tests pin down WHERE the translated prefix drifts between two turns.

const CREDS = { accessToken: "sk-ant-oat01-test-token", connectionId: "conn-1" };
const MODEL = "claude-opus-5-5";

function turn(extraMessages = []) {
  return {
    model: MODEL,
    stream: true,
    max_tokens: 4096,
    tools: [
      { type: "function", function: { name: "read_file", description: "Read a file", parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } } },
      { type: "function", function: { name: "run", description: "Run a command", parameters: { type: "object", properties: { cmd: { type: "string" } }, required: ["cmd"] } } },
    ],
    messages: [
      { role: "system", content: "You are a coding agent. Project: demo." },
      { role: "user", content: "Read package.json" },
      { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: "read_file", arguments: "{\"path\":\"package.json\"}" } }] },
      { role: "tool", tool_call_id: "call_1", content: "{\"name\":\"demo\"}" },
      ...extraMessages,
    ],
  };
}

function translate(body) {
  return translateRequest(FORMATS.OPENAI, FORMATS.CLAUDE, MODEL, structuredClone(body), true, CREDS, "claude", null, [], "conn-1", "cursor");
}

// Everything that sits in front of the messages and is part of the cached prefix.
// The billing header block (system[0]) changes per request by design and was
// measured against Anthropic to NOT affect cache hits, so it is left out here.
const isBilling = (blk) => typeof blk?.text === "string" && blk.text.startsWith("x-anthropic-billing-header:");
function head(b) {
  return JSON.stringify({ system: (b.system || []).filter((x) => !isBilling(x)), tools: b.tools });
}
function stable(b) {
  return JSON.stringify({ ...b, system: (b.system || []).filter((x) => !isBilling(x)) });
}

function commonPrefixLength(a, b) {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

describe("Cursor (OpenAI -> Claude) cache prefix stability", () => {
  const t1 = translate(turn());
  const t2 = translate(turn([
    { role: "assistant", content: "package.json has name demo." },
    { role: "user", content: "Now run the tests" },
  ]));

  it("produces identical system + tools across two turns", () => {
    const a = head(t1);
    const b = head(t2);
    if (a !== b) {
      const i = commonPrefixLength(a, b);
      throw new Error(`system/tools drift at byte ${i}:\n  turn1: ${a.slice(Math.max(0, i - 60), i + 80)}\n  turn2: ${b.slice(Math.max(0, i - 60), i + 80)}`);
    }
    expect(a).toBe(b);
  });

  it("keeps earlier messages byte-identical, markers aside", () => {
    const strip = (m) => JSON.parse(JSON.stringify(m, (k, v) => (k === "cache_control" ? undefined : v)));
    const n = t1.messages.length;
    expect(strip(t2.messages.slice(0, n - 1))).toEqual(strip(t1.messages.slice(0, n - 1)));
  });

  it("is deterministic for the very same request", () => {
    expect(stable(translate(turn()))).toBe(stable(translate(turn())));
  });
});
