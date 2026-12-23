import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ aliases: {}, throwOnAliases: false, nodes: [] }));

vi.mock("@/lib/localDb", () => ({
  getModelAliases: async () => {
    if (state.throwOnAliases) throw new Error("db down");
    return state.aliases;
  },
  getComboByName: async () => null,
  getProviderNodes: async ({ type }) => state.nodes.filter((node) => node.type === type),
  getProviderConnections: async () => [],
}));

import { getModelInfo, resolveUserRule } from "../../src/sse/services/model.js";

// User rewrite rules (kv.modelAliases) must win over the built-in client remap,
// match exactly on the requested name, and fail open when the DB is unreadable.
describe("model rewrite rules", () => {
  beforeEach(() => {
    state.aliases = {};
    state.throwOnAliases = false;
    state.nodes = [];
  });

  it("lifts a bare old point release onto the rule target", async () => {
    state.aliases = { "claude-opus-5": "cc/claude-opus-5-5" };
    expect(await getModelInfo("claude-opus-5")).toEqual({
      provider: "claude",
      model: "claude-opus-5-5",
      rule: "claude-opus-5",
    });
  });

  it("beats the built-in alias table", async () => {
    state.aliases = { opus: "cc/claude-opus-5-5" };
    const info = await getModelInfo("opus");
    expect(info.model).toBe("claude-opus-5-5");
    expect(info.rule).toBe("opus");
  });

  it("does not touch a prefixed id unless a rule names it exactly", async () => {
    state.aliases = { "claude-opus-5": "cc/claude-opus-5-5" };
    expect(await getModelInfo("cc/claude-opus-5")).toEqual({ provider: "claude", model: "claude-opus-5" });
  });

  it("applies a rule keyed on the prefixed form", async () => {
    state.aliases = { "cc/claude-opus-5": "cc/claude-opus-5-5" };
    expect((await getModelInfo("cc/claude-opus-5")).model).toBe("claude-opus-5-5");
  });

  it("keeps the thinking suffix out of the rule lookup", async () => {
    state.aliases = { "claude-opus-5": "cc/claude-opus-5-5" };
    expect((await getModelInfo("claude-opus-5(high)")).model).toBe("claude-opus-5-5");
  });

  it("falls back to normal routing without rules", async () => {
    expect(await getModelInfo("claude-opus-5-5")).toEqual({ provider: "claude", model: "claude-opus-5-5" });
  });

  it("fails open when the alias store throws", async () => {
    state.throwOnAliases = true;
    expect(await resolveUserRule("claude-opus-5")).toBeNull();
  });

  it("resolves the prefix of a custom provider in the target", async () => {
    state.nodes = [
      { id: "openai-compatible-chat-1", type: "openai-compatible", prefix: "os" },
      { id: "anthropic-compatible-2", type: "anthropic-compatible", prefix: "an" },
      { id: "openai-compatible-chat-3", type: "openai-compatible", prefix: "cc" },
    ];
    state.aliases = { "ocg/deepseek-v4.1-flash": "os/deepseek/deepseek-v4.1-flash", a: "an/m", b: "cc/claude-opus-5-5", c: "openai-compatible-chat-1/m" };
    expect(await getModelInfo("ocg/deepseek-v4.1-flash")).toEqual({
      provider: "openai-compatible-chat-1", model: "deepseek/deepseek-v4.1-flash", rule: "ocg/deepseek-v4.1-flash",
    });
    expect((await getModelInfo("a")).provider).toBe("anthropic-compatible-2");
    expect((await getModelInfo("b")).provider).toBe("claude");
    expect((await getModelInfo("c")).provider).toBe("openai-compatible-chat-1");
    expect(await getModelInfo("os/x")).toEqual({ provider: "openai-compatible-chat-1", model: "x" });
  });

  it("ignores inherited object keys", async () => {
    expect(await resolveUserRule("toString")).toBeNull();
    expect(await resolveUserRule("constructor")).toBeNull();
  });

  it("ignores a rule without a provider/model target", async () => {
    state.aliases = { "claude-opus-5": "claude-opus-5-5" };
    expect(await resolveUserRule("claude-opus-5")).toBeNull();
  });
});
