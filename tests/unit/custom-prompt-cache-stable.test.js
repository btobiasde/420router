// The injected prompt must appear once, at one place, on every attempt of a request.
import { describe, expect, it } from "vitest";
import { injectSystemPrompt } from "../../open-sse/rtk/systemInject.js";

const PROMPT = "Rule one.\n\nRule two.\n\nRule three.";
const CACHE = { cache_control: { type: "ephemeral" } };
const t = (text, extra = {}) => ({ type: "text", text, ...extra });
const copies = (body) => JSON.stringify(body).split("Rule two.").length - 1;
const user = { role: "user", content: "x" };

const SHAPES = [
  ["Claude string", "claude", { system: "S", messages: [user] }],
  ["Claude blocks", "claude", { system: [t("S")], messages: [user] }],
  ["Claude cached blocks", "claude", { system: [t("A"), t("S", CACHE)], messages: [user] }],
  ["OpenAI string", "openai", { messages: [{ role: "system", content: "S" }, user] }],
  ["OpenAI parts", "openai", { messages: [{ role: "system", content: [t("S")] }, user] }],
  ["OpenAI without system", "openai", { messages: [user] }],
  ["Responses instructions", "openai-responses", { instructions: "S", input: [] }],
  ["Responses input string", "openai-responses", { input: [{ type: "message", role: "system", content: "S" }] }],
  ["Responses input parts", "openai-responses", { input: [{ type: "message", role: "developer", content: [{ type: "input_text", text: "S" }] }] }],
  ["Gemini", "gemini", { systemInstruction: { parts: [{ text: "S" }] }, contents: [] }],
  ["Antigravity", "antigravity", { request: { systemInstruction: { parts: [{ text: "S" }] }, contents: [] } }],
];

describe("prompt with blank lines", () => {
  it.each(SHAPES)("%s: every retry sends the same bytes and leaves the client's body alone", (_name, format, shape) => {
    const original = structuredClone(shape);
    const attempts = [1, 2, 3].map(() => { const body = { ...shape }; injectSystemPrompt(body, format, PROMPT); return body; });
    expect(copies(attempts[0])).toBe(1);
    expect(attempts[1]).toEqual(attempts[0]);
    expect(attempts[2]).toEqual(attempts[0]);
    expect(shape).toEqual(original);
  });

  it.each(SHAPES)("%s: a second injection adds nothing", (_name, format, shape) => {
    const body = { ...shape };
    injectSystemPrompt(body, format, PROMPT);
    injectSystemPrompt(body, format, "Second prompt.");
    const once = structuredClone(body);
    injectSystemPrompt(body, format, PROMPT);
    expect(body).toEqual(once);
  });

  it("is still added when the client's text only contains it as part of a sentence", () => {
    const body = { system: `Quote: ${PROMPT} End.`, messages: [] };
    injectSystemPrompt(body, "claude", PROMPT);
    expect(copies(body)).toBe(2);
  });
});

describe("position in Claude requests", () => {
  const texts = (system) => { const body = { system, messages: [] }; injectSystemPrompt(body, "claude", PROMPT); return body.system; };

  it("is behind the client's system prompt with and without cache markers", () => {
    const plain = texts([t("A"), t("S")]);
    const cached = texts([t("A"), t("S", CACHE)]);
    const early = texts([t("A", CACHE), t("S")]);
    for (const system of [plain, cached, early]) expect(system.map((b) => b.text)).toEqual(["A", "S", PROMPT]);
  });

  it("takes over the breakpoint at the end and adds none", () => {
    expect(texts([t("A", CACHE), t("S", CACHE)])).toEqual([t("A", CACHE), t("S"), t(PROMPT, CACHE)]);
    expect(texts([t("A"), t("S")]).some((b) => b.cache_control)).toBe(false);
  });
});
