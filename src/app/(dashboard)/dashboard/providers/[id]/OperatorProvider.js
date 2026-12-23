"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import PropTypes from "prop-types";
import { Badge, Button, Card, CardSkeleton, EmptyState, PageHeader } from "@/shared/components/ui";
import lazyDialog from "@/shared/components/lazyDialog";
import ScheduleBadge from "@/shared/components/ScheduleBadge";
import { AI_PROVIDERS, APIKEY_PROVIDERS, FREE_PROVIDERS, FREE_TIER_PROVIDERS, OAUTH_PROVIDERS, WEB_COOKIE_PROVIDERS, isAnthropicCompatibleProvider, isCustomEmbeddingProvider, isOpenAICompatibleProvider } from "@/shared/constants/providers";
import { getStatusVariant } from "@/shared/utils/connectionStatus";
import { readableError } from "@/shared/utils/errorText";
import { useNotificationStore } from "@/store/notificationStore";

const OAuthModal = lazyDialog(() => import("@/shared/components/OAuthModal"));
const AddApiKeyModal = lazyDialog(() => import("./AddApiKeyModal"));

const ADMIN_SIGN_IN = new Set(["antigravity", "cursor", "gitlab", "kiro", "minimax-code", "minimax-code-global", "trae", "windsurf", "xiaomi-mimo", "zed"]);
const ADMIN_KEY = new Set(["azure", "ollama-local"]);
const AUTH_LABELS = { oauth: "OAuth", cookie: "Cookie", "mcode-lease": "Desktop lease" };

function AccountRow({ connection, testing, onTest }) {
  const name = connection.name || connection.email || connection.displayName || "Account";
  const off = connection.isActive === false;
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium text-foreground">{name}</p>
        <p className="truncate text-[12px] text-w-70">{AUTH_LABELS[connection.authType] || "API key"}</p>
        {connection.lastError && !off ? <p className="truncate text-[12px] text-danger" title={readableError(connection.lastError)}>{readableError(connection.lastError)}</p> : null}
      </div>
      {off ? null : <ScheduleBadge state={connection.scheduleState} />}
      <Badge variant={getStatusVariant(connection.isActive, connection.testStatus)} dot>{off ? "Off" : connection.testStatus || "Unknown"}</Badge>
      <Button size="xs" variant="secondary" loading={testing} disabled={off || testing} aria-label={`Test ${name}`} onClick={() => onTest(connection)}>Test</Button>
    </li>
  );
}

AccountRow.propTypes = { connection: PropTypes.object.isRequired, testing: PropTypes.bool.isRequired, onTest: PropTypes.func.isRequired };

export default function OperatorProvider() {
  const { id } = useParams();
  const providerId = decodeURIComponent(id);
  const [connections, setConnections] = useState(null);
  const [node, setNode] = useState(null);
  const [failed, setFailed] = useState(false);
  const [dialog, setDialog] = useState("");
  const [saveError, setSaveError] = useState("");
  const [testingId, setTestingId] = useState("");
  const notify = useNotificationStore();

  const load = useCallback(async () => {
    try {
      const [accounts, nodes] = await Promise.all(["/api/providers", "/api/provider-nodes"].map(async (url) => {
        const res = await fetch(url, { cache: "no-store" });
        if (!res.ok) throw new Error();
        return res.json();
      }));
      setConnections((accounts.connections || []).filter((entry) => entry.provider === providerId));
      setNode((nodes.nodes || []).find((entry) => entry.id === providerId) || null);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [providerId]);

  useEffect(() => {
    const timer = setTimeout(load, 0);
    return () => clearTimeout(timer);
  }, [load]);

  if (failed) {
    return (
      <div role="alert" className="flex items-center justify-between gap-3 border border-warning/30 bg-warning-soft px-4 py-2.5 text-[13px] text-warning">
        The provider could not be loaded.
        <Button size="xs" variant="secondary" onClick={load}>Retry</Button>
      </div>
    );
  }
  if (!connections) return <CardSkeleton />;

  const info = node || OAUTH_PROVIDERS[providerId] || APIKEY_PROVIDERS[providerId] || FREE_PROVIDERS[providerId] || FREE_TIER_PROVIDERS[providerId] || WEB_COOKIE_PROVIDERS[providerId] || AI_PROVIDERS[providerId];
  if (!info) {
    return <EmptyState icon="dns" title="Provider not found" description="It may have been removed." action={<Link href="/dashboard/providers" className="text-[13px] underline underline-offset-2">Back to providers</Link>} />;
  }

  const modes = info.authModes || [];
  const isAnthropic = isAnthropicCompatibleProvider(providerId);
  const isCompatible = isAnthropic || isOpenAICompatibleProvider(providerId);
  const noAccountNeeded = !!FREE_PROVIDERS[providerId]?.noAuth;
  const hasSignIn = !noAccountNeeded && (!!OAUTH_PROVIDERS[providerId] || !!FREE_PROVIDERS[providerId] || modes.includes("oauth"));
  const hasKey = isCompatible || isCustomEmbeddingProvider(providerId) || !!APIKEY_PROVIDERS[providerId] || !!FREE_TIER_PROVIDERS[providerId] || !!WEB_COOKIE_PROVIDERS[providerId] || modes.includes("apikey");
  const canSignIn = hasSignIn && !ADMIN_SIGN_IN.has(providerId);
  const canAddKey = hasKey && !ADMIN_KEY.has(providerId);
  const keyLabel = WEB_COOKIE_PROVIDERS[providerId] ? "Add cookie" : "Add API key";

  const test = async (connection) => {
    setTestingId(connection.id);
    try {
      const res = await fetch(`/api/providers/${encodeURIComponent(connection.id)}/test`, { method: "POST" });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.valid) notify.success("Connection works");
      else notify.error(readableError(body.error) || "Connection test failed");
      await load();
    } catch {
      notify.error("Connection test failed");
    } finally {
      setTestingId("");
    }
  };

  const saveKey = async (form) => {
    setSaveError("");
    try {
      const res = await fetch("/api/providers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: providerId, ...form }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSaveError(body.error || "Failed to save connection");
        return;
      }
      setDialog("");
      notify.success("Account added");
      await load();
    } catch {
      setSaveError("Failed to save connection");
    }
  };

  const closeDialog = () => {
    setDialog("");
    setSaveError("");
  };

  return (
    <PageHeader
      title={info.name || providerId}
      description={node?.baseUrl || "Accounts the router can use for this provider."}
      count={connections.length}
      actions={(
        <>
          {canSignIn ? <Button size="sm" icon="add" onClick={() => setDialog("oauth")}>Sign in</Button> : null}
          {canAddKey ? <Button size="sm" variant={canSignIn ? "secondary" : "primary"} icon="add" onClick={() => setDialog("key")}>{keyLabel}</Button> : null}
        </>
      )}
    >
      <Card title="Accounts" padding="none">
        {connections.length ? (
          <ul className="divide-y divide-w-5">
            {connections.map((connection) => (
              <AccountRow key={connection.id} connection={connection} testing={testingId === connection.id} onTest={test} />
            ))}
          </ul>
        ) : (
          <EmptyState
            icon="dns"
            title={noAccountNeeded ? "No account needed" : "No accounts yet"}
            description={noAccountNeeded ? "This provider works without an account." : canSignIn || canAddKey ? "Add the first account with the button above." : "Ask an admin to add this provider."}
          />
        )}
      </Card>

      <OAuthModal
        isOpen={dialog === "oauth"}
        provider={providerId}
        providerInfo={info}
        onSuccess={() => { closeDialog(); load(); }}
        onClose={closeDialog}
      />
      <AddApiKeyModal
        isOpen={dialog === "key"}
        restricted
        provider={providerId}
        providerName={info.name}
        isCompatible={isCompatible}
        isAnthropic={isAnthropic}
        authType={info.authType}
        authHint={info.authHint}
        website={info.website}
        error={saveError}
        existingNames={connections.map((entry) => entry.name).filter(Boolean)}
        onSave={saveKey}
        onBulkDone={load}
        onClose={closeDialog}
      />
    </PageHeader>
  );
}
