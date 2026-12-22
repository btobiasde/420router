// Per-request token-saver context, persisted into usageHistory.meta so the
// Insights page can attribute savings without re-parsing logs.
//
// Only facts are recorded here. Savers without a measurable delta (caveman,
// ponytail, custom prompt) are recorded as "active", never with an invented
// number. Every field is optional; a missing value means "not measured".

// RTK measures bytes, not tokens. The Insights page converts with this ratio
// and labels the result as an estimate.
export const RTK_BYTES_PER_TOKEN = 4;

function positiveInt(n) {
  const v = Math.round(Number(n) || 0);
  return v > 0 ? v : 0;
}

/**
 * @param {object} input
 * @param {object|null} input.rtkStats       compressMessages() result
 * @param {object|null} input.headroomStats  compressWithHeadroom() result
 * @param {boolean}     input.headroomPhantom isHeadroomPhantomSavings() verdict
 * @param {string[]}    input.savers          names of savers applied to this request
 * @param {string|null} input.effort          effective thinking level, if any
 * @param {string|null} input.rule            user rewrite rule that routed this request
 */
export function buildSavingsContext({ rtkStats, headroomStats, headroomPhantom, savers, effort, rule } = {}) {
  const ctx = {};

  const rtkBefore = positiveInt(rtkStats?.bytesBefore);
  const rtkAfter = positiveInt(rtkStats?.bytesAfter);
  if (rtkStats?.hits?.length && rtkBefore > rtkAfter) {
    ctx.rtkBytesSaved = rtkBefore - rtkAfter;
    ctx.rtkHits = rtkStats.hits.length;
  }

  // Headroom reports a token delta; drop it when the body did not actually
  // shrink (phantom savings), so the panel never shows money that was not saved.
  const hrSaved = positiveInt(headroomStats?.tokens_saved);
  if (hrSaved && !headroomPhantom) ctx.headroomTokensSaved = hrSaved;

  const list = Array.isArray(savers) ? [...new Set(savers.filter(Boolean))] : [];
  if (list.length) ctx.savers = list;

  if (typeof effort === "string" && effort) ctx.effort = effort;
  if (typeof rule === "string" && rule) ctx.rule = rule;

  return Object.keys(ctx).length ? ctx : null;
}

/** Normalize an effort value from extractThinking() into a short label. */
export function effortLabel(thinking) {
  if (!thinking || typeof thinking !== "object") return null;
  if (thinking.mode === "level" && thinking.level) return String(thinking.level);
  if (thinking.mode === "budget" && thinking.budget) return `budget:${thinking.budget}`;
  if (thinking.mode === "none") return "none";
  if (thinking.mode === "auto") return "auto";
  return null;
}
