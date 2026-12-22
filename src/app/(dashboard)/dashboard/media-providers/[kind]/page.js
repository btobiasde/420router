"use client";

import { useParams, notFound, useRouter } from "next/navigation";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Button, EmptyState, PageHeader, Skeleton } from "@/shared/components/ui";
import AddCustomEmbeddingModal from "@/shared/components/AddCustomEmbeddingModal";
import ProviderIcon from "@/shared/components/ProviderIcon";
import MediaProviderGroups from "../MediaProviderGroups";
import { MEDIA_PROVIDER_KINDS, AI_PROVIDERS, getProvidersByKind } from "@/shared/constants/providers";
import { useNotificationStore } from "@/store/notificationStore";

const COMBO_KINDS = new Set([]);
const COMBO_BASE_NAMES = { image: "image-combo", tts: "tts-combo" };

const KIND_HEADERS = {
  embedding: { title: "Embeddings", description: "Embedding providers and custom embedding nodes the router can route to." },
  image: { title: "Text to image", description: "Text-to-image providers the router can route to." },
  imageToText: { title: "Image to text", description: "Providers that turn images into text." },
  tts: { title: "Text to speech", description: "Text-to-speech providers the router can route to." },
  stt: { title: "Speech to text", description: "Speech-to-text providers the router can route to." },
  webSearch: { title: "Web", description: "Web search providers the router can route to." },
  webFetch: { title: "Web", description: "Web fetch providers the router can route to." },
  video: { title: "Video", description: "Text-to-video providers the router can route to." },
  music: { title: "Music", description: "Music generation providers the router can route to." },
  systemone: { title: "System One", description: "System One providers the router can route to." },
};

function getEffectiveStatus(conn) {
  const isCooldown = Object.entries(conn).some(
    ([k, v]) => k.startsWith("modelLock_") && v && new Date(v).getTime() > Date.now()
  );
  return conn.testStatus === "unavailable" && !isCooldown ? "active" : conn.testStatus;
}

function ComboList({ combos }) {
  if (combos.length === 0) return null;
  return (
    <div className="flex flex-col border border-w-10 bg-surface">
      {combos.map((combo) => (
        <Link
          key={combo.id}
          href={`/dashboard/media-providers/combo/${combo.id}`}
          className="group flex min-w-0 items-center gap-3 border-b border-w-5 px-4 py-2.5 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal last:border-b-0 hover:bg-w-2"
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

export default function MediaProviderKindPage() {
  const { kind } = useParams();
  const router = useRouter();
  const [connections, setConnections] = useState([]);
  const [customNodes, setCustomNodes] = useState([]);
  const [combos, setCombos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showAddCustomEmbedding, setShowAddCustomEmbedding] = useState(false);
  const notify = useNotificationStore();

  useEffect(() => {
    if (kind === "webSearch" || kind === "webFetch") {
      router.replace("/dashboard/media-providers/web");
    }
  }, [kind, router]);

  const kindConfig = MEDIA_PROVIDER_KINDS.find((k) => k.id === kind);
  const isEmbedding = kind === "embedding";
  const supportsCombo = COMBO_KINDS.has(kind);

  useEffect(() => {
    if (!kindConfig) return;
    let cancelled = false;
    const loadData = async () => {
      const requests = [
        fetch("/api/providers", { cache: "no-store" })
          .then((r) => r.json())
          .then((d) => { if (!cancelled) setConnections(d.connections || []); })
          .catch(() => {}),
      ];
      if (isEmbedding) {
        requests.push(
          fetch("/api/provider-nodes", { cache: "no-store" })
            .then((r) => r.json())
            .then((d) => { if (!cancelled) setCustomNodes((d.nodes || []).filter((n) => n.type === "custom-embedding")); })
            .catch(() => {}),
        );
      }
      if (supportsCombo) {
        requests.push(
          fetch("/api/combos", { cache: "no-store" })
            .then((r) => r.json())
            .then((d) => { if (!cancelled) setCombos(d.combos || []); })
            .catch(() => {}),
        );
      }
      await Promise.all(requests);
      if (!cancelled) setLoading(false);
    };
    loadData();
    return () => { cancelled = true; };
  }, [isEmbedding, supportsCombo, kindConfig]);

  if (!kindConfig) return notFound();

  const providers = getProvidersByKind(kind);
  const kindCombos = combos.filter((c) => c.kind === kind);

  const customProviders = customNodes.map((n) => ({
    id: n.id,
    name: n.name || "Custom Embedding",
    textIcon: "CE",
  }));

  const allProviders = [...providers, ...customProviders];

  const handleToggleProvider = async (providerId, newActive) => {
    const providerConns = connections.filter((c) => c.provider === providerId);
    if (providerConns.length === 0) return;
    const originalActive = new Map(providerConns.map((c) => [c.id, c.isActive]));
    setConnections((prev) =>
      prev.map((c) => (c.provider === providerId ? { ...c, isActive: newActive } : c))
    );
    const results = await Promise.allSettled(
      providerConns.map((c) =>
        fetch(`/api/providers/${c.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isActive: newActive }),
        })
      )
    );
    const failedIds = providerConns
      .filter((_, index) => {
        const result = results[index];
        return result.status === "rejected" || !result.value.ok;
      })
      .map((c) => c.id);
    if (failedIds.length > 0) {
      const failedSet = new Set(failedIds);
      setConnections((prev) =>
        prev.map((c) => (failedSet.has(c.id) ? { ...c, isActive: originalActive.get(c.id) } : c))
      );
      notify.error(
        `Failed to update ${failedIds.length} connection${failedIds.length === 1 ? "" : "s"}. Changes were rolled back.`
      );
    }
  };

  const handleCreateCombo = async () => {
    const base = COMBO_BASE_NAMES[kind] || `${kind}-combo`;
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

  const header = KIND_HEADERS[kind] || {
    title: kindConfig.label,
    description: `${kindConfig.label} providers the router can route to.`,
  };
  const connectedIds = new Set(
    connections
      .filter((c) => {
        const status = getEffectiveStatus(c);
        return c.isActive !== false && (status === "active" || status === "success");
      })
      .map((c) => c.provider),
  );
  const connectedCount = allProviders.filter((p) => connectedIds.has(p.id)).length;

  if (loading) {
    return (
      <div className="flex min-w-0 flex-col gap-10">
        <PageHeader title={header.title} description={header.description} />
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
        title={header.title}
        description={header.description}
        count={connectedCount}
        actions={
          isEmbedding || supportsCombo ? (
            <>
              {supportsCombo && (
                <Button size="sm" icon="add" onClick={handleCreateCombo}>Create combo</Button>
              )}
              {isEmbedding && (
                <Button size="sm" variant="secondary" icon="add" onClick={() => setShowAddCustomEmbedding(true)}>
                  Add custom embedding
                </Button>
              )}
            </>
          ) : null
        }
      />

      <div className="flex flex-col gap-10">
      {supportsCombo && kindCombos.length > 0 && (
        <ComboList combos={kindCombos} />
      )}

      {allProviders.length === 0 ? (
        <EmptyState
          icon="perm_media"
          title="No providers"
          description={`No providers support ${kindConfig.label} yet.`}
        />
      ) : (
        <MediaProviderGroups providers={allProviders} kind={kind} connections={connections} onToggle={handleToggleProvider} />
      )}

      </div>

      {isEmbedding && (
        <AddCustomEmbeddingModal
          isOpen={showAddCustomEmbedding}
          onClose={() => setShowAddCustomEmbedding(false)}
          onCreated={(node) => {
            setCustomNodes((prev) => [...prev, node]);
            setShowAddCustomEmbedding(false);
          }}
        />
      )}
    </div>
  );
}
