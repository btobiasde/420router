import { describe, expect, it } from "vitest";
import { compareLooseVersions, parseLooseVersion } from "../../src/lib/runtimeEnv.js";
import { summarizeByApiKey } from "../../src/lib/usageByApiKey.js";
import { isPublicHttpUrl, matchKnownEndpoint } from "../../src/app/(dashboard)/dashboard/cli-tools/components/cliEndpointMatch.js";

describe("loose version compare", () => {
  it("ignores custom suffixes instead of producing NaN", () => {
    expect(parseLooseVersion("0.5.10-custom.8")).toEqual([0, 5, 10]);
    expect(compareLooseVersions("0.5.12", "0.5.10-custom.8")).toBe(1);
    expect(compareLooseVersions("0.5.10-custom.8", "0.5.10")).toBe(0);
  });
});

describe("public 9Router URLs for Cursor", () => {
  it("accepts the public dashboard host and rejects loopback", () => {
    expect(isPublicHttpUrl("https://kuenstliche-intelligenz.jonas-johannes-peter-wolffsberger.gay")).toBe(true);
    expect(isPublicHttpUrl("http://localhost:20128")).toBe(false);
    expect(matchKnownEndpoint("https://example.invalid/v1")).toBe(true);
  });
});

describe("usage by API key", () => {
  it("rolls model rows up to one card per key", () => {
    const rows = summarizeByApiKey({
      "sk-aaa|gpt-5.6-sol|codex": { apiKeyKey: "sk-aaa", keyName: "prod", rawModel: "gpt-5.6-sol", requests: 10, promptTokens: 100, completionTokens: 20, cost: 1.5, lastUsed: "2026-09-14" },
      "sk-aaa|grok-4|xai": { apiKeyKey: "sk-aaa", keyName: "prod", rawModel: "grok-4", requests: 2, promptTokens: 10, completionTokens: 5, cost: 0.2, lastUsed: "2026-09-13" },
      "sk-bbb|gpt-5.6-sol|codex": { apiKeyKey: "sk-bbb", keyName: "dev", rawModel: "gpt-5.6-sol", requests: 1, promptTokens: 5, completionTokens: 1, cost: 0.1, lastUsed: "2026-09-12" },
    });
    expect(rows).toHaveLength(2);
    expect(rows[0].keyName).toBe("prod");
    expect(rows[0].requests).toBe(12);
    expect(rows[0].models).toBe(2);
    expect(rows[1].keyName).toBe("dev");
  });
});
