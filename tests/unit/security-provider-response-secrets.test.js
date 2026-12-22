import { describe, it, expect } from "vitest";
import {
  toProviderConnectionResponse,
  isSensitiveProviderDataKey,
} from "../../src/lib/providerConnectionResponse.js";

const LEAKY_CONNECTION = {
  id: "c1",
  provider: "grok-web",
  authType: "cookie",
  name: "Grok",
  apiKey: "sk-top-level",
  accessToken: "at",
  refreshToken: "rt",
  idToken: "it",
  providerSpecificData: {
    region: "eu",
    cookie: "sso=abc",
    webCookie: "session=abc",
    mimoPassToken: "mimo",
    copilotToken: "cop",
    storageState: { cookies: [{ name: "sid", value: "x" }] },
    sessionToken: "sess",
    nested: { refresh_token: "inner", label: "keep-me" },
    emptySecret: "",
  },
};

describe("provider connection responses never carry secrets", () => {
  it("classifies credential-bearing keys case-insensitively", () => {
    for (const key of ["cookie", "webCookie", "copilotToken", "storageState", "sessionToken", "clientSecret", "PASSWORD", "nested_session"]) {
      expect(isSensitiveProviderDataKey(key)).toBe(true);
    }
    for (const key of ["region", "proxyPoolId", "usageCaps", "baseUrl", "accountId"]) {
      expect(isSensitiveProviderDataKey(key)).toBe(false);
    }
  });

  it("strips top-level tokens and every sensitive providerSpecificData field", () => {
    const out = toProviderConnectionResponse(LEAKY_CONNECTION);
    expect(out.apiKey).toBeUndefined();
    expect(out.accessToken).toBeUndefined();
    expect(out.refreshToken).toBeUndefined();
    expect(out.idToken).toBeUndefined();

    const psd = out.providerSpecificData;
    for (const key of ["cookie", "webCookie", "mimoPassToken", "copilotToken", "storageState", "sessionToken"]) {
      expect(psd[key]).toBeUndefined();
    }
    expect(psd.nested.refresh_token).toBeUndefined();
    expect(psd.nested.label).toBe("keep-me");
    expect(psd.region).toBe("eu");
  });

  it("replaces each removed secret with a has<Name> marker", () => {
    const psd = toProviderConnectionResponse(LEAKY_CONNECTION).providerSpecificData;
    expect(psd.hasCookie).toBe(true);
    expect(psd.hasWebCookie).toBe(true);
    expect(psd.hasMimoPassToken).toBe(true);
    expect(psd.hasCopilotToken).toBe(true);
    expect(psd.hasStorageState).toBe(true);
    expect(psd.hasSessionToken).toBe(true);
    // Empty secrets were never stored, so no marker claims otherwise.
    expect(psd.hasEmptySecret).toBeUndefined();
  });

  it("does not serialize any secret value anywhere in the response", () => {
    const json = JSON.stringify(toProviderConnectionResponse(LEAKY_CONNECTION));
    for (const secret of ["sk-top-level", "sso=abc", "session=abc", "mimo", "cop", "sess", "inner"]) {
      expect(json).not.toContain(secret);
    }
  });

  it("keeps non-sensitive provider data intact", () => {
    const out = toProviderConnectionResponse({
      id: "c2",
      provider: "minimax-code",
      providerSpecificData: { mcodeDataDir: "/home/u/.minimax", connectionProxyEnabled: true },
    });
    expect(out.providerSpecificData).toEqual({ mcodeDataDir: "/home/u/.minimax", connectionProxyEnabled: true });
  });
});
