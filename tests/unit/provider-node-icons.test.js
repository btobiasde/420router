import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const { nodeIconFile, rememberNodeIcons, getProviderIconSrc } = await import("../../src/shared/utils/providerIcon.js");

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

describe("nodeIconFile", () => {
  it("maps known hosts to their logo file", () => {
    expect(nodeIconFile("https://openscale.so/v1")).toBe("openscale.png");
    expect(nodeIconFile("https://deeprelay.ai")).toBe("deeprelay.png");
    expect(nodeIconFile("https://api.inferdex.dev/v1")).toBe("inferdex.png");
    expect(nodeIconFile("https://subq.ai/v1/chat")).toBe("subq.png");
    expect(nodeIconFile("https://malibu.tech")).toBe("malibu.png");
    expect(nodeIconFile("https://api.hetzner.com/v1")).toBe("hetzner.png");
    expect(nodeIconFile("https://codefast.app")).toBe("codefast.png");
    expect(nodeIconFile("https://apivolta.com/v1")).toBe("apivolta.png");
  });

  it("is case-insensitive on the host", () => {
    expect(nodeIconFile("https://OPENSCALE.SO/v1")).toBe("openscale.png");
  });

  it("rejects lookalike hosts and other domains", () => {
    expect(nodeIconFile("https://evilmalibu.tech")).toBeNull();
    expect(nodeIconFile("https://malibu.tech.evil.com")).toBeNull();
    expect(nodeIconFile("https://notopenscale.so")).toBeNull();
    expect(nodeIconFile("https://example.com/v1")).toBeNull();
  });

  it("returns null for broken input", () => {
    expect(nodeIconFile("not a url")).toBeNull();
    expect(nodeIconFile("")).toBeNull();
    expect(nodeIconFile(null)).toBeNull();
    expect(nodeIconFile(undefined)).toBeNull();
    expect(nodeIconFile(123)).toBeNull();
  });
});

describe("rememberNodeIcons", () => {
  it("remembers the icon per node id, case-insensitive", () => {
    rememberNodeIcons([
      { id: "openai-compatible-chat-1111", baseUrl: "https://deeprelay.ai/v1" },
      { id: "OpenAI-Compatible-Chat-2222", baseUrl: "https://subq.ai/v1" },
    ]);
    expect(getProviderIconSrc("openai-compatible-chat-1111")).toBe("/providers/deeprelay.png");
    expect(getProviderIconSrc("openai-compatible-chat-2222")).toBe("/providers/subq.png");
  });

  it("ignores unknown nodes and malformed entries", () => {
    rememberNodeIcons([
      { id: "openai-compatible-chat-3333", baseUrl: "https://example.com/v1" },
      { id: "openai-compatible-chat-4444", baseUrl: "broken" },
      { baseUrl: "https://subq.ai/v1" },
      null,
    ]);
    expect(getProviderIconSrc("openai-compatible-chat-3333")).toBe("/providers/oai-cc.png");
    expect(getProviderIconSrc("openai-compatible-chat-4444")).toBe("/providers/oai-cc.png");
    expect(getProviderIconSrc("openai-compatible-chat-missing")).toBe("/providers/oai-cc.png");
  });

  it("handles non-array input silently", () => {
    expect(() => rememberNodeIcons(null)).not.toThrow();
    expect(() => rememberNodeIcons({})).not.toThrow();
  });
});

describe("getProviderIconSrc fallbacks", () => {
  it("keeps the generic icons for unremembered compatible nodes", () => {
    expect(getProviderIconSrc("openai-compatible-chat-unknown")).toBe("/providers/oai-cc.png");
    expect(getProviderIconSrc("openai-compatible-responses-unknown")).toBe("/providers/oai-r.png");
    expect(getProviderIconSrc("anthropic-compatible-unknown")).toBe("/providers/anthropic-m.png");
  });
});

describe("mapped files exist in public/providers", () => {
  it("ships every mapped logo", () => {
    const files = [
      "openscale.png",
      "deeprelay.png",
      "inferdex.png",
      "subq.png",
      "malibu.png",
      "hetzner.png",
      "codefast.png",
      "apivolta.png",
    ];
    for (const file of files) {
      expect(existsSync(join(REPO_ROOT, "public", "providers", file))).toBe(true);
    }
  });
});
