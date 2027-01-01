// The Responses API treats a function without `strict` as strict: every optional parameter
// becomes required and the model fills them all in.
import { describe, expect, it } from "vitest";
import { initTranslators, translateRequest } from "../../open-sse/translator/index.js";

await initTranslators();
const schema = { type: "object", properties: { file_path: { type: "string" }, limit: { type: "integer" } }, required: ["file_path"] };
const toolsOf = (from, tools) => translateRequest(from, "openai-responses", "gpt-6.3-astra", { model: "m", messages: [{ role: "user", content: "hi" }], tools }, true, {}, "codex").tools;

describe("tools for the Responses API", () => {
  it("keeps optional parameters optional for Messages and Chat clients", () => {
    expect(toolsOf("claude", [{ name: "Read", description: "Read", input_schema: schema }])).toEqual([expect.objectContaining({ name: "Read", strict: false, parameters: expect.objectContaining({ required: ["file_path"] }) })]);
    expect(toolsOf("openai", [{ type: "function", function: { name: "Read", parameters: schema } }])[0].strict).toBe(false);
  });

  it("respects a client that asks for strict tools", () => {
    expect(toolsOf("openai", [{ type: "function", function: { name: "Read", parameters: schema, strict: true } }])[0].strict).toBe(true);
  });
});
