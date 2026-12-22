"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, EmptyState, PageHeader, Skeleton } from "@/shared/components/ui";
import ProviderIcon from "@/shared/components/ProviderIcon";
import MediaProviderGroups from "../MediaProviderGroups";
import { AI_PROVIDERS, getProvidersByKind } from "@/shared/constants/providers";
import { useNotificationStore } from "@/store/notificationStore";

function getEffectiveStatus(conn) {
  const isCooldown = Object.entries(conn).some(
    ([k, v]) => k.startsWith("modelLock_") && v && new Date(v).getTime() > Date.now()
  );
  return conn.testStatus === "unavailable" && !isCooldown ? "active" : conn.testStatus;
}

function ComboList({ combos }) {
  if (combos.length === 0) {
    return <p className="text-[12px] text-muted">No combos yet.</p>;
  }
  return (
    <div className="flex flex-col border border-w-10 bg-surface">
      {combos.map((combo) => (
        <Link
          key={combo.id}
          href={`/dashboard/media-providers/combo/${combo.id}`}
          className="flex min-w-0 items-center gap-3 border-b border-w-5 px-4 py-2.5 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal last:border-b-0 hover:bg-w-2"
        >
          <span className="material-symbols-outlined text-[16px] text-icon">layers</span>
          <code className="min-w-0 flex-1 truncate font-mono text-[13px] font-medium text-foreground">{combo.name}</code>
          <div className="hidden flex-wrap items-center gap-1 sm:flex sm:shrink-0">
            {combo.models.slice(0, 6).map((entry, i) => {
              const pid = typeof entry === "string" ? entry.split("/")[0] : "";
              const p = AI_PROVIDERS[pid];
              return (
                <div key={`${entry}-${i}`} title={p?.name || entry} className="flex size-5 items-center justify-center border border-w-10 bg-surface-2">
                  <ProviderIcon
                    src={`/providers/${pid}.png`}
                    alt={p?.name || pid}
                    size={16}
                    className="max-h-[16px] max-w-[16px] object-contain"
                    fallbackText={p?.textIcon || pid.slice(0, 2).toUpperCase()}
                    fallbackColor={p?.color}
                  />
                </div>
              );
            })}
            {combo.models.length > 6 && (
              <span className="ml-1 font-mono text-[11px] text-muted">+{combo.models.length - 6}</span>
            )}
          </div>
          <span className="shrink-0 font-mono text-[11px] text-muted">{combo.models.length}</span>
          <span className="material-symbols-outlined text-[16px] text-muted">chevron_right</span>
        </Link>
      ))}
    </div>
  );
}

function Section({ title, icon, kind, providers, connections, combos, onCreateCombo }) {
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <span className="material-symbols-outlined text-[16px] text-icon">{icon}</span>
          <h2 className="text-[14px] font-medium text-foreground">{title}</h2>
          <span className="inline-flex h-5 items-center border border-w-10 bg-surface-2 px-1.5 font-mono text-[11px] text-w-70">
            {providers.length}
          </span>
          <span className="font-mono text-[11px] text-muted">{combos.length} {combos.length === 1 ? "combo" : "combos"}</span>
        </div>
        <Button size="sm" variant="secondary" icon="add" onClick={onCreateCombo}>Create combo</Button>
      </div>

      {combos.length > 0 && <ComboList combos={combos} />}

      {providers.length === 0 ? (
        <EmptyState icon={icon} title="No providers" description={`No ${title.toLowerCase()} providers configured.`} />
      ) : (
        <MediaProviderGroups providers={providers} kind={kind} connections={connections} />
      )}
    </section>
  );
}

export default function WebProvidersPage() {
  const router = useRouter();
  const notify = useNotificationStore();
  const [connections, setConnections] = useState([]);
  const [combos, setCombos] = useState([]);
  const [loading, setLoading] = useState(true);

  const fetchAll = async () => {
    try {
      const [connsRes, combosRes] = await Promise.all([
        fetch("/api/providers", { cache: "no-store" }),
        fetch("/api/combos", { cache: "no-store" }),
      ]);
      if (connsRes.ok) setConnections((await connsRes.json()).connections || []);
      if (combosRes.ok) setCombos((await combosRes.json()).combos || []);
    } catch (error) {
      console.error("Error loading web providers:", error);
    }
    setLoading(false);
  };

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { fetchAll(); }, []);

  const searchProviders = getProvidersByKind("webSearch");
  const fetchProviders = getProvidersByKind("webFetch");
  const searchCombos = combos.filter((c) => c.kind === "webSearch");
  const fetchCombos = combos.filter((c) => c.kind === "webFetch");

  const handleCreateCombo = async (kind) => {
    const base = kind === "webSearch" ? "search-combo" : "fetch-combo";
    let name = base;
    let i = 1;
    const existing = new Set(combos.map((c) => c.name));
    while (existing.has(name)) { name = `${base}-${i++}`; }
    try {
      const res = await fetch("/api/combos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, models: [], kind }),
      });
      if (res.ok) {
        const created = await res.json();
        router.push(`/dashboard/media-providers/combo/${created.id}`);
      } else {
        const err = await res.json().catch(() => ({}));
        notify.error(err.error || "Failed to create combo");
      }
    } catch {
      notify.error("Failed to create combo");
    }
  };

  const connectedIds = new Set(
    connections
      .filter((c) => {
        const status = getEffectiveStatus(c);
        return c.isActive !== false && (status === "active" || status === "success");
      })
      .map((c) => c.provider),
  );
  const connectedCount = [...searchProviders, ...fetchProviders].filter((p) => connectedIds.has(p.id)).length;

  if (loading) {
    return (
      <div className="flex min-w-0 flex-col gap-10">
        <PageHeader title="Web" description="Web search and web fetch providers the router can route to." />
        <div className="grid grid-cols-1 items-stretch gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-[92px] w-full" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-10">
      <PageHeader
        title="Web"
        description="Web search and web fetch providers the router can route to."
        count={connectedCount}
      />
      <div className="flex flex-col gap-10">
        <Section
          title="Web search" icon="search" kind="webSearch"
          providers={searchProviders} connections={connections} combos={searchCombos}
          onCreateCombo={() => handleCreateCombo("webSearch")}
        />

        <Section
          title="Web fetch" icon="travel_explore" kind="webFetch"
          providers={fetchProviders} connections={connections} combos={fetchCombos}
          onCreateCombo={() => handleCreateCombo("webFetch")}
        />
      </div>
    </div>
  );
}
