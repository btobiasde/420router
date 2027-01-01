"use client";

import { useState } from "react";
import { Skeleton } from "@/shared/components/ui";
import { cn } from "@/shared/utils/cn";
import { formatUntil } from "@/shared/utils/comboStatus";
import { formatAgo, formatCompact } from "@/shared/utils/format.js";
import { clientToolLabel } from "open-sse/utils/clientDetector.js";

const AGENTS_SHOWN = 4;
const SLOTS_SHOWN = 16;

const STATES = {
  ready: { dot: "bg-success", label: "Ready" },
  full: { dot: "bg-warning", label: "Full" },
  slow: { dot: "bg-warning", label: "Slow" },
  failing: { dot: "bg-danger", label: "Failing" },
  limited: { dot: "bg-danger", label: "Limited" },
};

const ROLES = {
  pool: "Shares agents",
  next: "Overflow",
  reserve: "Last resort",
};

const clientName = (agent) => (agent.client ? clientToolLabel(agent.client) : "API");

function agentTitle(agent) {
  return [
    clientName(agent),
    agent.model,
    agent.key ? `key ${agent.key}` : "",
    `${formatCompact(agent.contextTokens)} tokens`,
    agent.running > 0 ? "running" : "idle",
    agent.moves > 0 ? `moved ${agent.moves}x` : "",
  ].filter(Boolean).join(", ");
}

function stateText(account) {
  if (account.state === "limited" && account.until) return `Limited until ${formatUntil(account.until)}`;
  return STATES[account.state]?.label || STATES.ready.label;
}

function seatsText(account) {
  if (account.max > 0) return `${account.agents} of ${account.max} agents`;
  return `${account.agents} agent${account.agents === 1 ? "" : "s"}, no limit`;
}

function AccountRow({ account, agents }) {
  const [showAll, setShowAll] = useState(false);
  const state = STATES[account.state] || STATES.ready;
  const shown = showAll ? agents : agents.slice(0, AGENTS_SHOWN);
  const more = agents.length - AGENTS_SHOWN;
  const role = ROLES[account.role] || ROLES.pool;

  return (
    <li className="flex min-w-0 flex-col gap-1.5 px-3 py-2.5">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className={cn("size-1.5 shrink-0", state.dot)} aria-hidden="true" />
          <span className="truncate text-[12px] font-medium text-foreground" title={account.name}>{account.name}</span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] text-w-80">
          {account.max > 0 && account.max <= SLOTS_SHOWN && (
            <span className="flex w-16 gap-0.5" aria-hidden="true">
              {Array.from({ length: account.max }, (_, index) => (
                <span key={index} className={cn("h-1 min-w-0 flex-1", index < account.agents ? "bg-highlight" : "bg-w-10")} />
              ))}
            </span>
          )}
          <span>{seatsText(account)}</span>
        </span>
        <span className="shrink-0 text-[11px] text-muted">{stateText(account)}</span>
        <span className="ml-auto shrink-0 text-[11px] text-muted">{role}</span>
      </div>

      {agents.length > 0 && (
        <ul className="grid min-w-0 gap-x-8 gap-y-0.5 pl-3 lg:grid-cols-2">
          {shown.map((agent) => (
            <li key={agent.id} title={agentTitle(agent)} className="flex min-w-0 items-center gap-x-2 text-[11px] leading-4 text-muted">
              <span className={cn("size-1 shrink-0", agent.running > 0 ? "bg-success" : "bg-w-24")} role="img" aria-label={agent.running > 0 ? "running" : "idle"} />
              <span className="min-w-0 flex-1 truncate">{clientName(agent)}</span>
              <span className="hidden w-28 shrink-0 truncate font-mono text-[10px] text-w-70 sm:inline">{agent.key ? `key ${agent.key}` : ""}</span>
              <span className="w-28 shrink-0 whitespace-nowrap text-right font-mono text-[10px]">{formatCompact(agent.contextTokens)} tokens</span>
              <span className="w-16 shrink-0 text-right font-mono text-[10px]">{agent.lastSeenAt ? formatAgo(agent.lastSeenAt) : "-"}</span>
            </li>
          ))}
          {more > 0 && (
            <li>
              <button
                type="button"
                onClick={() => setShowAll((open) => !open)}
                aria-expanded={showAll}
                className="text-[11px] leading-4 text-w-70 hover:text-foreground focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-w-70"
              >
                {showAll ? "Show fewer" : `+${more} more`}
              </button>
            </li>
          )}
        </ul>
      )}
    </li>
  );
}

export default function SpreadPanel({ comboName, spread, loading }) {
  if (!spread) {
    return loading ? <Skeleton className="h-14 w-full" /> : null;
  }
  return (
    <ul className="flex min-w-0 flex-col divide-y divide-w-5 border border-w-8 bg-w-2" aria-label={`Agents of ${comboName} per account`}>
      {spread.accounts.map((account) => (
        <AccountRow key={account.id} account={account} agents={spread.agents.filter((agent) => agent.account === account.id)} />
      ))}
    </ul>
  );
}
