"use client";

import Link from "next/link";
import PropTypes from "prop-types";
import { Badge, Toggle } from "@/shared/components/ui";
import ProviderIcon from "@/shared/components/ProviderIcon";
import { formatAgo } from "@/shared/utils/format";
import { cn } from "@/shared/utils/cn";

function accountsText({ enabled, total, offHours }) {
  const base = enabled === total ? `${total} ${total === 1 ? "account" : "accounts"}` : `${enabled} of ${total} accounts on`;
  return offHours > 0 ? `${base}, ${offHours} off hours` : base;
}

function StateBadge({ stats }) {
  if (stats.allDisabled) return <Badge>Off</Badge>;
  if (stats.failing === stats.enabled) return <Badge variant="danger" dot>Failing</Badge>;
  if (stats.failing > 0) return <Badge variant="warning" dot>{stats.failing} failing</Badge>;
  if (stats.offHours === stats.enabled) return <Badge icon="schedule">Off hours</Badge>;
  return <Badge variant="highlight" dot>Ready</Badge>;
}

StateBadge.propTypes = { stats: PropTypes.object.isRequired };

export default function ConnectedProviders({ providers, onToggle }) {
  return (
    <ul className="flex flex-col divide-y divide-w-5 border border-w-10 bg-background">
      {providers.map((provider) => {
        const { stats } = provider;
        return (
          <li key={provider.id} className={cn("flex items-center gap-3 pr-4 transition-ui hover:bg-w-2", stats.allDisabled && "opacity-60")}>
            <Link
              href={`/dashboard/providers/${encodeURIComponent(provider.id)}`}
              className="grid min-w-0 flex-1 grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-3 pl-4 focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70 md:grid-cols-[32px_minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1.4fr)_120px]"
            >
              <span className="flex size-8 items-center justify-center border border-w-10 bg-surface-2">
                <ProviderIcon providerId={provider.id} alt="" size={20} className="max-h-5 max-w-5" fallbackText={provider.name.slice(0, 2).toUpperCase()} />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-[13px] font-medium text-foreground">{provider.name}</span>
                <span className="block truncate text-[12px] text-w-70" title={provider.id}>{provider.detail}</span>
              </span>
              <span className="col-start-2 truncate text-[12px] text-w-70 md:col-start-auto md:text-[13px]">{accountsText(stats)}</span>
              <span className="col-start-2 truncate text-[12px] text-w-70 empty:hidden md:col-start-auto md:empty:block">
                {stats.errorText ? `${stats.errorText}${stats.errorAt ? `, ${formatAgo(stats.errorAt)}` : ""}` : ""}
              </span>
              <span className="col-start-3 row-start-1 justify-self-end md:col-start-5 md:justify-self-start"><StateBadge stats={stats} /></span>
            </Link>
            {onToggle ? (
              <Toggle size="sm" aria-label={`Use ${provider.name}`} checked={!stats.allDisabled} onChange={(active) => onToggle(provider.id, active)} />
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

ConnectedProviders.propTypes = {
  providers: PropTypes.array.isRequired,
  onToggle: PropTypes.func,
};
