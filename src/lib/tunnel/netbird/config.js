import path from "path";
import { DATA_DIR } from "@/lib/dataDir.js";

export const NETBIRD_DIR = path.join(DATA_DIR, "netbird");
export const NETBIRD_CONFIG = path.join(NETBIRD_DIR, "config.json");
export const NETBIRD_SOCKET = path.join(NETBIRD_DIR, "netbird.sock");
export const NETBIRD_DAEMON_ADDR = `unix://${NETBIRD_SOCKET}`;

export const DEFAULT_MANAGEMENT_URL = "https://api.netbird.io";
export const DEFAULT_HOSTNAME = "420router";

// Peer-to-peer VPN: no DNS propagation or TLS cert issuance like Tailscale Funnel
export const HEALTH_CHECK = {
  intervalMs: 2000,
  timeoutMs: 60000,
  enableTimeoutMs: 20000,
  fetchTimeoutMs: 8000,
  dnsTimeoutMs: 3000,
};

export const SETUP_KEY_MAX_LENGTH = 128;
export const SETUP_KEY_PATTERN = /^[A-Za-z0-9._+=\/-]+$/;
export const HOSTNAME_PATTERN = /^[a-z0-9-]{1,63}$/;
