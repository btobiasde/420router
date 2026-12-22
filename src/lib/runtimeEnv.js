import fs from "node:fs";
import pkg from "../../package.json" with { type: "json" };

export function isDockerRuntime() {
  if (process.env.NINEROUTER_DOCKER === "1" || process.env.NINEROUTER_DOCKER === "true") return true;
  if (process.env.DATA_DIR === "/app/data") return true;
  try {
    return fs.existsSync("/.dockerenv");
  } catch {
    return false;
  }
}

// 420router is not published on npm, so the upstream npm updater must never
// replace it. Anything that is not exactly the upstream package counts.
export function isPrivateBuild() {
  const name = String(pkg.name || "");
  return name !== "9router";
}

export function managedUpdateDisabled() {
  return isDockerRuntime() || isPrivateBuild();
}

export function parseLooseVersion(raw) {
  const text = String(raw || "").trim();
  const core = text.split("-")[0];
  const parts = core.split(".").map((n) => {
    const v = parseInt(n, 10);
    return Number.isFinite(v) ? v : 0;
  });
  while (parts.length < 3) parts.push(0);
  return parts.slice(0, 3);
}

export function compareLooseVersions(a, b) {
  const pa = parseLooseVersion(a);
  const pb = parseLooseVersion(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i] > pb[i]) return 1;
    if (pa[i] < pb[i]) return -1;
  }
  return 0;
}
