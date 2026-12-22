import { describe, expect, it } from "vitest";
import { prepareClaudeRequest } from "../../open-sse/translator/formats/claude.js";

const body = (model, extra = {}) => ({ model, max_tokens: 1000, messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }], ...extra });
const prepare = (model, extra) => prepareClaudeRequest(body(model, extra), "claude", "k", "c");

describe("request rules of Claude 5.6", () => {
  for (const model of ["claude-opus-5-6", "claude-sonnet-5-6", "claude-opus-5-5"]) {
    it(`${model}: never sends thinking "disabled" or "between_tools"`, () => {
      const out = prepare(model, { thinking: { type: "disabled" } });
      expect(out.thinking).toBeUndefined();
      expect(out.output_config.effort).toBe("low");
    });
    it(`${model}: keeps an effort the client chose`, () => {
      expect(prepare(model, { thinking: { type: "disabled" }, output_config: { effort: "high" } }).output_config.effort).toBe("high");
    });
    it(`${model}: turns forced tool use into auto and keeps adaptive thinking`, () => {
      const out = prepare(model, { thinking: { type: "adaptive" }, tools: [{ name: "t", input_schema: { type: "object" } }], tool_choice: { type: "tool", name: "t" } });
      expect(out.tool_choice.type).toBe("auto");
      expect(out.thinking).toMatchObject({ type: "adaptive" });
    });
  }
  it("Sonnet 5.5 still uses between_tools, older models still accept disabled", () => {
    expect(prepare("claude-sonnet-5-5", { thinking: { type: "disabled" } }).thinking).toEqual({ type: "between_tools" });
    expect(prepare("claude-opus-5", { thinking: { type: "disabled" } }).thinking).toEqual({ type: "disabled" });
  });
});
