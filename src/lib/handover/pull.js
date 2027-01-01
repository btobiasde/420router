// Reads the conversation memory of the container this one replaces, see
// open-sse/services/handover.js. Never blocks a start: any problem means starting empty.

import { lookup } from "node:dns/promises";
import { networkInterfaces } from "node:os";
import { importMemoryLine } from "open-sse/services/handover.js";
import { DRAIN_TOKEN_HEADER } from "@/lib/auth/drainToken.js";

const DEFAULT_URL = "http://9router:20128";
const TIMEOUT_MS = 25 * 1000;

const ownAddresses = () => Object.values(networkInterfaces()).flat().map((entry) => entry.address);

export async function pullMemory({ url = process.env.HANDOVER_URL || DEFAULT_URL, token = process.env.DRAIN_TOKEN, resolve = lookup } = {}) {
  if (!token || process.env.NINEROUTER_DOCKER !== "1") return null;
  const startedAt = Date.now();
  let taken = 0;
  let bytes = 0;
  try {
    // After a plain restart the name points at this container: nobody to ask.
    const { address } = await resolve(new URL(url).hostname);
    if (ownAddresses().includes(address)) return null;
    const response = await fetch(`${url}/api/drain/state`, { headers: { [DRAIN_TOKEN_HEADER]: token }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok || !response.headers.get("content-type")?.includes("ndjson")) {
      console.log(`[HANDOVER] nothing taken over (HTTP ${response.status})`);
      return null;
    }
    let pending = [];
    const decoder = new TextDecoder();
    for await (const chunk of response.body) {
      const text = decoder.decode(chunk, { stream: true });
      bytes += text.length;
      const lines = text.split("\n");
      // Only the parts of one line are joined, so a long line is not copied per chunk.
      pending.push(lines.shift());
      for (const next of lines) {
        const line = pending.join("");
        if (line && importMemoryLine(line)) taken += 1;
        pending = [next];
      }
    }
  } catch (error) {
    if (taken === 0) {
      console.log(`[HANDOVER] nothing taken over (${error?.cause?.code || error?.code || error?.name || "error"})`);
      return null;
    }
  }
  console.log(`[HANDOVER] took over ${taken} entries, ${(bytes / 1e6).toFixed(1)} MB in ${Date.now() - startedAt} ms`);
  return { taken, bytes };
}
