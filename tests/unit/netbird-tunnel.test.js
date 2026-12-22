import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cp = vi.hoisted(() => ({ exec: null, spawn: null }));
const auth = vi.hoisted(() => ({ admin: true }));

vi.mock("node:child_process", () => ({
  exec: (...args) => cp.exec(...args),
  spawn: (...args) => cp.spawn(...args),
  execSync: () => "",
}));

vi.mock("next/server", () => ({
  NextResponse: {
    json: (body, init) => ({ status: init?.status || 200, body }),
  },
}));

vi.mock("@/lib/auth/currentUser", () => ({
  requireAdmin: async () => (auth.admin ? { role: "admin" } : null),
}));

const STATUS_JSON = {
  daemonStatus: true,
  netbirdIp: "100.87.12.34/16",
  fqdn: "420router.netbird.cloud",
  hostname: "420router",
  management: { connected: true, url: "https://api.netbird.io:443" },
  signal: { connected: true, url: "https://signal.netbird.io:443" },
  peers: {
    total: 3,
    connected: 2,
    details: [
      { fqdn: "laptop.netbird.cloud", status: "Connected" },
      { fqdn: "phone.netbird.cloud", status: "Connected" },
      { fqdn: "nas.netbird.cloud", status: "Disconnected" },
    ],
  },
};

describe("netbird tunnel", () => {
  let dataDir;

  beforeEach(() => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "9router-netbird-"));
    fs.mkdirSync(path.join(dataDir, "bin"), { recursive: true });
    fs.writeFileSync(path.join(dataDir, "bin", "netbird"), "#!/bin/sh\n", { mode: 0o755 });
    fs.mkdirSync(path.join(dataDir, "netbird"), { recursive: true });
    process.env.DATA_DIR = dataDir;
    process.env.PORT = "20128";
    cp.exec = null;
    cp.spawn = null;
    auth.admin = true;
    vi.resetModules();
  });

  afterEach(() => {
    delete process.env.DATA_DIR;
    delete process.env.PORT;
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
  });

  it("parses netbird status --json", async () => {
    const { parseNetbirdStatus } = await import("../../src/lib/tunnel/netbird/netbird.js");
    const parsed = parseNetbirdStatus(STATUS_JSON);
    expect(parsed).toMatchObject({
      running: true,
      connected: true,
      managementConnected: true,
      signalConnected: true,
      ip: "100.87.12.34",
      fqdn: "420router.netbird.cloud",
      peersConnected: 2,
      peersTotal: 3,
    });
  });

  it("parses status from a raw JSON string and derives peers from details", async () => {
    const { parseNetbirdStatus } = await import("../../src/lib/tunnel/netbird/netbird.js");
    const raw = JSON.stringify({
      daemonStatus: true,
      netbirdIp: "100.87.1.2/16",
      management: { connected: true },
      signal: { connected: false },
      peers: { details: [{ status: "Connected" }, { status: "Disconnected" }] },
    });
    const parsed = parseNetbirdStatus(raw);
    expect(parsed.connected).toBe(false);
    expect(parsed.signalConnected).toBe(false);
    expect(parsed.peersConnected).toBe(1);
    expect(parsed.peersTotal).toBe(2);
  });

  it("returns null for invalid status output", async () => {
    const { parseNetbirdStatus } = await import("../../src/lib/tunnel/netbird/netbird.js");
    expect(parseNetbirdStatus("not json")).toBeNull();
    expect(parseNetbirdStatus(null)).toBeNull();
  });

  it("validates setup keys", async () => {
    const { parseSetupKey } = await import("../../src/lib/tunnel/netbird/netbird.js");
    expect(parseSetupKey("A1B2C3D4-E5F6-7890-ABCD-EF1234567890")).toBe("A1B2C3D4-E5F6-7890-ABCD-EF1234567890");
    expect(parseSetupKey("abcDEF1234567890+/-=")).toBe("abcDEF1234567890+/-=");
    expect(parseSetupKey("")).toBeNull();
    expect(parseSetupKey("key with space")).toBeNull();
    expect(parseSetupKey("key;rm -rf /")).toBeNull();
    expect(parseSetupKey("a".repeat(129))).toBeNull();
    expect(parseSetupKey(123)).toBeNull();
  });

  it("validates hostnames", async () => {
    const { parseHostname } = await import("../../src/lib/tunnel/netbird/netbird.js");
    expect(parseHostname("420router")).toBe("420router");
    expect(parseHostname("My-Router")).toBe("my-router");
    expect(parseHostname("")).toBe("420router");
    expect(parseHostname("bad host")).toBeNull();
    expect(parseHostname("a".repeat(64))).toBeNull();
  });

  it("normalizes the management URL", async () => {
    const { parseManagementUrl } = await import("../../src/lib/tunnel/netbird/netbird.js");
    expect(parseManagementUrl("https://api.netbird.io/some/path")).toBe("https://api.netbird.io");
    expect(parseManagementUrl("")).toBe("");
    expect(parseManagementUrl("ftp://api.netbird.io")).toBeNull();
    expect(parseManagementUrl("not a url")).toBeNull();
  });

  it("never returns or logs the setup key", async () => {
    const setupKey = "SECRET-KEY-1234567890";
    const execCalls = [];
    fs.writeFileSync(path.join(dataDir, "bin", "netbird"), "#!/bin/sh\n", { mode: 0o755 });
    cp.exec = (cmd, opts, cb) => {
      execCalls.push({ cmd, env: opts?.env || {} });
      const callback = typeof opts === "function" ? opts : cb;
      if (/status --json/.test(cmd)) {
        callback(null, { stdout: JSON.stringify(STATUS_JSON), stderr: "" });
      } else {
        callback(new Error("command failed"), { stdout: "", stderr: "" });
      }
      return { on: () => {} };
    };
    const spawnCalls = [];
    cp.spawn = (bin, args, opts) => {
      spawnCalls.push({ bin, args, env: opts?.env || {} });
      const handlers = {};
      const child = {
        stdout: { on: (ev, fn) => { handlers[`stdout:${ev}`] = fn; } },
        stderr: { on: (ev, fn) => { handlers[`stderr:${ev}`] = fn; } },
        on: (ev, fn) => { handlers[ev] = fn; },
        kill: () => {},
      };
      setImmediate(() => {
        handlers["stdout:data"]?.(Buffer.from(""));
        handlers.close?.(0);
      });
      return child;
    };

    const { enableNetbird } = await import("../../src/lib/tunnel/netbird/manager.js");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const result = await enableNetbird({ setupKey, hostname: "420router" });

    const everything = JSON.stringify(result) + JSON.stringify(execCalls.map((c) => c.cmd)) + JSON.stringify(spawnCalls.map((c) => c.args));
    expect(everything).not.toContain(setupKey);
    expect(result.success).toBe(true);
    expect(spawnCalls.every((c) => !c.args.includes(setupKey))).toBe(true);
    expect(spawnCalls.every((c) => !JSON.stringify(c.env).includes(setupKey))).toBe(true);
    expect(everything).not.toContain(setupKey);
    const logged = [...errorSpy.mock.calls, ...logSpy.mock.calls].flat().join(" ");
    expect(logged).not.toContain(setupKey);

    errorSpy.mockRestore();
    logSpy.mockRestore();
  });

  it("blocks netbird routes without admin", async () => {
    auth.admin = false;
    const routes = {
      status: "@/app/api/tunnel/netbird-status/route.js",
      install: "@/app/api/tunnel/netbird-install/route.js",
      enable: "@/app/api/tunnel/netbird-enable/route.js",
      disable: "@/app/api/tunnel/netbird-disable/route.js",
    };
    for (const file of Object.values(routes)) {
      const mod = await import(file);
      const handler = mod.GET || mod.POST;
      const request = { json: async () => ({ setupKey: "A1B2C3D4" }) };
      const res = await handler(request);
      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
    }
  });
});
