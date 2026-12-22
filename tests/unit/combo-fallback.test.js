import { describe, expect, it } from "vitest";
import { handleComboChat } from "../../open-sse/services/combo.js";

const silentLog = { info() {}, warn() {}, debug() {} };

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("handleComboChat fallback on upstream errors", () => {
  it("falls through to the next combo model on 503 overloaded", async () => {
    const tried = [];
    const res = await handleComboChat({
      body: { messages: [{ role: "user", content: "hi" }] },
      models: ["cx/gpt-5.6-sol", "cx/gpt-5.4"],
      handleSingleModel: async (_body, model) => {
        tried.push(model);
        if (model === "cx/gpt-5.6-sol") {
          return jsonResponse(503, { error: { message: "The server is currently overloaded. Please try again later." } });
        }
        return jsonResponse(200, { id: "ok" });
      },
      log: silentLog,
      comboName: "coding-codex",
      comboStrategy: "fallback",
    });

    expect(tried).toEqual(["cx/gpt-5.6-sol", "cx/gpt-5.4"]);
    expect(res.ok).toBe(true);
    expect(res.status).toBe(200);
  });

  it("falls through when every ChatGPT account rejected the Codex model", async () => {
    const tried = [];
    const res = await handleComboChat({
      body: { messages: [{ role: "user", content: "hi" }] },
      models: ["cx/gpt-5.6-sol", "oc/glm-4.6"],
      handleSingleModel: async (_body, model) => {
        tried.push(model);
        if (model === "cx/gpt-5.6-sol") {
          return jsonResponse(400, {
            error: { message: "The 'gpt-5.6-sol' model is not supported when using Codex with a ChatGPT account." },
          });
        }
        return jsonResponse(200, { id: "ok" });
      },
      log: silentLog,
      comboName: "coding-codex",
      comboStrategy: "fallback",
    });

    expect(tried).toEqual(["cx/gpt-5.6-sol", "oc/glm-4.6"]);
    expect(res.status).toBe(200);
  });

  it("does not call later models when the first one succeeds", async () => {
    const tried = [];
    const res = await handleComboChat({
      body: { messages: [{ role: "user", content: "hi" }] },
      models: ["cx/gpt-5.6-sol", "cx/gpt-5.4"],
      handleSingleModel: async (_body, model) => {
        tried.push(model);
        return jsonResponse(200, { id: "ok" });
      },
      log: silentLog,
      comboName: "coding-codex",
      comboStrategy: "fallback",
    });

    expect(tried).toEqual(["cx/gpt-5.6-sol"]);
    expect(res.status).toBe(200);
  });
});
