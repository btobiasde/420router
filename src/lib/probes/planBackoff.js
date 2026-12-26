// A key whose plan has ended stays rejected until the plan or the key changes,
// so the timer leaves that account alone for a while. Manual runs ignore this.
// Memory only: a restart probes every account again.

import { createHmac, randomBytes } from "node:crypto";
import { baseUrlOf } from "./targets.js";

export const PLAN_ENDED_BACKOFF_MS = 15 * 60 * 1000;
const PLAN_ENDED_STATUS = 403;
const PLAN_ENDED_MESSAGE = "Your plan has ended, so this plan key no longer works";

const g = (globalThis.__probePlanBackoff ??= { salt: randomBytes(32), accounts: new Map() });

// Tells changed credentials apart without keeping the key itself.
function credentialMark(connection) {
  return createHmac("sha256", g.salt)
    .update(JSON.stringify([connection.apiKey, baseUrlOf(connection)]))
    .digest("hex");
}

export function notePlanEnded(connection, status, body) {
  if (status !== PLAN_ENDED_STATUS || !String(body || "").includes(PLAN_ENDED_MESSAGE)) return;
  g.accounts.set(connection.id, { mark: credentialMark(connection), until: Date.now() + PLAN_ENDED_BACKOFF_MS });
}

export function clearPlanBackoff(connectionId) {
  g.accounts.delete(connectionId);
}

export function isPlanBackedOff(connection) {
  const entry = g.accounts.get(connection.id);
  if (!entry) return false;
  if (Date.now() < entry.until && entry.mark === credentialMark(connection)) return true;
  g.accounts.delete(connection.id);
  return false;
}
