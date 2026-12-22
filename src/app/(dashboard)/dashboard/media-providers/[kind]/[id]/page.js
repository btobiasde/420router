"use client";

import { useParams, notFound, useRouter } from "next/navigation";
import Link from "next/link";
import { useState, useEffect } from "react";
import { Card, Badge, Button, ConfirmModal, Skeleton, PageHeader } from "@/shared/components/ui";
import AddCustomEmbeddingModal from "@/shared/components/AddCustomEmbeddingModal";
import NoAuthProxyCard from "@/shared/components/NoAuthProxyCard";
import ProviderInfoCard from "@/shared/components/ProviderInfoCard";
import { MEDIA_PROVIDER_KINDS, AI_PROVIDERS, OAUTH_PROVIDERS, isCustomEmbeddingProvider } from "@/shared/constants/providers";
import ConnectionsCard from "@/app/(dashboard)/dashboard/providers/components/ConnectionsCard";
import { WEB_LOGIN_PROVIDERS } from "@/app/(dashboard)/dashboard/providers/components/WebLoginButton";
import ModelsCard from "@/app/(dashboard)/dashboard/providers/components/ModelsCard";
import { KIND_EXAMPLE_CONFIG } from "./components/exampleShared";
import { useNotificationStore } from "@/store/notificationStore";
import dynamic from "next/dynamic";

const ExampleLoading = () => <Skeleton className="h-64 w-full" />;
const EmbeddingExampleCard = dynamic(() => import("./components/EmbeddingExampleCard").then((m) => m.EmbeddingExampleCard), { loading: ExampleLoading });
const TtsExampleCard = dynamic(() => import("./components/TtsExampleCard").then((m) => m.TtsExampleCard), { loading: ExampleLoading });
const GenericExampleCard = dynamic(() => import("./components/GenericExampleCard").then((m) => m.GenericExampleCard), { loading: ExampleLoading });
const SttExampleCard = dynamic(() => import("./components/SttExampleCard").then((m) => m.SttExampleCard), { loading: ExampleLoading });

export default function MediaProviderDetailPage() {
  const { kind, id } = useParams();
  const router = useRouter();
  const notify = useNotificationStore();
  const kindConfig = MEDIA_PROVIDER_KINDS.find((k) => k.id === kind);
  const isCustom = isCustomEmbeddingProvider(id) && kind === "embedding";

  const [customNode, setCustomNode] = useState(null);
  const [customLoading, setCustomLoading] = useState(isCustom);
  const [showEditModal, setShowEditModal] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const handleDeleteCustom = async () => {
    setConfirmDelete(false);
    try {
      const res = await fetch(`/api/provider-nodes/${id}`, { method: "DELETE" });
      if (res.ok) router.push(`/dashboard/media-providers/${kind}`);
      else notify.error("Failed to delete custom embedding node");
    } catch (error) {
      console.error("Error deleting custom embedding node:", error);
      notify.error("Failed to delete custom embedding node");
    }
  };

  useEffect(() => {
    if (!isCustom) return;
    let cancelled = false;
    fetch("/api/provider-nodes", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        setCustomNode((d.nodes || []).find((n) => n.id === id) || null);
        setCustomLoading(false);
      })
      .catch(() => { if (!cancelled) setCustomLoading(false); });
    return () => { cancelled = true; };
  }, [id, isCustom]);

  if (!kindConfig) return notFound();

  const builtInProvider = AI_PROVIDERS[id];

  const provider = isCustom
    ? (customNode ? { id, name: customNode.name || "Custom Embedding", textIcon: "CE" } : null)
    : builtInProvider;

  if (!isCustom && !builtInProvider) return notFound();
  if (isCustom && !customLoading && !customNode) return notFound();
  if (isCustom && customLoading) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-12 w-64" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  const kinds = isCustom ? ["embedding"] : (provider.serviceKinds ?? ["llm"]);
  if (!isCustom && !kinds.includes(kind)) return notFound();

  return (
    <div className="flex min-w-0 flex-col gap-10">
      <div className="flex flex-col gap-3">
        <Link
          href={`/dashboard/media-providers/${kind}`}
          className="inline-flex w-fit items-center gap-1 text-[12px] text-muted transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:text-foreground"
        >
          <span className="material-symbols-outlined text-[16px]">arrow_back</span>
          {kindConfig.label}
        </Link>
        <PageHeader
          title={provider.name}
          description={isCustom ? "Custom embedding provider" : `${kindConfig.label} provider`}
          actions={
            isCustom ? (
              <>
                <Button size="sm" variant="secondary" icon="edit" onClick={() => setShowEditModal(true)}>
                  Edit
                </Button>
                <Button size="sm" variant="danger" icon="delete" onClick={() => setConfirmDelete(true)}>
                  Delete
                </Button>
              </>
            ) : provider.notice?.apiKeyUrl ? (
              <a
                href={provider.notice.apiKeyUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-7 items-center justify-center gap-1 border border-w-10 bg-background px-2.5 text-[13px] font-medium text-w-90 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:border-w-16 hover:bg-surface hover:text-foreground"
              >
                <span className="material-symbols-outlined text-[14px]">open_in_new</span>
                Get API Key
              </a>
            ) : null
          }
        />
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-[11px] text-muted">{id}</span>
          {isCustom && <Badge variant="default" size="sm">Custom · {customNode?.prefix}</Badge>}
          {kinds.map((k) => (
            <Badge key={k} variant={k === kind ? "highlight" : "default"} size="sm">
              {k.toUpperCase()}
            </Badge>
          ))}
        </div>
      </div>

      {!isCustom && provider.kindNotice?.[kind] && (
        <div className="flex items-start gap-3 border border-warning/30 bg-warning-soft px-3 py-2">
          <span className="material-symbols-outlined mt-0.5 text-[18px] text-warning">warning</span>
          <p className="text-[13px] text-warning">{provider.kindNotice[kind]}</p>
        </div>
      )}

      {!isCustom && provider.notice?.text && !provider.deprecated && (
        <div className="flex flex-col gap-2 border border-w-10 bg-surface px-3 py-2 sm:flex-row sm:items-center">
          <span className="material-symbols-outlined shrink-0 text-[16px] text-icon">info</span>
          <p className="min-w-0 flex-1 text-[12px] leading-relaxed text-label">{provider.notice.text}</p>
          {provider.notice.apiKeyUrl && (
            <a
              href={provider.notice.apiKeyUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-7 items-center justify-center border border-w-10 bg-surface-2 px-2 text-[12px] font-medium text-foreground transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:bg-w-10 sm:shrink-0"
            >
              Get API Key
            </a>
          )}
        </div>
      )}

      {!isCustom && provider.noAuth ? (
        <NoAuthProxyCard providerId={id} />
      ) : kind === "stt" && OAUTH_PROVIDERS[id] ? (
        <Card title="CONNECTIONS">
          <p className="mb-3 text-[13px] text-muted">This service shares your existing OAuth connections.</p>
          <Button href={`/dashboard/providers/${id}`} variant="secondary" size="sm" iconRight="arrow_forward">
            Manage OAuth connections
          </Button>
        </Card>
      ) : (
        <ConnectionsCard
          providerId={id}
          isOAuth={false}
          loginProviderId={!isCustom && WEB_LOGIN_PROVIDERS.has(id) ? id : null}
        />
      )}

      {kind !== "tts" && kind !== "webSearch" && kind !== "webFetch" && (
        <ModelsCard
          providerId={id}
          kindFilter={kind}
          providerAliasOverride={isCustom ? customNode?.prefix : undefined}
        />
      )}

      {!isCustom && (provider.searchConfig || provider.fetchConfig || provider.ttsConfig || provider.sttConfig || provider.embeddingConfig || provider.systemoneConfig || provider.searchViaChat) && (
        <ProviderInfoCard
          config={
            kind === "webFetch" ? provider.fetchConfig
              : kind === "tts" ? provider.ttsConfig
              : kind === "stt" ? provider.sttConfig
              : kind === "embedding" ? provider.embeddingConfig
              : kind === "systemone" ? provider.systemoneConfig
              : provider.searchConfig || { mode: "chat-completions", defaultModel: provider.searchViaChat?.defaultModel, pricingUrl: provider.searchViaChat?.pricingUrl, freeTier: provider.searchViaChat?.freeTier }
          }
          provider={provider}
          title={`${kindConfig.label} Config`}
        />
      )}

      {kind === "embedding" && (
        <EmbeddingExampleCard providerId={id} customAlias={customNode?.prefix} />
      )}
      {kind === "tts" && <TtsExampleCard providerId={id} />}
      {kind === "stt" && !isCustom && <SttExampleCard providerId={id} />}
      {!isCustom && KIND_EXAMPLE_CONFIG[kind] && <GenericExampleCard providerId={id} kind={kind} />}

      {isCustom && (
        <AddCustomEmbeddingModal
          isOpen={showEditModal}
          node={customNode}
          onClose={() => setShowEditModal(false)}
          onSaved={(updated) => {
            setCustomNode(updated);
            setShowEditModal(false);
          }}
        />
      )}

      <ConfirmModal
        isOpen={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={handleDeleteCustom}
        title="Delete Custom Embedding"
        message="Delete this Custom Embedding node?"
        confirmText="Delete"
        variant="danger"
      />
    </div>
  );
}
