import fs from "fs";
import path from "path";
import os from "os";
import crypto from "crypto";
import { execSync, exec, spawn } from "child_process";
import { promisify } from "util";
import { DATA_DIR } from "@/lib/dataDir.js";
import { NETBIRD_DIR, NETBIRD_SOCKET, NETBIRD_DAEMON_ADDR, HOSTNAME_PATTERN, SETUP_KEY_MAX_LENGTH, SETUP_KEY_PATTERN } from "./config.js";

const execAsync = promisify(exec);

const BIN_DIR = path.join(DATA_DIR, "bin");
const IS_MAC = os.platform() === "darwin";
const IS_LINUX = os.platform() === "linux";
const IS_WINDOWS = os.platform() === "win32";
const NETBIRD_BIN = path.join(BIN_DIR, IS_WINDOWS ? "netbird.exe" : "netbird");

const EXTENDED_PATH = `/usr/local/bin:/opt/homebrew/bin:/usr/sbin:/usr/bin:/bin:/snap/bin:${process.env.PATH || ""}`;

const WINDOWS_NETBIRD_BIN = "C:\\Program Files\\Netbird\\netbird.exe";

const UNIX_NETBIRD_CANDIDATES = [
  "/usr/local/bin/netbird",
  "/opt/homebrew/bin/netbird",
  "/usr/sbin/netbird",
  "/usr/bin/netbird",
];

const DAEMON_FLAG = IS_WINDOWS ? [] : ["--daemon-addr", NETBIRD_DAEMON_ADDR];

const PROBE_TTL_MS = 10000;
const PROBE_TIMEOUT_MS = 1500;

const binCache = { value: undefined, fetchedAt: 0, refreshing: false };
const statusCache = { value: null, fetchedAt: 0, refreshing: false };

function fallbackBin() {
  if (fs.existsSync(NETBIRD_BIN)) return NETBIRD_BIN;
  if (IS_WINDOWS && fs.existsSync(WINDOWS_NETBIRD_BIN)) return WINDOWS_NETBIRD_BIN;
  if (!IS_WINDOWS) return UNIX_NETBIRD_CANDIDATES.find((p) => fs.existsSync(p)) || null;
  return null;
}

function bgRefreshBin() {
  if (binCache.refreshing) return;
  binCache.refreshing = true;
  const cmd = IS_WINDOWS ? "where netbird 2>nul" : "which netbird 2>/dev/null";
  execAsync(cmd, { windowsHide: true, timeout: PROBE_TIMEOUT_MS, env: { ...process.env, PATH: EXTENDED_PATH } })
    .then(({ stdout }) => {
      const sys = stdout.trim().split(/\r?\n/)[0];
      binCache.value = sys || fallbackBin();
    })
    .catch(() => { binCache.value = fallbackBin(); })
    .finally(() => {
      binCache.fetchedAt = Date.now();
      binCache.refreshing = false;
    });
}

export function getNetbirdBin() {
  if (Date.now() - binCache.fetchedAt > PROBE_TTL_MS) bgRefreshBin();
  if (binCache.value === undefined) {
    if (fs.existsSync(NETBIRD_BIN)) binCache.value = NETBIRD_BIN;
    else if (IS_WINDOWS && fs.existsSync(WINDOWS_NETBIRD_BIN)) binCache.value = WINDOWS_NETBIRD_BIN;
    else if (!IS_WINDOWS) {
      const found = UNIX_NETBIRD_CANDIDATES.find((p) => fs.existsSync(p));
      binCache.value = found || null;
    } else binCache.value = null;
  }
  return binCache.value;
}

export function isNetbirdInstalled() {
  return getNetbirdBin() !== null;
}

function nbArgs(...args) {
  return [...DAEMON_FLAG, ...args];
}

export function parseSetupKey(setupKey) {
  const key = typeof setupKey === "string" ? setupKey.trim() : "";
  if (!key || key.length > SETUP_KEY_MAX_LENGTH) return null;
  if (!SETUP_KEY_PATTERN.test(key)) return null;
  return key;
}

export function parseHostname(hostname, fallback = "420router") {
  const name = typeof hostname === "string" ? hostname.trim().toLowerCase() : "";
  if (!name) return fallback;
  if (!HOSTNAME_PATTERN.test(name)) return null;
  return name;
}

export function parseManagementUrl(url) {
  const raw = typeof url === "string" ? url.trim() : "";
  if (!raw) return "";
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function parseNetbirdStatus(raw) {
  let json = raw;
  if (typeof raw === "string") {
    try { json = JSON.parse(raw); } catch { return null; }
  }
  if (!json || typeof json !== "object") return null;

  const ip = String(json.netbirdIp || "").split("/")[0];
  const peers = json.peers || {};
  const peersTotal = typeof peers.total === "number"
    ? peers.total
    : Array.isArray(peers.details) ? peers.details.length : 0;
  const peersConnected = typeof peers.connected === "number"
    ? peers.connected
    : Array.isArray(peers.details)
      ? peers.details.filter((p) => p && p.status === "Connected").length
      : 0;

  return {
    running: !!json.daemonStatus,
    connected: json.management?.connected === true && json.signal?.connected === true,
    managementConnected: json.management?.connected === true,
    signalConnected: json.signal?.connected === true,
    ip: ip || "",
    fqdn: json.fqdn || "",
    hostname: json.hostname || "",
    peersConnected,
    peersTotal,
  };
}

async function probeStatusAsync(bin) {
  try {
    const { stdout } = await execAsync(`"${bin}" ${DAEMON_FLAG.join(" ")} status --json`, {
      windowsHide: true, env: { ...process.env, PATH: EXTENDED_PATH }, timeout: PROBE_TIMEOUT_MS,
    });
    return parseNetbirdStatus(stdout);
  } catch (error) {
    // A busy daemon can still print usable JSON on a non-zero exit
    const parsed = parseNetbirdStatus(error?.stdout || "");
    if (parsed) return parsed;
    // Fall back to the system daemon socket installed by the OS package
    if (!IS_WINDOWS) {
      try {
        const { stdout } = await execAsync(`"${bin}" status --json`, {
          windowsHide: true, env: { ...process.env, PATH: EXTENDED_PATH }, timeout: PROBE_TIMEOUT_MS,
        });
        return parseNetbirdStatus(stdout);
      } catch { /* no system daemon */ }
    }
    return null;
  }
}

function bgRefreshStatus() {
  if (statusCache.refreshing) return;
  const bin = getNetbirdBin();
  if (!bin) {
    statusCache.value = null;
    statusCache.fetchedAt = Date.now();
    return;
  }
  statusCache.refreshing = true;
  probeStatusAsync(bin)
    .then((parsed) => { statusCache.value = parsed; })
    .catch(() => { statusCache.value = null; })
    .finally(() => {
      statusCache.fetchedAt = Date.now();
      statusCache.refreshing = false;
    });
}

export function getNetbirdStatusCached() {
  if (Date.now() - statusCache.fetchedAt > PROBE_TTL_MS) bgRefreshStatus();
  return statusCache.value;
}

export async function getNetbirdStatusStrict() {
  const bin = getNetbirdBin();
  if (!bin) return null;
  const parsed = await probeStatusAsync(bin);
  statusCache.value = parsed;
  statusCache.fetchedAt = Date.now();
  return parsed;
}

export async function isNetbirdConnectedStrict() {
  const status = await getNetbirdStatusStrict();
  return !!status?.connected;
}

export function getEndpointUrl(ip, port) {
  if (!ip) return "";
  return `http://${ip}:${port}`;
}

function validateSudoPassword(sudoPassword) {
  if (typeof sudoPassword !== "string" || sudoPassword.includes("\n")) {
    throw new Error("Invalid sudo password");
  }
}

export async function installNetbird(sudoPassword, onProgress) {
  const log = onProgress || (() => {});
  if (IS_WINDOWS) {
    log("Automatic install is not supported on Windows.");
    return { success: false, manualUrl: "https://pkgs.netbird.io/windows" };
  }
  if (IS_MAC) {
    await installNetbirdMac(log);
  } else if (isAlpine()) {
    await installNetbirdAlpine(log);
  } else {
    await installNetbirdLinux(sudoPassword, log);
  }
  binCache.value = undefined;
  binCache.fetchedAt = 0;
  return { success: true };
}

function isAlpine() {
  try { return fs.existsSync("/etc/alpine-release"); } catch { return false; }
}

async function installNetbirdMac(log) {
  if (!hasBrew()) throw new Error("Homebrew is required to install NetBird on macOS");
  log("Installing via Homebrew...");
  await new Promise((resolve, reject) => {
    const child = spawn("brew", ["install", "netbird"], {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      env: { ...process.env, PATH: EXTENDED_PATH },
    });
    child.stdout.on("data", (d) => { const line = d.toString().trim(); if (line) log(line); });
    child.stderr.on("data", (d) => { const line = d.toString().trim(); if (line) log(line); });
    child.on("close", (c) => c === 0 ? resolve() : reject(new Error(`brew install failed (code ${c})`)));
    child.on("error", reject);
  });
}

function hasBrew() {
  try { execSync("which brew", { stdio: "ignore", windowsHide: true, env: { ...process.env, PATH: EXTENDED_PATH } }); return true; } catch { return false; }
}

async function installNetbirdLinux(sudoPassword, log) {
  validateSudoPassword(sudoPassword);
  log("Downloading install script...");
  return new Promise((resolve, reject) => {
    const curlChild = spawn("curl", ["-fsSL", "https://pkgs.netbird.io/install.sh"], {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let scriptContent = "";
    let curlErr = "";
    curlChild.stdout.on("data", (d) => { scriptContent += d.toString(); });
    curlChild.stderr.on("data", (d) => { curlErr += d.toString(); });
    curlChild.on("exit", (code) => {
      if (code !== 0) return reject(new Error(`Failed to download install script: ${curlErr}`));
      log("Running install script...");
      const tmpScript = path.join(os.tmpdir(), `netbird-install-${crypto.randomBytes(8).toString("hex")}.sh`);
      try {
        fs.writeFileSync(tmpScript, scriptContent, { mode: 0o700 });
      } catch (e) {
        return reject(new Error(`Failed to write install script: ${e.message}`));
      }
      const cleanup = () => { try { fs.unlinkSync(tmpScript); } catch { /* ignore */ } };
      const child = spawn("sudo", ["-S", "sh", tmpScript], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
      let stderr = "";
      child.stdout.on("data", (d) => { const line = d.toString().trim(); if (line) log(line); });
      child.stderr.on("data", (d) => { stderr += d.toString(); });
      child.on("close", (c) => {
        cleanup();
        if (c === 0) resolve();
        else {
          const msg = (stderr.includes("incorrect password") || stderr.includes("Sorry"))
            ? "Wrong sudo password"
            : stderr || `Exit code ${c}`;
          reject(new Error(msg));
        }
      });
      child.on("error", (e) => { cleanup(); reject(e); });
      child.stdin.write(`${sudoPassword}\n`);
      child.stdin.end();
    });
    curlChild.on("error", reject);
  });
}

const RELEASE_API_URL = "https://api.github.com/repos/netbirdio/netbird/releases/latest";
const RELEASE_LATEST_URL = "https://github.com/netbirdio/netbird/releases/latest";
const RELEASE_DOWNLOAD_BASE = "https://github.com/netbirdio/netbird/releases/download";
const API_TIMEOUT_MS = 15000;
const DOWNLOAD_TIMEOUT_MS = 120000;

async function fetchReleaseVersion(log) {
  try {
    const res = await fetch(RELEASE_API_URL, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "420router" },
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const version = String(json?.tag_name || "").replace(/^v/, "");
    if (!version) throw new Error("missing tag_name");
    return version;
  } catch (apiError) {
    log(`GitHub API lookup failed (${apiError.message}), falling back to redirect...`);
    try {
      const res = await fetch(RELEASE_LATEST_URL, {
        redirect: "manual",
        headers: { "User-Agent": "420router" },
        signal: AbortSignal.timeout(API_TIMEOUT_MS),
      });
      const location = res.headers.get("location") || "";
      const match = location.match(/\/releases\/tag\/v?([^/?#]+)/);
      if (!match) throw new Error(`no tag in redirect (HTTP ${res.status})`);
      return match[1];
    } catch (fallbackError) {
      throw new Error(`NetBird release lookup failed: ${fallbackError.message}`);
    }
  }
}

async function fetchDownload(url, dest, log) {
  let res;
  try {
    res = await fetch(url, {
      headers: { "User-Agent": "420router" },
      redirect: "follow",
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error(`Download failed: ${error.message}`);
  }
  if (!res.ok) throw new Error(`Download failed (HTTP ${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(dest, buf);
  log(`Downloaded ${path.basename(dest)} (${buf.length} bytes)`);
}

async function installNetbirdAlpine(log) {
  const arch = os.arch() === "arm64" ? "arm64" : "amd64";
  log("Resolving latest NetBird release...");
  const version = await fetchReleaseVersion(log);
  const asset = `netbird_${version}_linux_${arch}.tar.gz`;
  const checksumsAsset = `netbird_${version}_checksums.txt`;
  const baseUrl = `${RELEASE_DOWNLOAD_BASE}/v${version}`;
  log(`Downloading NetBird ${version} (${arch})...`);
  fs.mkdirSync(BIN_DIR, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "netbird-dl-"));
  const archivePath = path.join(tmpDir, asset);
  const checksumsPath = path.join(tmpDir, checksumsAsset);
  try {
    await fetchDownload(`${baseUrl}/${asset}`, archivePath, log);
    await fetchDownload(`${baseUrl}/${checksumsAsset}`, checksumsPath, log);
    log("Verifying checksum...");
    const expected = fs.readFileSync(checksumsPath, "utf8")
      .split(/\r?\n/)
      .map((line) => line.trim().split(/\s+/))
      .find((parts) => parts[1] === asset);
    if (!expected) throw new Error("Checksum for release asset not found");
    const actual = crypto.createHash("sha256").update(fs.readFileSync(archivePath)).digest("hex");
    if (actual !== expected[0].toLowerCase()) throw new Error("Checksum mismatch");
    log("Extracting...");
    execSync(`tar -xzf "${archivePath}" -C "${tmpDir}"`, { stdio: "ignore", windowsHide: true });
    const extracted = path.join(tmpDir, "netbird");
    if (!fs.existsSync(extracted)) throw new Error("netbird binary missing in archive");
    fs.copyFileSync(extracted, NETBIRD_BIN);
    fs.chmodSync(NETBIRD_BIN, 0o755);
    log("NetBird installed.");
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

function ensureNetbirdDir() {
  fs.mkdirSync(NETBIRD_DIR, { recursive: true });
}

async function daemonReachable() {
  const status = await probeStatusAsync(getNetbirdBin());
  return !!status?.running;
}

export async function startDaemon(sudoPassword) {
  const bin = getNetbirdBin();
  if (!bin) throw new Error("NetBird not installed");
  if (await daemonReachable()) return;

  ensureNetbirdDir();

  if (IS_WINDOWS) {
    try { execSync("net start Netbird", { stdio: "ignore", windowsHide: true, timeout: 10000 }); } catch { /* already running or needs admin */ }
    return;
  }

  const env = {
    ...process.env,
    PATH: EXTENDED_PATH,
    NB_STATE_DIR: NETBIRD_DIR,
    NB_WG_KERNEL_DISABLED: "true",
  };
  if (IS_LINUX && !fs.existsSync("/dev/net/tun")) {
    env.NB_USE_NETSTACK_MODE = "true";
  }

  const child = spawn(bin, ["service", "run", ...DAEMON_FLAG], {
    detached: true,
    stdio: "ignore",
    cwd: os.tmpdir(),
    env,
  });
  child.unref();
  await new Promise((r) => setTimeout(r, 3000));
}

export async function connectNetbird({ setupKey, hostname, managementUrl = "" } = {}) {
  const bin = getNetbirdBin();
  if (!bin) throw new Error("NetBird not installed");
  const key = parseSetupKey(setupKey);
  if (!key) throw new Error("Invalid setup key");
  const name = parseHostname(hostname);
  if (!name) throw new Error("Invalid hostname");
  const mgmt = parseManagementUrl(managementUrl);
  if (mgmt === null) throw new Error("Invalid management URL");

  // Keep the key out of the process argv (readable via /proc): pass it via env instead
  const args = nbArgs("up", "--hostname", name, "--disable-dns");
  if (mgmt) args.push("--management-url", mgmt);

  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      env: { ...process.env, PATH: EXTENDED_PATH, NB_SETUP_KEY: key },
    });
    let output = "";
    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error("netbird up timed out"));
    }, 30000);
    child.stdout.on("data", (d) => { output += d.toString(); });
    child.stderr.on("data", (d) => { output += d.toString(); });
    child.on("error", (err) => { clearTimeout(timeout); reject(err); });
    child.on("close", (code) => {
      clearTimeout(timeout);
      if (code === 0) resolve({ success: true });
      else reject(new Error(`netbird up failed (code ${code}): ${output.trim().slice(0, 300)}`));
    });
  });
}

export async function disconnectNetbird() {
  const bin = getNetbirdBin();
  if (!bin) return { success: true };
  try {
    await execAsync(`"${bin}" ${DAEMON_FLAG.join(" ")} down`, {
      windowsHide: true, env: { ...process.env, PATH: EXTENDED_PATH }, timeout: 15000,
    });
  } catch {
    return { success: false };
  }
  statusCache.value = null;
  statusCache.fetchedAt = 0;
  return { success: true };
}

export async function stopDaemon() {
  if (IS_WINDOWS) return;
  try { execSync("pkill -f \"netbird service run\"", { stdio: "ignore", timeout: 3000 }); } catch { /* ignore */ }
  try { if (fs.existsSync(NETBIRD_SOCKET)) fs.unlinkSync(NETBIRD_SOCKET); } catch { /* ignore */ }
}
