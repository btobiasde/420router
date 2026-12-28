import { describe, expect, it } from "vitest";
import { parseTOML, parseYAML } from "confbox";
import { CLI_TOOLS } from "@/shared/constants/cliTools.js";
import { buildSetup, CLIENTS, detectSystem, SYSTEMS } from "@/app/share/[id]/clientSetup.js";

const origin = "https://example.test:9443";
const share = `${origin}/share/example#private-fragment`;
const model = "lab/vendor/example:fast(high)";
const key = "sample-private-key";
const masked = "sample...key";

describe("setup on shared keys", () => {
  it("includes the full client catalog and separate desktop instructions", () => {
    const ids = CLIENTS.map((client) => client.value);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining([...Object.keys(CLI_TOOLS), "desktop", "generic"]));
  });

  it.each(CLIENTS)("builds a self-contained guide for $label", ({ value }) => {
    for (const system of SYSTEMS) {
      const guide = buildSetup(value, system, share, model);
      if (guide.note) {
        expect(CLIENTS.some((entry) => entry.value === guide.alternative)).toBe(true);
        expect(guide.blocks).toBeUndefined();
        continue;
      }
      expect(guide.steps).toHaveLength(3);
      expect([origin, `${origin}/v1`]).toContain(guide.url);
      expect(JSON.stringify(guide)).not.toMatch(/private-fragment|undefined|Press Apply|Manual Config|\{\{/);
      for (const block of guide.blocks || []) {
        const preview = block.render(masked);
        const copied = block.render(key);
        expect(preview).not.toContain(key);
        expect(copied.includes(key)).toBe(block.secret);
        expect(copied).not.toMatch(/private-fragment|undefined|\{\{/);
        if (block.title.endsWith(".json")) expect(JSON.parse(copied)).toBeTruthy();
        if (block.title.endsWith(".toml")) expect(parseTOML(copied)).toBeTruthy();
        if (/\.ya?ml$/.test(block.title)) expect(parseYAML(copied)).toBeTruthy();
      }
    }
  });

  it("uses the origin for Claude and the Responses endpoint for Codex", () => {
    const desktop = buildSetup("desktop", "Windows", share, model);
    expect(desktop.url).toBe(origin);
    expect(desktop.steps[1].text).toContain("Third-Party Inference");
    const cli = buildSetup("claude", "Windows", share, model);
    expect(cli.blocks[0].render(key)).toContain(`$env:ANTHROPIC_BASE_URL = '${origin}'`);
    const codex = buildSetup("codex", "Windows", share, model).blocks[0];
    expect(codex.title).toBe("%USERPROFILE%\\.codex\\config.toml");
    const config = parseTOML(codex.render(key));
    expect(config.model).toBe(model);
    expect(config.model_providers[config.model_provider]).toMatchObject({
      wire_api: "responses", base_url: `${origin}/v1`, http_headers: { Authorization: `Bearer ${key}` },
    });
  });

  it("escapes values instead of treating model names as commands or configuration", () => {
    const name = `a'b$HOME`;
    expect(buildSetup("claude", "macOS", origin, name).blocks[0].render(key)).toContain("'a'\\''b$HOME'");
    expect(buildSetup("claude", "Windows", origin, name).blocks[0].render(key)).toContain("'a''b$HOME'");
    expect(buildSetup("claude", "Windows", origin, "model’name").blocks).toBeUndefined();
    expect(buildSetup("claude", "Linux", origin, "bad\nname").blocks).toBeUndefined();
    const special = 'model"\\example$&';
    const file = buildSetup("opencode", "macOS", origin, special).blocks[0];
    expect(JSON.parse(file.render(key)).provider["9router"].models[special].id).toBe(special);
  });

  it.each(SYSTEMS)("creates a reusable Claude Code settings file on %s", (system) => {
    const [block] = buildSetup("claude", system, share, model, true).blocks;
    expect(block.title).toContain("settings.json");
    const { env } = JSON.parse(block.render(key));
    expect(env).toMatchObject({ ANTHROPIC_AUTH_TOKEN: key, ANTHROPIC_MODEL: model, ANTHROPIC_BASE_URL: origin });
    for (const { envKey } of CLI_TOOLS.claude.defaultModels) expect(env[envKey]).toBe(model);
    expect(block.render(masked)).not.toContain(key);
  });

  it("uses the Qwen config, not the unrelated DeepSeek guide", () => {
    const block = buildSetup("qwen", "Linux", share, model).blocks[0];
    expect(block.title).toBe("~/.qwen/settings.json");
    expect(JSON.parse(block.render(key)).security.auth.baseUrl).toBe(`${origin}/v1`);
  });

  it.each([["Win32", "Windows"], ["MacIntel", "macOS"], ["Linux x86_64", "Linux"]])("detects %s", (platform, expected) => {
    expect(detectSystem(platform)).toBe(expected);
  });
});
