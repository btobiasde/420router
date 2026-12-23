import { describe, it, expect } from "vitest";
import { prepareClaudeRequest } from "../../open-sse/translator/formats/claude.js";

const billing = (cch) => ({ type: "text", text: `x-anthropic-billing-header: cc_version=2.1.322; cch=${cch};` });
const body = (cch, rest = [{ type: "text", text: "Rules." }]) => ({ model: "deepseek-v4.1-flash", max_tokens: 100, system: [billing(cch), ...rest], messages: [{ role: "user", content: [{ type: "text", text: "Hi" }] }] });

describe("Claude Code's billing block on other Claude-format providers", () => {
  it("is removed, so the prompt prefix stays the same between requests", () => {
    const [a, b] = ["aaaaa", "bbbbb"].map((cch) => prepareClaudeRequest(body(cch), "opencode-go", "key"));
    expect(a.system).toEqual([{ type: "text", text: "Rules.", cache_control: { type: "ephemeral", ttl: "1h" } }]);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("leaves no empty system list behind", () => {
    expect(prepareClaudeRequest(body("aaaaa", []), "opencode-go", "key").system).toBeUndefined();
  });

  it("stays on Claude subscription requests", () => {
    expect(prepareClaudeRequest({ ...body("aaaaa"), model: "claude-opus-5-6" }, "claude", "sk-ant-oat-test").system[0].text).toContain("x-anthropic-billing-header");
  });
});
