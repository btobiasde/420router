import { describe, expect, it } from "vitest";
import {
  GROK_MODEL_KEY,
  apply9RouterGrokConfig,
  buildGrokManualConfig,
  getGrokHomeDir,
  has9RouterGrokConfig,
  normalizeGrokBaseUrl,
  remove9RouterGrokConfig,
} from "../../src/lib/cli-tools/grokConfig.js";
import { PROVIDERS } from "../../open-sse/config/providers.js";
import { CLI_TOOLS } from "../../src/shared/constants/cliTools.js";

describe("grok CLI 9Router config", () => {
  it("resolves GROK_HOME over the default homedir", () => {
    expect(getGrokHomeDir("/home/user", "/custom/grok")).toBe("/custom/grok");
    expect(getGrokHomeDir("/home/user", "")).toBe("/home/user/.grok");
    expect(getGrokHomeDir("/home/user")).toBe("/home/user/.grok");
  });

  it("adds /v1 once", () => {
    expect(normalizeGrokBaseUrl("https://router.example")).toBe("https://router.example/v1");
    expect(normalizeGrokBaseUrl("https://router.example/v1")).toBe("https://router.example/v1");
    expect(normalizeGrokBaseUrl("https://router.example/v1/")).toBe("https://router.example/v1");
  });

  it("writes a [model.9router] block and default model", () => {
    const next = apply9RouterGrokConfig(
      { models: { default: "grok-4.5" }, ui: { simple_mode: true } },
      { baseUrl: "http://127.0.0.1:20128", apiKey: "sk-test", model: "cx/gpt-5.6-sol" }
    );

    expect(next.ui.simple_mode).toBe(true);
    expect(next.models.default).toBe(GROK_MODEL_KEY);
    expect(next.model[GROK_MODEL_KEY]).toEqual({
      name: "420router",
      description: "Routed through 420router",
      model: "cx/gpt-5.6-sol",
      base_url: "http://127.0.0.1:20128/v1",
      api_key: "sk-test",
      api_backend: "chat_completions",
    });
    expect(has9RouterGrokConfig(next)).toBe(true);
  });

  it("removes only the 9Router model and restores built-in default", () => {
    const applied = apply9RouterGrokConfig(
      { models: { default: "grok-4.5" }, model: { "other": { model: "keep-me" } } },
      { baseUrl: "http://localhost:20128/v1", apiKey: "sk", model: "xai/grok-4" }
    );
    const removed = remove9RouterGrokConfig(applied);

    expect(removed.model.other).toEqual({ model: "keep-me" });
    expect(removed.model[GROK_MODEL_KEY]).toBeUndefined();
    expect(removed.models?.default).toBeUndefined();
    expect(has9RouterGrokConfig(removed)).toBe(false);
  });

  it("builds a pasteable ~/.grok/config.toml snippet", () => {
    const snippet = buildGrokManualConfig({
      baseUrl: "https://example.invalid/v1",
      apiKey: "sk-live",
      model: "xai/grok-4",
    });
    expect(snippet).toContain('[model.9router]');
    expect(snippet).toContain('default = "9router"');
    expect(snippet).toContain('base_url = "https://example.invalid/v1"');
    expect(snippet).toContain('api_key = "sk-live"');
    expect(snippet).toContain('model = "xai/grok-4"');
  });

  it("registers Grok CLI as a dashboard tool", () => {
    expect(CLI_TOOLS.grok.id).toBe("grok");
    expect(CLI_TOOLS.grok.settingsFile).toBe("~/.grok/config.toml");
    expect(CLI_TOOLS.grok.image).toBe("/providers/xai.png");
  });

  it("sends grok-cli User-Agent on xAI inference", () => {
    expect(PROVIDERS.xai.headers["User-Agent"]).toBe("grok-cli/9router");
  });
});
