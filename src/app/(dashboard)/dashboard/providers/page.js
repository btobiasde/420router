"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import PropTypes from "prop-types";
import { Button, EmptyState, Modal, PageHeader, SegmentedControl, Skeleton } from "@/shared/components/ui";
import RowMenu from "@/shared/components/RowMenu";
import { OAUTH_PROVIDERS, APIKEY_PROVIDERS } from "@/shared/constants/config";
import { AI_PROVIDERS, FREE_PROVIDERS, FREE_TIER_PROVIDERS, WEB_COOKIE_PROVIDERS } from "@/shared/constants/providers";
import { useNotificationStore } from "@/store/notificationStore";
import { primeJson } from "@/shared/services/clientFetchCache";
import usePeekJson from "@/shared/hooks/usePeekJson";
import useDashboardRole from "@/shared/hooks/useDashboardRole";
import AddCompatibleModal from "./components/AddCompatibleModal";
import ConnectedProviders from "./components/list/ConnectedProviders";
import ProviderCatalog from "./components/list/ProviderCatalog";
import TestResults from "./components/list/TestResults";
import { summarizeConnections } from "./components/list/stats";
import { agentsByProvider } from "@/shared/utils/agentCounts";
import useComboStatus from "@/shared/hooks/useComboStatus";

const FETCH_TIMEOUT_MS = 8000;
const STATUS_OPTIONS = [
  { value: "all", label: "All" },
  { value: "on", label: "On" },
  { value: "failing", label: "Failing" },
  { value: "off", label: "Off" },
];
const SKELETON_ROWS = Array.from({ length: 12 }, (_, i) => i);
const SOURCES = [
  ["oauth", OAUTH_PROVIDERS],
  ["free", FREE_PROVIDERS],
  ["free", FREE_TIER_PROVIDERS],
  ["apikey", APIKEY_PROVIDERS],
  ["cookie", WEB_COOKIE_PROVIDERS],
];

function buildCatalog() {
  const entries = new Map();
  for (const [category, source] of SOURCES) {
    for (const [id, info] of Object.entries(source)) {
      const llm = category === "oauth" || (info.serviceKinds ?? ["llm"]).includes("llm");
      if (info.hidden || !llm || entries.has(id)) continue;
      entries.set(id, { id, name: info.name || id, category, noAuth: Boolean(info.noAuth), priority: info.priority ?? 999 });
    }
  }
  return [...entries.values()].sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));
}

const CATALOG = buildCatalog();

function nodeDetail(node) {
  let host = "";
  try { host = new URL(node.baseUrl).host; } catch { host = node.baseUrl || ""; }
  return [node.prefix && `${node.prefix}/`, host].filter(Boolean).join(" - ");
}

async function fetchList(url) {
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  primeJson(url, data);
  return data;
}

function Section({ title, count, children, action }) {
  return (
    <section className="flex min-w-0 flex-col gap-3">
      <div className="flex min-h-7 flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-[14px] font-medium text-foreground">
          {title}
          {count !== undefined && <span className="font-mono text-[11px] text-w-70">{count}</span>}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

Section.propTypes = { title: PropTypes.string.isRequired, count: PropTypes.number, children: PropTypes.node, action: PropTypes.node };

export default function ProvidersPage() {
  const peek = usePeekJson();
  const [connections, setConnections] = useState(() => peek("/api/providers")?.connections || null);
  const [nodes, setNodes] = useState(() => peek("/api/provider-nodes")?.nodes || []);
  const [loadFailed, setLoadFailed] = useState(false);
  const [statusFilter, setStatusFilter] = useState("all");
  const [showOff, setShowOff] = useState(false);
  const [addVariant, setAddVariant] = useState(null);
  const [testing, setTesting] = useState(false);
  const [testResults, setTestResults] = useState(null);
  const notify = useNotificationStore();
  const role = useDashboardRole();
  const isAdmin = role === "admin";

  const load = useCallback(async () => {
    const [providers, providerNodes] = await Promise.allSettled([fetchList("/api/providers"), fetchList("/api/provider-nodes")]);
    if (providers.status === "fulfilled") setConnections(providers.value.connections || []);
    if (providerNodes.status === "fulfilled") setNodes(providerNodes.value.nodes || []);
    setLoadFailed(providers.status === "rejected" || providerNodes.status === "rejected");
  }, []);

  useEffect(() => {
    const timer = setTimeout(load, 0);
    return () => clearTimeout(timer);
  }, [load]);

  const connected = useMemo(() => {
    const nodeById = new Map(nodes.map((node) => [node.id, node]));
    const byProvider = Map.groupBy(connections || [], (c) => c.provider);
    for (const node of nodes) {
      if (!byProvider.has(node.id) && node.type !== "custom-embedding") byProvider.set(node.id, []);
    }
    return [...byProvider].map(([id, list]) => {
      const node = nodeById.get(id);
      return {
        id,
        name: node?.name || AI_PROVIDERS[id]?.name || id,
        detail: node ? nodeDetail(node) : id,
        stats: summarizeConnections(list),
      };
    }).sort((a, b) => Number(a.stats.allDisabled) - Number(b.stats.allDisabled) || a.name.localeCompare(b.name));
  }, [connections, nodes]);

  const available = useMemo(() => {
    const used = new Set(connected.map((p) => p.id));
    return CATALOG.filter((p) => !used.has(p.id));
  }, [connected]);

  const comboStatus = useComboStatus();
  const agentTotals = useMemo(() => agentsByProvider(comboStatus), [comboStatus]);

  const activeConnected = connected.filter(({ stats }) => !stats.allDisabled);
  const offConnected = connected.filter(({ stats }) => stats.allDisabled);
  const activeShown = activeConnected.filter(({ stats }) => {
    if (statusFilter === "failing") return stats.failing > 0;
    if (statusFilter === "off") return false;
    return true;
  });
  const offShown = statusFilter === "all" || statusFilter === "off" ? offConnected : [];
  const offExpanded = showOff || statusFilter === "off";

  const handleToggle = async (providerId, isActive) => {
    const targets = connections.filter((c) => c.provider === providerId);
    const results = await Promise.allSettled(targets.map(async (c) => {
      const res = await fetch(`/api/providers/${c.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return c.id;
    }));
    const done = new Set(results.filter((r) => r.status === "fulfilled").map((r) => r.value));
    setConnections((prev) => prev.map((c) => (done.has(c.id) ? { ...c, isActive } : c)));
    if (done.size < targets.length) notify.error("Not every account could be switched");
  };

  const handleTestAll = async () => {
    setTesting(true);
    try {
      const res = await fetch("/api/providers/test-batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "all", providerId: null }),
      });
      const data = await res.json();
      setTestResults(data);
      if (data.summary?.failed === 0) notify.success(`All ${data.summary.total} tests passed`);
      else if (data.summary) notify.warning(`${data.summary.failed} of ${data.summary.total} tests failed`);
      load();
    } catch {
      notify.error("Provider test failed");
    } finally {
      setTesting(false);
    }
  };

  const loading = connections === null && !loadFailed;

  return (
    <PageHeader
      title="Providers"
      description="Your accounts at the AI providers. Open one to add keys, set agent limits or choose models."
      actions={(
        <>
          {isAdmin ? (
            <Button size="sm" variant="secondary" icon="play_arrow" loading={testing} disabled={testing || !connections?.length} onClick={handleTestAll}>
              {testing ? "Testing" : "Test all"}
            </Button>
          ) : null}
          <Button size="sm" icon="add" onClick={() => setAddVariant("openai")}>Add custom</Button>
          <RowMenu
            label="More ways to add a provider"
            items={[
              { label: "OpenAI compatible", icon: "add", onClick: () => setAddVariant("openai") },
              { label: "Anthropic compatible", icon: "add", onClick: () => setAddVariant("anthropic") },
            ]}
          />
        </>
      )}
    >
      <div className="flex min-w-0 flex-col gap-10">
        {loadFailed && (
          <div role="alert" className="flex items-center justify-between gap-3 border border-warning/30 bg-warning-soft px-4 py-2.5 text-[13px] text-warning">
            Your accounts could not be loaded completely.
            <Button size="xs" variant="secondary" onClick={load}>Retry</Button>
          </div>
        )}
        <Section
          title="Connected"
          count={loading ? undefined : activeConnected.length}
          action={<SegmentedControl size="sm" options={STATUS_OPTIONS} value={statusFilter} onChange={setStatusFilter} />}
        >
          {loading ? (
            <div className="flex flex-col gap-px border border-w-10 bg-w-10" role="status" aria-busy="true" aria-label="Loading providers">
              <div className="hidden h-8 bg-background md:block" />
              {SKELETON_ROWS.map((i) => (
                <div key={i} className="flex h-[62px] items-center gap-3 bg-background px-4"><Skeleton className="size-8" /><Skeleton className="h-3.5 w-40" /><Skeleton className="ml-auto h-5 w-16" /></div>
              ))}
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {activeShown.length > 0 ? (
                <ConnectedProviders providers={activeShown} onToggle={isAdmin ? handleToggle : undefined} agentsByProvider={agentTotals} />
              ) : statusFilter === "off" && offShown.length > 0 ? null : (
                <EmptyState
                  icon="dns"
                  title={connected.length ? "Nothing here" : "No provider connected"}
                  description={connected.length ? "No connected provider matches this filter." : "Choose a provider below and add an account or API key."}
                  action={connected.length ? <Button size="sm" variant="secondary" onClick={() => setStatusFilter("all")}>Show all</Button> : null}
                />
              )}
              {offShown.length > 0 && (
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => setShowOff((value) => !value)}
                    aria-expanded={offExpanded}
                    className="flex w-fit items-center gap-1.5 text-[13px] font-medium text-w-70 hover:text-foreground focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70"
                  >
                    <span className="material-symbols-outlined text-[16px]" aria-hidden="true">{offExpanded ? "expand_less" : "expand_more"}</span>
                    Switched off ({offShown.length})
                  </button>
                  {offExpanded && (
                    <ConnectedProviders providers={offShown} onToggle={isAdmin ? handleToggle : undefined} agentsByProvider={agentTotals} />
                  )}
                </div>
              )}
            </div>
          )}
        </Section>
        {loading ? null : (
          <Section title="Add a provider" count={available.length}>
            <ProviderCatalog providers={available} />
          </Section>
        )}
      </div>

      {["openai", "anthropic"].map((variant) => (
        <AddCompatibleModal
          key={variant}
          variant={variant}
          isOpen={addVariant === variant}
          onClose={() => setAddVariant(null)}
          onCreated={(node) => { setNodes((prev) => [...prev, node]); setAddVariant(null); }}
        />
      ))}
      <Modal isOpen={Boolean(testResults)} onClose={() => setTestResults(null)} title="Test results" size="md">
        {testResults ? <TestResults results={testResults} /> : null}
      </Modal>
    </PageHeader>
  );
}
