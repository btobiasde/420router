import { getSettings, updateSettings } from "@/lib/localDb";
import {
  getNetbirdBin,
  getNetbirdStatusStrict,
  isNetbirdConnectedStrict,
  startDaemon,
  connectNetbird,
  disconnectNetbird,
  parseHostname,
  getEndpointUrl,
} from "./netbird.js";
import { DEFAULT_HOSTNAME } from "./config.js";

const svc = {
  cancelToken: { cancelled: false },
  spawnInProgress: false,
  lastRestartAt: 0,
  activeLocalPort: null,
};

export function getNetbirdService() { return svc; }
export function isNetbirdReconnecting() { return svc.spawnInProgress; }

function getRouterPort() {
  return Number(process.env.PORT) || 20128;
}

export async function enableNetbird({ setupKey, hostname, managementUrl = "" } = {}, localPort = getRouterPort()) {
  svc.cancelToken = { cancelled: false };
  svc.activeLocalPort = localPort;
  svc.spawnInProgress = true;

  try {
    if (!getNetbirdBin()) return { success: false, error: "NetBird is not installed" };
    const name = parseHostname(hostname) || DEFAULT_HOSTNAME;

    await startDaemon();
    const alreadyConnected = await isNetbirdConnectedStrict();

    if (!alreadyConnected) {
      if (!setupKey) return { success: false, needsSetupKey: true };
      await connectNetbird({ setupKey, hostname: name, managementUrl });
    }

    const status = await getNetbirdStatusStrict();
    if (!status || (!status.connected && !status.running)) {
      return { success: false, error: "NetBird could not connect. Check the setup key and try again." };
    }

    const endpointUrl = status.ip ? getEndpointUrl(status.ip, localPort) : "";
    await updateSettings({ netbirdEnabled: true, netbirdUrl: endpointUrl, netbirdHostname: name });
    return { success: true, endpointUrl, connected: status.connected };
  } finally {
    svc.spawnInProgress = false;
  }
}

export async function disableNetbird() {
  svc.cancelToken.cancelled = true;
  await disconnectNetbird();
  await updateSettings({ netbirdEnabled: false, netbirdUrl: "" });
  return { success: true };
}

export async function getNetbirdTunnelStatus() {
  const settings = await getSettings();
  const settingsEnabled = settings.netbirdEnabled === true;
  const installed = !!getNetbirdBin();
  const status = settingsEnabled && installed ? await getNetbirdStatusStrict() : null;
  const connected = !!status?.connected;
  const endpointUrl = connected ? getEndpointUrl(status.ip, getRouterPort()) : (settings.netbirdUrl || "");
  return {
    enabled: settingsEnabled && connected,
    settingsEnabled,
    installed,
    running: !!status?.running,
    connected,
    managementConnected: status?.managementConnected ?? false,
    signalConnected: status?.signalConnected ?? false,
    ip: status?.ip || "",
    fqdn: status?.fqdn || "",
    peersConnected: status?.peersConnected ?? 0,
    peersTotal: status?.peersTotal ?? 0,
    endpointUrl,
  };
}
