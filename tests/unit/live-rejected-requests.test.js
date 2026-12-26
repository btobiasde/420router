import { expect, it } from "vitest";
import { aggregateLiveUsage } from "open-sse/services/liveUsage.js";
import { noteRejectedRequest, resetLiveSessions } from "open-sse/services/liveSessions.js";

const NOW = Date.now();
const MODEL = "gpt-6.3-astra";

it("counts a rejected request in the live errors without inventing an account", () => {
  resetLiveSessions();
  noteRejectedRequest({ model: MODEL, provider: "codex", receivedAt: NOW - 5 });
  const live = aggregateLiveUsage({ minutes: 60, nowMs: NOW + 1 });
  expect(live.summary.errorsWindow).toMatchObject({ count: 1, total: 1 });
  expect(live.errorsByProvider).toEqual([expect.objectContaining({ provider: "codex", count: 1 })]);
  expect(live.byModel).toEqual([expect.objectContaining({ model: MODEL, errors: 1 })]);
  expect(live.byAccount).toEqual([]);
});
