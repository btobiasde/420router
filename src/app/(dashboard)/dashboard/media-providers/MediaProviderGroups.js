"use client";

import Link from "next/link";
import PropTypes from "prop-types";
import { Badge, Toggle } from "@/shared/components/ui";
import ProviderIcon from "@/shared/components/ProviderIcon";
import { AI_PROVIDERS } from "@/shared/constants/providers";
import { cn } from "@/shared/utils/cn";

function effectiveStatus(connection) {
  const locked = Object.entries(connection).some(
    ([key, value]) => key.startsWith("modelLock_") && value && new Date(value).getTime() > Date.now()
  );
  return connection.testStatus === "unavailable" && !locked ? "active" : connection.testStatus;
}

function summarize(provider, connections) {
  const own = connections.filter((c) => c.provider === provider.id);
  const enabled = own.filter((c) => c.isActive !== false);
  return {
    total: own.length,
    enabled: enabled.length,
    failing: enabled.filter((c) => ["error", "expired", "unavailable"].includes(effectiveStatus(c))).length,
    noAuth: Boolean(AI_PROVIDERS[provider.id]?.noAuth),
  };
}

function StateBadge({ stats }) {
  if (stats.total > 0 && stats.enabled === 0) return <Badge>Off</Badge>;
  if (stats.failing > 0) return <Badge variant={stats.failing === stats.enabled ? "danger" : "warning"} dot>{stats.failing} failing</Badge>;
  return <Badge variant="highlight" dot>Ready</Badge>;
}

StateBadge.propTypes = { stats: PropTypes.object.isRequired };

function GroupTitle({ children, count }) {
  return (
    <h3 className="flex items-center gap-2 text-[13px] font-medium text-foreground">
      {children}
      <span className="font-mono text-[11px] text-w-70">{count}</span>
    </h3>
  );
}

GroupTitle.propTypes = { children: PropTypes.node, count: PropTypes.number };

export default function MediaProviderGroups({ providers, kind, connections, onToggle }) {
  const entries = providers.map((provider) => ({ provider, stats: summarize(provider, connections) }));
  const ready = entries.filter(({ stats }) => stats.total > 0 || stats.noAuth);
  const available = entries.filter(({ stats }) => stats.total === 0 && !stats.noAuth);
  const hrefOf = (provider) => `/dashboard/media-providers/${kind}/${encodeURIComponent(provider.id)}`;
  const icon = (provider) => (
    <ProviderIcon providerId={provider.id} alt="" size={20} className="max-h-5 max-w-5 shrink-0" fallbackText={provider.textIcon || provider.name.slice(0, 2).toUpperCase()} />
  );

  return (
    <div className="flex flex-col gap-8">
      {ready.length > 0 && (
        <section className="flex flex-col gap-3">
          <GroupTitle count={ready.length}>Connected</GroupTitle>
          <ul className="flex flex-col divide-y divide-w-5 border border-w-10 bg-background">
            {ready.map(({ provider, stats }) => (
              <li key={provider.id} className={cn("flex items-center gap-3 pr-4 transition-ui hover:bg-w-2", stats.total > 0 && stats.enabled === 0 && "opacity-60")}>
                <Link href={hrefOf(provider)} className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-4 focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70">
                  {icon(provider)}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium text-foreground">{provider.name}</span>
                    <span className="block truncate text-[12px] text-w-70">
                      {stats.total === 0 ? "No key needed" : `${stats.total} ${stats.total === 1 ? "account" : "accounts"}`}
                    </span>
                  </span>
                  <StateBadge stats={stats} />
                </Link>
                {onToggle && stats.total > 0 && (
                  <Toggle size="sm" aria-label={`Use ${provider.name}`} checked={stats.enabled > 0} onChange={(active) => onToggle(provider.id, active)} />
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {available.length > 0 && (
        <section className="flex flex-col gap-3">
          <GroupTitle count={available.length}>Add a provider</GroupTitle>
          <div className="grid grid-cols-1 gap-px border border-w-10 bg-w-10 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {available.map(({ provider }) => (
              <Link key={provider.id} href={hrefOf(provider)} className="flex min-w-0 items-center gap-2.5 bg-background px-3 py-2.5 transition-ui hover:bg-surface-2 focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70">
                {icon(provider)}
                <span className="truncate text-[13px] text-foreground">{provider.name}</span>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

MediaProviderGroups.propTypes = {
  providers: PropTypes.array.isRequired,
  kind: PropTypes.string.isRequired,
  connections: PropTypes.array.isRequired,
  onToggle: PropTypes.func,
};
