"use client";

import Link from "next/link";
import PropTypes from "prop-types";
import { Badge, Toggle } from "@/shared/components/ui";
import ProviderIcon from "@/shared/components/ProviderIcon";
import { formatAgo } from "@/shared/utils/format";
import { cn } from "@/shared/utils/cn";

function StateBadge({ stats }) {
  if (stats.allDisabled) return <Badge>Off</Badge>;
  if (stats.failing === stats.enabled) return <Badge variant="danger" dot>Failing</Badge>;
  if (stats.failing > 0) return <Badge variant="warning" dot>{stats.failing} failing</Badge>;
  if (stats.offHours === stats.enabled) return <Badge icon="schedule">Off hours</Badge>;
  return <Badge variant="highlight" dot>Ready</Badge>;
}

StateBadge.propTypes = { stats: PropTypes.object.isRequired };

function accountsLabel(stats) {
  const names = stats.names || [];
  if (names.length === 0) return { short: "No accounts", full: "" };
  const extra = names.length > 3 ? ` +${names.length - 3}` : "";
  const off = stats.total - stats.enabled;
  const offText = off > 0 && stats.enabled > 0 ? `, ${off} off` : "";
  return { short: `${names.slice(0, 3).join(", ")}${extra}${offText}`, full: names.join(", ") };
}

function agentsLabel(agents) {
  if (!agents) return "-";
  if (agents.max > 0) return `${agents.running} of ${agents.max}`;
  return agents.running ? `${agents.running}` : "-";
}

export default function ConnectedProviders({ providers, onToggle, agentsByProvider }) {
  return (
    <div className="border border-w-10 bg-background">
      <div aria-hidden="true" className="hidden items-center gap-3 border-b border-w-10 bg-w-5 pr-4 font-mono text-[11px] uppercase tracking-[0.02em] text-label md:flex">
        <div className="grid min-w-0 flex-1 grid-cols-[32px_minmax(0,1.1fr)_minmax(0,1.5fr)_88px_120px] gap-x-3 py-2 pl-4">
          <span className="col-span-2">Provider</span>
          <span>Accounts</span>
          <span>Agents now</span>
          <span>Status</span>
        </div>
        {onToggle ? <span className="w-6 text-right">On</span> : null}
      </div>
    <ul className="flex flex-col divide-y divide-w-5">
      {providers.map((provider) => {
        const { stats } = provider;
        const accounts = accountsLabel(stats);
        const agents = agentsByProvider?.get(provider.id) || null;
        const agentsText = agentsLabel(agents);
        return (
          <li key={provider.id} className={cn("flex items-center gap-3 pr-4 transition-ui hover:bg-w-2", stats.allDisabled && "opacity-60")}>
            <Link
              href={`/dashboard/providers/${encodeURIComponent(provider.id)}`}
              className="grid min-w-0 flex-1 grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-3 pl-4 focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70 md:grid-cols-[32px_minmax(0,1.1fr)_minmax(0,1.5fr)_88px_120px]"
            >
              <span className="flex size-8 items-center justify-center border border-w-10 bg-surface-2">
                <ProviderIcon providerId={provider.id} alt="" size={20} className="max-h-5 max-w-5" fallbackText={provider.name.slice(0, 2).toUpperCase()} />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-[13px] font-medium text-foreground">{provider.name}</span>
                <span className="block truncate text-[12px] text-w-70" title={provider.id}>{provider.detail}</span>
              </span>
              <span className="col-start-2 truncate text-[12px] text-w-70 md:col-start-auto md:text-[13px]" title={accounts.full || accounts.short}>
                {accounts.short}
              </span>
              <span
                className="col-start-2 truncate font-mono text-[12px] text-w-70 md:col-start-auto md:text-[13px]"
                title="Requests running now, and the total limit of the accounts"
                aria-label={`Agents now: ${agentsText}`}
              >
                {agentsText}
              </span>
              <span className="col-start-3 row-start-1 flex min-w-0 flex-col items-end gap-0.5 justify-self-end md:col-start-5 md:items-start md:justify-self-start">
                <StateBadge stats={stats} />
                {stats.errorText ? (
                  <span className="truncate text-[11px] text-muted md:max-w-[120px]" title={`${stats.errorText}${stats.errorAt ? `, ${formatAgo(stats.errorAt)}` : ""}`}>
                    {stats.errorText}{stats.errorAt ? `, ${formatAgo(stats.errorAt)}` : ""}
                  </span>
                ) : null}
              </span>
            </Link>
            {onToggle ? (
              <Toggle size="sm" aria-label={`Use ${provider.name}`} checked={!stats.allDisabled} onChange={(active) => onToggle(provider.id, active)} />
            ) : null}
          </li>
        );
      })}
    </ul>
    </div>
  );
}

ConnectedProviders.propTypes = {
  providers: PropTypes.array.isRequired,
  onToggle: PropTypes.func,
  agentsByProvider: PropTypes.instanceOf(Map),
};
