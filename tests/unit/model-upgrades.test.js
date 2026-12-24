import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/localDb", () => ({
  getCombos: vi.fn(async () => []),
  getModelAliases: vi.fn(async () => ({})),
  getSettings: vi.fn(async () => ({})),
  updateSettings: vi.fn(async () => ({})),
}));
vi.mock("@/lib/db/repos/requestErrorsRepo.js", () => ({ getGoneModels: vi.fn(async () => []) }));

const { lineOf, findUpgrade, replacementFromMessage, ignoreKey, buildSuggestions } = await import("../../src/lib/modelCatalog/upgrades.js");

const model = (id, provider, extra = {}) => ({
  id,
  model: id.slice(id.indexOf("/") + 1),
  name: id,
  provider,
  kind: "model",
  connected: true,
  releaseDate: null,
  ...extra,
});

const entries = [
  model("cc/claude-opus-4-8", "claude"),
  model("cc/claude-opus-5-5", "claude"),
  model("cc/claude-opus-5-6", "claude"),
  model("cc/claude-opus-5-9", "claude", { connected: false }),
  model("other/claude-opus-5-7", "other"),
  model("cc/claude-sonnet-5-5", "claude"),
  model("cc/claude-sonnet-5-6", "claude"),
  model("cx/gpt-6.2-sol", "codex"),
  model("cx/gpt-6.3-astra", "codex"),
  model("os/deepseek-v4.1-flash", "os"),
  model("os/deepseek-v4.1-flash-1017", "os"),
  model("ocg/subq-savant-1.4-free", "opencode-go"),
  model("ocg/subq-savant-1.5", "opencode-go"),
];
const byId = new Map(entries.map((entry) => [entry.id, entry]));

describe("lineOf", () => {
  it("replaces the first version group", () => {
    expect(lineOf("claude-opus-5-5")).toBe("claude-opus-#");
    expect(lineOf("claude-opus-5-6")).toBe("claude-opus-#");
    expect(lineOf("claude-sonnet-5-6")).toBe("claude-sonnet-#");
    expect(lineOf("gpt-6.2-sol")).toBe("gpt-#-sol");
    expect(lineOf("gpt-6.3-astra")).toBe("gpt-#-astra");
    expect(lineOf("deepseek-v4.1-flash")).toBe("deepseek-v#-flash");
    expect(lineOf("deepseek-v4.1-flash-1017")).toBe("deepseek-v#-flash-1017");
    expect(lineOf("deepseek-v4.1-flash-fast")).toBe("deepseek-v#-flash-fast");
    expect(lineOf("subq-savant-1.4-free")).toBe("subq-savant-#-free");
    expect(lineOf("subq-savant-1.5")).toBe("subq-savant-#");
  });

  it("returns null without a version", () => {
    expect(lineOf("claude-opus-latest")).toBeNull();
    expect(lineOf("")).toBeNull();
  });
});

describe("findUpgrade", () => {
  it("picks the newest connected model of the same line and provider", () => {
    expect(findUpgrade(byId.get("cc/claude-opus-5-5"), entries)?.id).toBe("cc/claude-opus-5-6");
    expect(findUpgrade(byId.get("cc/claude-opus-5-6"), entries)).toBeNull();
    expect(findUpgrade(byId.get("cc/claude-opus-4-8"), entries)?.id).toBe("cc/claude-opus-5-6");
    expect(findUpgrade(byId.get("cc/claude-sonnet-5-5"), entries)?.id).toBe("cc/claude-sonnet-5-6");
    expect(findUpgrade(byId.get("cx/gpt-6.2-sol"), entries)).toBeNull();
    expect(findUpgrade(byId.get("os/deepseek-v4.1-flash"), entries)).toBeNull();
  });
});

describe("replacementFromMessage", () => {
  it("reads the model name from a deprecation message", () => {
    expect(replacementFromMessage("Model subq-savant-1.4-free has been deprecated. Use subq-savant-1.5 instead.")).toBe("subq-savant-1.5");
    expect(replacementFromMessage("no hint here")).toBeNull();
  });
});

describe("ignoreKey", () => {
  it("joins scope, name, model and suggestion", () => {
    expect(ignoreKey("alias", "opus", "cc/claude-opus-5-5", "cc/claude-opus-5-6")).toBe("alias:opus|cc/claude-opus-5-5|cc/claude-opus-5-6");
    expect(ignoreKey("combo", "savant", "ocg/subq-savant-1.4-free", null)).toBe("combo:savant|ocg/subq-savant-1.4-free|gone");
  });
});

describe("buildSuggestions", () => {
  const combos = [
    { id: "1", name: "coding", models: ["cc/claude-opus-5-5(high)", "cx/gpt-6.2-sol", "inner"] },
    { id: "2", name: "inner", models: ["cc/claude-sonnet-5-6"] },
    { id: "3", name: "savant", models: ["ocg/subq-savant-1.4-free", "cc/unknown-model-1", "zz/unknown-model-1"] },
  ];
  const aliases = { opus: "cc/claude-opus-5-5", sonnet: "cc/claude-sonnet-5-6" };
  const gone = [{
    provider: "opencode-go",
    model: "subq-savant-1.4-free",
    status: 410,
    message: "Model subq-savant-1.4-free has been deprecated. Use subq-savant-1.5 instead.",
    at: "2026-12-24T01:40:22.000Z",
  }];
  const ignored = [ignoreKey("alias", "opus", "cc/claude-opus-5-5", "cc/claude-opus-5-6")];

  it("builds upgrades and gone items in combo then alias order", () => {
    const { items, checkedAt } = buildSuggestions({ combos, aliases, entries, gone, ignored });
    expect(typeof checkedAt).toBe("string");
    expect(items).toHaveLength(4);

    expect(items[0]).toMatchObject({
      scope: "combo", comboName: "coding", comboId: "1", index: 0, model: "cc/claude-opus-5-5(high)",
      kind: "upgrade", suggested: "cc/claude-opus-5-6(high)", reason: "newer", gone: null, ignored: false,
    });
    expect(items[1]).toMatchObject({
      scope: "combo", comboName: "savant", comboId: "3", index: 0, model: "ocg/subq-savant-1.4-free",
      kind: "gone", suggested: "ocg/subq-savant-1.5", reason: "replacement", ignored: false,
      gone: { status: 410, at: "2026-12-24T01:40:22.000Z" },
    });
    expect(items[1].gone.message).toContain("deprecated");
    expect(items[2]).toMatchObject({
      scope: "combo", comboName: "savant", index: 1, model: "cc/unknown-model-1",
      kind: "gone", suggested: null, reason: null, ignored: false,
      gone: { status: null, at: null, message: "Not in the model list of this provider" },
    });
    expect(items[3]).toMatchObject({
      scope: "alias", alias: "opus", model: "cc/claude-opus-5-5",
      kind: "upgrade", suggested: "cc/claude-opus-5-6", reason: "newer", gone: null, ignored: true,
    });
    expect(items[3].key).toBe(ignoreKey("alias", "opus", "cc/claude-opus-5-5", "cc/claude-opus-5-6"));
    expect(items.some((item) => item.comboName === "inner" || item.alias === "sonnet")).toBe(false);
  });

  it("cuts gone messages to 200 characters", () => {
    const long = `Model x has been deprecated. Use ocg/subq-savant-1.5 instead. ${"x".repeat(400)}`;
    const { items } = buildSuggestions({
      combos: [{ id: "3", name: "savant", models: ["ocg/subq-savant-1.4-free"] }],
      aliases: {},
      entries,
      gone: [{ ...gone[0], message: long }],
      ignored: [],
    });
    expect(items).toHaveLength(1);
    expect(items[0].gone.message).toHaveLength(200);
  });
});
