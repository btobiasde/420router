import { beforeEach, describe, expect, it, vi } from "vitest";

const connections = vi.hoisted(() => ({ anthropic: [], claude: [] }));

vi.mock("@/lib/localDb", () => ({
  getModelAliases: async () => ({}),
  getComboByName: async () => null,
  getProviderNodes: async () => [],
  getProviderConnections: async ({ provider }) => connections[provider] ?? [],
}));

import { getModelInfo } from "../../src/sse/services/model.js";

// bare client model ids are remapped by remapCursorClientModel
// onto backends that exist (claude OAuth, codex), independent of
// which connections are active.
describe("bare claude-* model routing", () => {
  beforeEach(() => {
    connections.anthropic = [];
    connections.claude = [];
  });

  it("remaps to claude OAuth when nothing is connected, keeping the point release", async () => {
    expect(await getModelInfo("claude-sonnet-5-5")).toEqual({ provider: "claude", model: "claude-sonnet-5-5" });
  });

  it("remaps to claude OAuth when only a Claude OAuth connection is active", async () => {
    connections.claude = [{ id: "c1" }];
    expect(await getModelInfo("claude-sonnet-5-5")).toEqual({ provider: "claude", model: "claude-sonnet-5-5" });
  });

  it("remaps to claude OAuth even when an anthropic connection is active", async () => {
    connections.anthropic = [{ id: "a1" }];
    connections.claude = [{ id: "c1" }];
    expect(await getModelInfo("claude-sonnet-5-5")).toEqual({ provider: "claude", model: "claude-sonnet-5-5" });
  });

  it("does not touch an explicit provider prefix", async () => {
    connections.claude = [{ id: "c1" }];
    expect(await getModelInfo("anthropic/claude-sonnet-5-5")).toEqual({ provider: "anthropic", model: "claude-sonnet-5-5" });
  });

  it("remaps bare gpt-4o onto codex", async () => {
    connections.claude = [{ id: "c1" }];
    expect((await getModelInfo("gpt-4o")).provider).toBe("codex");
  });
});
