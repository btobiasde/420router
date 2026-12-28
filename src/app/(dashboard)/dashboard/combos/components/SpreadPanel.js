"use client";

import { Skeleton } from "@/shared/components/ui";
import { cn } from "@/shared/utils/cn";
import { formatUntil } from "@/shared/utils/comboStatus";
import { formatCompact, formatInt } from "@/shared/utils/format.js";
import { clientToolLabel } from "open-sse/utils/clientDetector.js";

const AGENTS_SHOWN = 4;
const SLOTS_SHOWN = 16;
const STATES = {
  ready: { dot: "bg-success", label: "" },
  full: { dot: "bg-warning", label: "full" },
  slow: { dot: "bg-warning", label: "slow" },
  failing: { dot: "bg-danger", label: "errors" },
  limited: { dot: "bg-danger", label: "limited" },
};

const ROLES = { next: "overflow", reserve: "reserve" };

const clientName = (agent) => (agent.client ? clientToolLabel(agent.client) : "API");

function agentTitle(agent) {
  return [
    clientName(agent),
    agent.model,
    agent.key ? `key ${agent.key}` : "",
    `${formatInt(agent.contextTokens)} tokens`,
    agent.running > 0 ? "running" : "idle",
    agent.moves > 0 ? `moved ${agent.moves}x` : "",
  ].filter(Boolean).join(", ");
}

function stateLabel(account) {
  if (account.state === "limited" && account.until) return `limit until ${formatUntil(account.until)}`;
  if (account.state !== "ready") return STATES[account.state]?.label || "";
  return ROLES[account.role] || "";
}

function AccountSeats({ account, agents }) {
  const label = stateLabel(account);
  const shown = agents.slice(0, AGENTS_SHOWN);
  const more = agents.length - shown.length;
  return (
    <li className="flex min-w-0 flex-col gap-1.5 border border-w-8 bg-w-2 px-2.5 py-2">
      <div className="flex min-w-0 items-center gap-1.5">
        <span className={cn("size-1.5 shrink-0", STATES[account.state]?.dot || "bg-w-24")} aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-foreground" title={account.name}>{account.name}</span>
        {label && <span className="shrink-0 text-[11px] text-muted">{label}</span>}
        <span className="shrink-0 font-mono text-[11px] text-w-80" aria-label={account.max ? `${account.agents} of ${account.max} places used` : `${account.agents} agents`}>
          {account.max ? `${account.agents}/${account.max}` : account.agents}
        </span>
      </div>
      {account.max > 0 && account.max <= SLOTS_SHOWN && (
        <div className="flex gap-0.5" aria-hidden="true">
          {Array.from({ length: account.max }, (_, index) => (
            <span key={index} className={cn("h-1 min-w-0 flex-1 transition-colors duration-150 ease-terminal", index < account.agents ? "bg-highlight" : "bg-w-10")} />
          ))}
        </div>
      )}
      {shown.length > 0 && (
        <ul className="flex min-w-0 flex-col gap-0.5">
          {shown.map((agent) => (
            <li key={agent.id} title={agentTitle(agent)} className="flex min-w-0 items-center gap-1.5 text-[11px] leading-4 text-muted">
              <span className={cn("size-1 shrink-0", agent.running > 0 ? "bg-success" : "bg-w-24")} role="img" aria-label={agent.running > 0 ? "running" : "idle"} />
              <span className="min-w-0 flex-1 truncate">{clientName(agent)}</span>
              <span className="shrink-0 font-mono text-[10px]">{formatCompact(agent.contextTokens)}</span>
            </li>
          ))}
          {more > 0 && <li className="pl-2.5 text-[11px] leading-4 text-faint">+{more} more</li>}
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
    <ul className="grid min-w-0 grid-cols-[repeat(auto-fill,minmax(168px,1fr))] items-start gap-1.5" aria-label={`Agents of ${comboName} per account`}>
      {spread.accounts.map((account) => (
        <AccountSeats key={account.id} account={account} agents={spread.agents.filter((agent) => agent.account === account.id)} />
      ))}
    </ul>
  );
}
