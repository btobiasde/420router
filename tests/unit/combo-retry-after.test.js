// A combo whose members are all limited must tell the client how long to wait,
// but never make it wait for a quota while another member only had a hiccup.
import { describe, expect, it } from "vitest";
import { handleComboChat } from "open-sse/services/combo.js";
import { offHoursResponse, rateLimitedResponse } from "open-sse/utils/error.js";

const log = { info() {}, warn() {}, debug() {}, error() {} };
const HOUR = 60 * 60 * 1000;
const inHours = (h) => new Date(Date.now() + h * HOUR).toISOString();
const limited = (provider, h) => () => rateLimitedResponse(provider, "m", inHours(h), `reset after ${h}h`);
const run = (members) => handleComboChat({
  body: { model: "combo", messages: [{ role: "user", content: "hi" }] },
  models: members.map((_, i) => `p${i}/m`),
  handleSingleModel: async (_body, model) => members[Number(model.match(/^p(\d+)/)[1])](),
  log, comboName: `combo-retry-${Math.random()}`, comboStrategy: "fallback",
});
const waitHours = (res) => Math.round(Number(res.headers.get("retry-after")) / 3600);

describe("combo retry-after", () => {
  it("passes on the wait of its only member", async () => {
    const res = await run([limited("codex", 3)]);
    expect(res.status).toBe(429);
    expect(waitHours(res)).toBe(3);
    expect(res.headers.get("x-should-retry")).toBe("true");
    expect((await res.json()).error.message).toContain("All codex accounts are rate limited");
  });

  it.each([[[3, 100], "codex"], [[100, 3], "claude"]])("names the member that is free first %o", async ([a, b], provider) => {
    const res = await run([limited("codex", a), limited("claude", b)]);
    expect(waitHours(res)).toBe(3);
    expect((await res.json()).error.message).toContain(`All ${provider} accounts`);
  });

  it("names no wait when another member failed without one", async () => {
    for (const other of [() => new Response("{}", { status: 500 }), () => { throw new Error("fetch failed"); }]) {
      const res = await run([limited("codex", 3), other]);
      expect(res.ok).toBe(false);
      expect(res.headers.has("retry-after")).toBe(false);
    }
  });

  it("keeps the no-retry hint of a member outside its usage hours", async () => {
    const res = await run([() => offHoursResponse("closed", inHours(10))]);
    expect(res.headers.get("x-should-retry")).toBe("false");
    expect(waitHours(res)).toBe(10);
  });

  it("still answers with the next member when one is limited", async () => {
    const res = await run([limited("codex", 3), () => Response.json({ content: [{ type: "text", text: "ok" }] })]);
    expect(res.status).toBe(200);
  });
});
