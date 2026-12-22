import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { probePrefix } from "../../open-sse/utils/prefixProbe.js";

const sys = [{ type: "text", text: "x-anthropic-billing-header: cc_version=1.a; cch=1;" }, { type: "text", text: "You are a coding agent.", cache_control: { type: "ephemeral" } }];
const tools = [{ name: "read", input_schema: { type: "object" } }];
const m1 = [{ role: "user", content: [{ type: "text", text: "hi" }] }];

beforeEach(() => { process.env.PREFIX_PROBE = "1"; globalThis.__prefixProbe?.clear(); });
afterEach(() => { delete process.env.PREFIX_PROBE; delete process.env.PREFIX_PROBE_CLIENTS; });

describe("probePrefix", () => {
  it("is off unless PREFIX_PROBE=1", () => {
    delete process.env.PREFIX_PROBE;
    expect(probePrefix({ body: { system: sys, tools, messages: m1 }, clientTool: "cursor", conversationId: "c" })).toBeNull();
    expect(probePrefix({ body: { system: sys, tools, messages: m1 }, clientTool: "cursor", conversationId: "c" })).toBeNull();
  });

  it("reports a stable prefix when the next turn only appends", () => {
    probePrefix({ body: { system: sys, tools, messages: m1 }, clientTool: "cursor", conversationId: "c" });
    const r = probePrefix({
      body: { system: sys, tools, messages: [...m1, { role: "assistant", content: [{ type: "text", text: "ok" }] }] },
      clientTool: "cursor", conversationId: "c",
    });
    expect(r.divergeAt).toBeNull();
    expect(r.parts).toBeGreaterThan(r.prevParts);
  });

  it("ignores cache_control moves and the per-request billing header", () => {
    probePrefix({ body: { system: sys, tools, messages: m1 }, clientTool: "cursor", conversationId: "c" });
    const moved = [{ type: "text", text: "x-anthropic-billing-header: cc_version=1.b; cch=2;" }, { type: "text", text: "You are a coding agent." }];
    const r = probePrefix({ body: { system: moved, tools, messages: m1 }, clientTool: "cursor", conversationId: "c" });
    expect(r.divergeAt).toBeNull();
  });

  it("names the first block that changed", () => {
    probePrefix({ body: { system: sys, tools, messages: m1 }, clientTool: "cursor", conversationId: "c" });
    const r = probePrefix({ body: { system: sys, tools: [{ name: "read", input_schema: { type: "object", x: 1 } }], messages: m1 }, clientTool: "cursor", conversationId: "c" });
    expect(r.divergedBlock.now).toBe("tools[0]:read");
  });

  it("keys conversations by their first user turn, not by the session id", () => {
    const other = [{ role: "user", content: [{ type: "text", text: "a different chat" }] }];
    probePrefix({ body: { system: sys, tools, messages: m1 }, clientTool: "cursor", conversationId: "same-session" });
    expect(probePrefix({ body: { system: sys, tools, messages: other }, clientTool: "cursor", conversationId: "same-session" })).toBeNull();
  });

  it("explains a divergence without content", () => {
    const tr = (text) => [{ role: "user", content: [{ type: "text", text: "hi" }] }, { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: text }] }];
    probePrefix({ body: { system: sys, tools, messages: tr("aaaa-bbbb") }, clientTool: "cursor", conversationId: "c" });
    const r = probePrefix({ body: { system: sys, tools, messages: tr("aaaa-cccc-dddd") }, clientTool: "cursor", conversationId: "c" });
    expect(r.divergedBlock.now).toContain("tool_result");
    expect(r.detail.lenNow).toBeGreaterThan(r.detail.lenBefore);
    expect(r.detail.field).toBe("content");
    expect(JSON.stringify(r)).not.toContain("cccc");
  });

  it("can be limited to some clients", () => {
    process.env.PREFIX_PROBE_CLIENTS = "cursor";
    probePrefix({ body: { system: sys, tools, messages: m1 }, clientTool: "claude", conversationId: "c" });
    expect(probePrefix({ body: { system: sys, tools, messages: m1 }, clientTool: "claude", conversationId: "c" })).toBeNull();
  });
});
