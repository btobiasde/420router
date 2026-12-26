import fs from "node:fs";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const dir = require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "cls-check-"));
  process.env.DATA_DIR = dir;
  return { dir, admin: vi.fn(), viewer: vi.fn(), fetch: vi.fn() };
});
vi.mock("@/lib/auth/currentUser", () => ({ requireAdmin: mocks.admin, requireUsageViewer: mocks.viewer }));
vi.mock("open-sse/utils/proxyFetch.js", async (original) => ({ ...(await original()), proxyAwareFetch: mocks.fetch }));
vi.mock("@/lib/usageDb.js", () => ({
  trackPendingRequest: vi.fn(), appendRequestLog: vi.fn(async () => {}),
  saveRequestDetail: vi.fn(async () => {}), saveRequestUsage: vi.fn(async () => {}),
}));

const control = await import("@/app/api/hybrid-cls/route.js");
const insights = await import("@/app/api/hybrid-cls/insights/route.js");
const { getAdapter } = await import("@/lib/db/driver.js");
const { createProviderConnection, deleteProviderConnection } = await import("@/lib/db/repos/connectionsRepo.js");
const { getCustomModels } = await import("@/lib/db/repos/aliasRepo.js");
const { getClsBinding, recordClsMetrics, getClsInsights } = await import("@/lib/db/repos/hybridClsRepo.js");
const { clsDispatch, readClsMetrics } = await import("@/lib/hybridCls/protocol.js");
const { HYBRID_CLS_DEFAULTS: policy } = await import("@/shared/constants/hybridCls.js");
const { operatorApiAllowed } = await import("@/lib/auth/operatorPolicy.js");
const { handleChatCore } = await import("open-sse/handlers/chatCore.js");
const { connectionToDraft, validateDraft, draftToPolicy } = await import("@/app/(dashboard)/dashboard/token-saver/components/hybridClsModel.js");

const service = { protocol: 1, model: "local-tiny", device: "cpu", sessions: 2, kvBytes: 120, registerBytes: 300, adapterBytes: 200, clsSupported: true };
const provider = "openai-compatible-chat-local";
const account = { provider, name: "CLS test", authType: "apikey", apiKey: "test-service-key", providerSpecificData: { baseUrl: "http://127.0.0.1:8000/v1", prefix: "clstest", apiType: "chat" } };
const session = { apiKeyId: "client-a", clientSessionId: "test-chat" };
const metrics = { backend: "cls_v2", reason: "long", contextTokens: 8092, queryTokens: 21, cacheHit: false, diff: false, spill: false, sessions: 1, registerBytes: 111, kvBytes: 222, adapterBytes: 333, tttStepsRun: 3, retainedSpans: 7, evictedCandidates: 1, hippocampusTokens: 512, prefillMs: 120, queryMs: 5.5 };
const api = "http://localhost/api/hybrid-cls";
const send = (method, body) => control[method](new Request(api, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
const status = (overrides = {}) => Response.json({ success: true, data: { ...service, ...overrides, token: "never-return" } });
let connection, id, credentials;
const save = (enabled = true, patch = {}) => send("PUT", { connectionId: id, enabled, policy: { ...policy, ...patch } });

beforeEach(async () => {
  mocks.admin.mockResolvedValue({ role: "admin" });
  mocks.viewer.mockResolvedValue({ role: "operator" });
  mocks.fetch.mockReset().mockImplementation(async () => status());
  const db = await getAdapter();
  db.run("DELETE FROM hybridClsRollup");
  db.run("DELETE FROM providerConnections");
  connection = await createProviderConnection(account);
  id = connection.id;
  credentials = { ...account, connectionId: id };
});

afterAll(async () => {
  (await getAdapter()).close();
  fs.rmSync(mocks.dir, { recursive: true, force: true, maxRetries: 3 });
});

describe("Hybrid CLS control", () => {
  it("reserves controls for admins and grants only Insights to operators", async () => {
    mocks.admin.mockResolvedValue(null);
    expect((await control.GET()).status).toBe(403);
    expect((await save()).status).toBe(403);
    expect((await send("POST", { connectionId: id, action: "clear" })).status).toBe(403);
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(operatorApiAllowed("/api/hybrid-cls/insights", "GET")).toBe(true);
    expect(operatorApiAllowed("/api/hybrid-cls", "GET")).toBe(false);
    expect(operatorApiAllowed("/api/hybrid-cls/insights", "POST")).toBe(false);
    expect((await insights.GET(new Request(api))).status).toBe(200);
    mocks.viewer.mockResolvedValue(null);
    expect((await insights.GET(new Request(api))).status).toBe(403);
  });

  it("uses stored chat connections, never a request-supplied URL or unrelated credentials", async () => {
    for (const [i, baseUrl] of ["http://remote.test/v1", "https://bad:secret@example.test/v1", "file:///x", "https://example.test?token=x"].entries()) {
      await createProviderConnection({ ...account, name: `invalid-${i}`, providerSpecificData: { baseUrl } });
    }
    await createProviderConnection({ ...account, provider: "claude" });
    await createProviderConnection({ ...account, name: "responses", providerSpecificData: { ...account.providerSpecificData, apiType: "responses" } });
    const result = await (await control.GET()).json();
    expect(result.data.connections).toEqual([expect.objectContaining({ id, enabled: false, model: null, policy })]);
    expect(JSON.stringify(result)).not.toContain(account.apiKey);
    expect((await send("POST", { connectionId: id, action: "status", url: "http://bad.test" })).status).toBe(400);
    expect(mocks.fetch).not.toHaveBeenCalled();
    const check = await (await send("POST", { connectionId: id, action: "status" })).json();
    expect(check.data).toEqual(service);
    expect(mocks.fetch).toHaveBeenCalledWith(`${account.providerSpecificData.baseUrl}/hybrid-cls/status`, expect.objectContaining({ redirect: "error", headers: expect.objectContaining({ Authorization: `Bearer ${account.apiKey}` }) }), expect.anything());
  });

  it("rejects malformed, unsupported and offline services, but can always turn off", async () => {
    for (const bad of [status({ protocol: 2 }), status({ model: "bad|id" }), status({ sessions: -1 }), Response.json({ data: service }), new Response("broken")]) {
      mocks.fetch.mockResolvedValueOnce(bad);
      expect((await save()).status).toBe(502);
    }
    mocks.fetch.mockResolvedValueOnce(status({ clsSupported: false }));
    expect((await save()).status).toBe(422);
    expect(await getClsBinding(id)).toBeNull();
    expect((await save()).status).toBe(200);
    expect(await getCustomModels()).toContainEqual(expect.objectContaining({ providerAlias: provider, id: service.model }));
    mocks.fetch.mockRejectedValue(new Error(account.apiKey));
    expect((await save()).status).toBe(502);
    expect((await save(false)).status).toBe(200);
    expect(await clsDispatch(provider, credentials, session)).toBeNull();
    await deleteProviderConnection(id);
    expect(await getClsBinding(id)).toBeNull();
  });

  it("checks protocol before clearing cache and verifies the result", async () => {
    const clear = () => send("POST", { connectionId: id, action: "clear" });
    mocks.fetch.mockResolvedValueOnce(status({ protocol: 0 }));
    expect((await clear()).status).toBe(502);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    mocks.fetch.mockResolvedValueOnce(status()).mockResolvedValueOnce(status({ sessions: 0, registerBytes: 0, kvBytes: 0 }));
    expect((await (await clear()).json()).data.sessions).toBe(0);
    expect(mocks.fetch.mock.calls.at(-1)[1].method).toBe("POST");
    expect((await clear()).status).toBe(502);
  });

  it("validates drafts and strict wire policy against the same constraints", async () => {
    const draft = connectionToDraft({ enabled: true }, policy);
    expect(validateDraft(draft)).toEqual({});
    expect(draftToPolicy(draft)).toEqual(policy);
    expect(validateDraft({ ...draft, tttMicroChunkSize: "257" })).toHaveProperty("tttMicroChunkSize");
    for (const patch of [{ unknown: 1 }, { minClsTokens: true }, { minReuseQueries: 0 }, { expectedQueries: 1.5 }, { budgetMiB: "5" }, { maxCachedSessions: 100 }, { mode: "other" }, { salienceMode: "" }, { tttMicroChunkSize: 257 }, { kvQuantBits: 16 }, { incremental: 1 }]) {
      expect((await save(true, patch)).status).toBe(400);
    }
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});

describe("Hybrid CLS routing and metrics", () => {
  it("scopes cached context to the tenant, model, session and verified endpoint", async () => {
    expect(await clsDispatch(provider, credentials, session)).toBeNull();
    await save();
    const scope = async (s) => (await clsDispatch(provider, credentials, s)).headers["X-Hybrid-CLS-Scope"];
    const first = await scope(session);
    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(await scope(session)).toBe(first);
    expect(await scope({ ...session, apiKeyId: "client-b" })).not.toBe(first);
    expect(await scope({ ...session, clientSessionId: "other" })).not.toBe(first);
    expect(await scope({ id: "anonymous" })).toBeUndefined();
    expect(await clsDispatch(provider, { ...credentials, providerSpecificData: { baseUrl: "https://other.test/v1" } }, session)).toBeNull();
    expect(await clsDispatch("codex", credentials, session)).toBeNull();
    expect(await clsDispatch(provider, { ...credentials, runtimeTransport: { baseUrl: "https://x.test" } }, session)).toBeNull();
  });

  it.each([false, true])("carries policy through chatCore, preserves usage and suppresses private headers (stream=%s)", async (stream) => {
    await save();
    const hybridCls = await clsDispatch(provider, credentials, session);
    const usage = { prompt_tokens: 8113, completion_tokens: 1, total_tokens: 8114 };
    const part = { id: "chatcmpl-test", model: service.model, choices: [{ index: 0, [stream ? "delta" : "message"]: { role: "assistant", content: "hello" }, finish_reason: "stop" }], usage };
    mocks.fetch.mockImplementation(async () => new Response(stream ? `data: ${JSON.stringify(part)}\n\ndata: [DONE]\n\n` : JSON.stringify(part), {
      headers: { "Content-Type": stream ? "text/event-stream" : "application/json", "X-Hybrid-CLS-Metrics": JSON.stringify(metrics) },
    }));
    const call = (model) => handleChatCore({
      modelInfo: { provider, model }, body: { model: `${provider}/${model}`, stream, messages: [{ role: "user", content: "hello" }] },
      credentials, connectionId: id, hybridCls, sourceFormatOverride: "openai", clientRawRequest: { endpoint: "/v1/chat/completions", headers: { "x-hybrid-cls-scope": "untrusted" } },
      providerOverrides: { headers: { "x-hybrid-cls-scope": "invalid", "X-Extra": "keep" } },
      log: { info() {}, warn() {}, debug() {}, error() {}, line() {}, errorLine() {} },
    });
    const result = await call(service.model);
    expect(result.success).toBe(true);
    expect(result.response.headers.has("x-hybrid-cls-metrics")).toBe(false);
    expect(await result.response.text()).toContain("hello");
    const upstream = mocks.fetch.mock.calls.at(-1)[1];
    expect(upstream.redirect).toBe("error");
    expect(upstream.headers).toMatchObject({ ...hybridCls.headers, "X-Extra": "keep" });
    expect(upstream.headers["x-hybrid-cls-scope"]).toBeUndefined();
    expect(upstream.body).not.toContain("hybrid-cls");
    const other = await call("other-model");
    await other.response.text();
    expect(mocks.fetch.mock.calls.at(-1)[1].headers["X-Hybrid-CLS-Policy"]).toBeUndefined();
    expect((await getClsInsights({ period: "7d" })).totals).toMatchObject({ requests: 1, cls: 1, avgQueryMs: 5.5 });
  });

  it("does not manufacture counters or timings from bad headers", () => {
    for (const value of ["b".repeat(3000), "invalid", null, {}, { ...metrics, reason: "other" }, { ...metrics, diff: true }, { ...metrics, queryMs: -1 }, { ...metrics, sessions: "1" }]) {
      expect(readClsMetrics(new Response(null, { headers: { "x-hybrid-cls-metrics": JSON.stringify(value) } }))).toBeNull();
    }
  });

  it("weights measured calls, separates spill from errors and filters the 60-day rollup", async () => {
    const now = Date.parse("2026-12-26T01:15:00Z");
    const day = 86400000;
    const put = (m, at = now) => recordClsMetrics(id, service.model, m, at);
    await put(metrics, now - 61 * day);
    await put(metrics, now - 2 * day);
    await put(metrics);
    await put({ ...metrics, prefillMs: 100 });
    await put({ ...metrics, reason: "warm", cacheHit: true, diff: true, prefillMs: 10, queryMs: 1 });
    await put({ ...metrics, reason: "spill", backend: "standard_kv", spill: true, queryMs: 0, prefillMs: 10 });
    await put(null);
    await recordClsMetrics("deleted", "another", null, now);
    const report = await getClsInsights({ period: "24h", connectionId: id }, now);
    expect(report.totals).toMatchObject({ requests: 5, errors: 1, hits: 1, spills: 1, diffs: 1, cls: 3, standard: 1, avgPrefillMs: 60, avgQueryMs: 4, peakRegisterBytes: 111, peakAdapterBytes: 333, tttStepsRun: 12, retainedSpans: 28, evictedCandidates: 4, avgHippocampusTokens: 512 });
    expect(report.byReason).toContainEqual({ reason: "long", count: 2 });
    expect(report.series).toEqual([{ bucket: "2026-12-26T01:00:00.000Z", ...report.totals }]);
    expect(report.byModel).toEqual([{ model: service.model, ...report.totals }]);
    expect((await getClsInsights({ period: "60d", model: service.model }, now)).totals.requests).toBe(6);
    expect((await getClsInsights({ period: "60d", model: "another" }, now)).totals).toMatchObject({ requests: 1, avgQueryMs: null, avgPrefillMs: null, peakKvBytes: null });
    expect((await insights.GET(new Request(`${api}/insights?period=constructor`))).status).toBe(400);
    expect((await insights.GET(new Request(`${api}/insights?connectionId=bad%00id`))).status).toBe(400);
  });
});
