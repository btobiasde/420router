import { describe, expect, it } from "vitest";

import { getCapabilitiesForModel } from "../../open-sse/providers/capabilities.js";
import { applyThinking } from "../../open-sse/translator/concerns/thinkingUnified.js";

// Muse Ember reasons (OpenRouter: reasoning + reasoning_effort supported). With
// reasoning:false the router stripped every effort field before the upstream, so
// API-key force rules (freeopen = max) never reached OpenRouter.
describe("Muse Ember reasoning", () => {
  it("is a reasoning model on openrouter", () => {
    const caps = getCapabilitiesForModel("openrouter", "meta/muse-ember-1.1:free");
    expect(caps.reasoning).toBe(true);
    expect(caps.thinkingFormat).toBe("openai");
  });

  it("forced max reaches the upstream as the highest OpenAI level", () => {
    const body = { model: "meta/muse-ember-1.1:free", messages: [] };
    applyThinking("openai", "meta/muse-ember-1.1:free", body, "openrouter", { mode: "level", level: "max" });
    expect(body.reasoning_effort).toBe("xhigh");
  });

  it("keeps a client effort instead of stripping it", () => {
    const body = { model: "meta/muse-ember-1.1:free", messages: [], reasoning_effort: "low" };
    applyThinking("openai", "meta/muse-ember-1.1:free", body, "openrouter");
    expect(body.reasoning_effort).toBe("low");
  });
});
