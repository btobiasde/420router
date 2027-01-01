const EMPTY = { running: 0, max: null };

export function agentsByAccount(status) {
  const map = new Map((status?.accounts || []).map((a) => [a.id, { running: a.running || 0, max: a.max || null }]));
  for (const combo of Object.values(status?.spread || {})) {
    for (const account of combo.accounts) {
      const hit = map.get(account.id) || EMPTY;
      map.set(account.id, { running: Math.max(hit.running, account.agents), max: hit.max || account.max });
    }
  }
  return map;
}

export function agentsByProvider(status) {
  const counts = agentsByAccount(status);
  const totals = new Map();
  for (const account of status?.accounts || []) {
    if (account.active === false) continue;
    const own = counts.get(account.id) || EMPTY;
    const entry = totals.get(account.provider) || { running: 0, max: 0, open: false };
    entry.running += own.running;
    entry.max += own.max || 0;
    entry.open ||= !own.max;
    totals.set(account.provider, entry);
  }
  return new Map([...totals].map(([id, { running, max, open }]) => [id, { running, max: open ? null : max }]));
}
