const SLOTS = [1, 2, 3, 4];

export const OTHER_COLOR = "var(--color-chart-other)";
export const slotColor = (slot) => (slot ? `var(--color-chart-${slot})` : OTHER_COLOR);

export function assignSlots(previous, models) {
  const next = {};
  for (const model of models) if (previous[model]) next[model] = previous[model];
  for (const model of models) {
    if (next[model]) continue;
    const used = new Set(Object.values(next));
    next[model] = SLOTS.find((slot) => !used.has(slot));
  }
  return next;
}
