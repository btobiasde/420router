"use client";

import { useState } from "react";
import PropTypes from "prop-types";
import { Button, Card } from "@/shared/components/ui";
import { formatCompact, formatInt, formatPercent, formatUsd } from "@/shared/utils/format";
import { slotColor } from "./colors";

const COLLAPSED_ROWS = 5;

export default function ModelsCard({ usage, slots }) {
  const [expanded, setExpanded] = useState(false);
  const { models, totals } = usage;
  const rows = expanded ? models : models.slice(0, COLLAPSED_ROWS);
  const share = (row) => (totals.cost > 0 ? row.cost / totals.cost : row.requests / Math.max(1, totals.requests));

  return (
    <Card title="Models" padding="none">
      <div className="overflow-x-auto">
        <table className="ui-table">
          <thead>
            <tr>
              <th>Model</th>
              <th className="text-right">Requests</th>
              <th className="text-right">Tokens</th>
              <th className="text-right">Cost</th>
              <th className="w-[26%] min-w-[110px]">{totals.cost > 0 ? "Share of cost" : "Share"}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const tokens = row.inputTokens + row.outputTokens;
              return (
                <tr key={`${row.model}|${row.provider || ""}`}>
                  <td>
                    <span className="block text-[13px] text-foreground">{row.model}</span>
                    {row.provider ? <span className="block text-[12px] text-muted">{row.provider}</span> : null}
                  </td>
                  <td className="text-right font-mono text-[12px]">{formatInt(row.requests)}</td>
                  <td className="text-right font-mono text-[12px]" title={formatInt(tokens)}>{formatCompact(tokens)}</td>
                  <td className="text-right font-mono text-[12px]">{formatUsd(row.cost)}</td>
                  <td>
                    <span className="flex items-center gap-2">
                      <span className="h-1.5 flex-1 bg-w-5">
                        <span className="block h-full" style={{ width: `${share(row) * 100}%`, backgroundColor: slotColor(slots[row.model]) }} />
                      </span>
                      <span className="w-11 text-right font-mono text-[11px] text-w-70">{formatPercent(share(row), 0)}</span>
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {models.length > COLLAPSED_ROWS ? (
        <div className="border-t border-w-5 px-2 py-1.5">
          <Button size="sm" variant="ghost" onClick={() => setExpanded((value) => !value)}>{expanded ? "Show fewer" : `Show all ${models.length}`}</Button>
        </div>
      ) : null}
    </Card>
  );
}

ModelsCard.propTypes = { usage: PropTypes.object.isRequired, slots: PropTypes.object.isRequired };
