"use client";

import { useState } from "react";
import PropTypes from "prop-types";
import { Badge, Button, Card, EmptyState } from "@/shared/components/ui";
import { formatCompact, formatDateTime, formatInt, formatMs, formatUsd } from "@/shared/utils/format";

const COLLAPSED_ROWS = 6;
const isOk = (status) => status === "ok" || status === "success";

export default function RecentRequests({ rows }) {
  const [expanded, setExpanded] = useState(false);
  const hasLatency = rows.some((row) => row.latencyMs !== null);
  const shown = expanded ? rows : rows.slice(0, COLLAPSED_ROWS);

  return (
    <Card title="Recent requests" padding="none">
      {rows.length ? (
        <div className="overflow-x-auto">
          <table className="ui-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Model</th>
                <th className="text-right">Input</th>
                <th className="text-right">Output</th>
                <th className="text-right">Cost</th>
                {hasLatency ? <th className="text-right">Duration</th> : null}
                <th className="text-right">Status</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((row, index) => (
                <tr key={`${row.timestamp}|${row.model}|${index}`}>
                  <td className="whitespace-nowrap font-mono text-[12px] text-w-70">{formatDateTime(row.timestamp)}</td>
                  <td className="whitespace-nowrap text-[13px] text-foreground" title={row.provider || undefined}>{row.model}</td>
                  <td className="text-right font-mono text-[12px]" title={formatInt(row.inputTokens)}>{formatCompact(row.inputTokens)}</td>
                  <td className="text-right font-mono text-[12px]" title={formatInt(row.outputTokens)}>{formatCompact(row.outputTokens)}</td>
                  <td className="text-right font-mono text-[12px]">{formatUsd(row.cost)}</td>
                  {hasLatency ? <td className="text-right font-mono text-[12px]">{formatMs(row.latencyMs)}</td> : null}
                  <td className="text-right">
                    {isOk(row.status) ? <span className="text-[12px] text-muted">OK</span> : <Badge variant="warning">{row.status}</Badge>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState icon="monitor_heart" title="No requests yet" description="Requests made with this key show up here within seconds." />
      )}
      {rows.length > COLLAPSED_ROWS ? (
        <div className="border-t border-w-5 px-2 py-1.5">
          <Button size="sm" variant="ghost" onClick={() => setExpanded((value) => !value)}>{expanded ? "Show fewer" : `Show all ${rows.length}`}</Button>
        </div>
      ) : null}
    </Card>
  );
}

RecentRequests.propTypes = { rows: PropTypes.array.isRequired };
