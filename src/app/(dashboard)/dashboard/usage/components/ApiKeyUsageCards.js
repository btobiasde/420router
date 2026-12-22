"use client";

import PropTypes from "prop-types";
import Card from "@/shared/components/Card";
import EmptyState from "@/shared/components/EmptyState";
import { summarizeByApiKey } from "@/lib/usageByApiKey";

const fmt = (n) => new Intl.NumberFormat().format(n || 0);
const fmtCost = (n) => `$${(n || 0).toFixed(2)}`;

export { summarizeByApiKey };

export default function ApiKeyUsageCards({ byApiKey }) {
  const rows = summarizeByApiKey(byApiKey);
  if (!rows.length) {
    return (
      <EmptyState
        icon="key"
        title="No API-key usage"
        description="No API-key usage recorded yet. Requests authenticated with a 420router key show up here."
      />
    );
  }

  return (
    <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {rows.map((row) => (
        <Card key={row.id} className="flex h-full min-w-0 flex-col gap-3">
          <div className="flex items-start justify-between gap-2">
            <span className="truncate font-mono text-[12px] text-w-70" title={row.keyName}>{row.keyName}</span>
            <span className="shrink-0 font-mono text-[11px] uppercase tracking-[0.02em] text-label">{row.models} model{row.models === 1 ? "" : "s"}</span>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="ui-kicker">Requests</div>
              <div className="font-mono text-[15px] text-w-80">{fmt(row.requests)}</div>
            </div>
            <div>
              <div className="ui-kicker">Est. cost</div>
              <div className="font-mono text-[15px] text-warning">~{fmtCost(row.cost)}</div>
            </div>
            <div>
              <div className="ui-kicker">Input</div>
              <div className="font-mono text-[15px] text-w-80">{fmt(row.promptTokens)}</div>
            </div>
            <div>
              <div className="ui-kicker">Output</div>
              <div className="font-mono text-[15px] text-w-80">{fmt(row.completionTokens)}</div>
            </div>
          </div>
        </Card>
      ))}
    </div>
  );
}

ApiKeyUsageCards.propTypes = {
  byApiKey: PropTypes.object,
};
