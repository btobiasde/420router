import https from "https";
import pkg from "../../../../package.json" with { type: "json" };
import { compareLooseVersions, isDockerRuntime, managedUpdateDisabled } from "@/lib/runtimeEnv";

const NPM_PACKAGE_NAME = "9router";
const VERSION_CACHE_TTL_MS = 3600000; // cache npm latest lookup for 1h

// Survive hot reload; one cache per process
const versionCache = (global.__npmVersionCache ??= { value: null, fetchedAt: 0 });

function fetchLatestVersion() {
  return new Promise((resolve) => {
    const req = https.get(
      `https://registry.npmjs.org/${NPM_PACKAGE_NAME}/latest`,
      { timeout: 4000 },
      (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          try {
            resolve(JSON.parse(data).version || null);
          } catch {
            resolve(null);
          }
        });
      }
    );
    req.on("error", () => resolve(null));
    req.on("timeout", () => { req.destroy(); resolve(null); });
  });
}

async function getLatestVersionCached() {
  if (versionCache.value && Date.now() - versionCache.fetchedAt < VERSION_CACHE_TTL_MS) {
    return versionCache.value;
  }
  const latest = await fetchLatestVersion();
  if (latest) {
    versionCache.value = latest;
    versionCache.fetchedAt = Date.now();
  }
  return latest;
}

export async function GET() {
  const currentVersion = pkg.version;
  const docker = isDockerRuntime();
  const updateDisabled = managedUpdateDisabled();

  if (updateDisabled) {
    return Response.json({
      currentVersion,
      latestVersion: currentVersion,
      hasUpdate: false,
      updateDisabled: true,
      docker,
      reason: docker
        ? "Docker deployments are updated by rebuilding the image, not npm."
        : "This build is not updated from the public npm package.",
    });
  }

  const latestVersion = await getLatestVersionCached();
  const hasUpdate = latestVersion ? compareLooseVersions(latestVersion, currentVersion) > 0 : false;

  return Response.json({ currentVersion, latestVersion, hasUpdate, updateDisabled: false, docker });
}
