import { describe, expect, it } from "vitest";
import { openaiToOpenAIResponsesRequest } from "../../open-sse/translator/request/openai-responses.js";

describe("Codex / Responses user prompt", () => {
  it("keeps a string user message in input", () => {
    const out = openaiToOpenAIResponsesRequest("gpt-5.6-luna", {
      messages: [{ role: "user", content: "review the source, api and routing" }],
    }, true, null);
    expect(JSON.stringify(out.input)).toContain("review the source, api and routing");
    expect(JSON.stringify(out.input)).not.toContain("\"...\"");
  });

  it("does not skip conversion when leftover input[] is empty", () => {
    const out = openaiToOpenAIResponsesRequest("gpt-5.6-luna", {
      input: [],
      messages: [{ role: "user", content: "review the source, api..." }],
    }, true, null);
    expect(JSON.stringify(out.input)).toContain("review the source, api...");
  });

  it("keeps multi-turn chat history in Responses input", () => {
    const out = openaiToOpenAIResponsesRequest("gpt-5.6-luna", {
      messages: [
        { role: "user", content: "look at src/api.ts" },
        { role: "assistant", content: "I read the file." },
        { role: "user", content: "now review the routing" },
      ],
    }, true, null);
    const blob = JSON.stringify(out.input);
    expect(blob).toContain("look at src/api.ts");
    expect(blob).toContain("I read the file.");
    expect(blob).toContain("now review the routing");
    expect(out.input.length).toBe(3);
  });

  it("does not skip conversion when leftover input is the placeholder", () => {
    const out = openaiToOpenAIResponsesRequest("gpt-5.6-luna", {
      input: [{ type: "message", role: "user", content: [{ type: "input_text", text: "..." }] }],
      messages: [{ role: "user", content: "Reply with exactly: PONG" }],
    }, true, null);
    expect(JSON.stringify(out.input)).toContain("Reply with exactly: PONG");
  });
});
