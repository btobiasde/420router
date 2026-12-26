"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Badge, Button, Card, ConfirmModal, EmptyState, Select, Skeleton, StatTile } from "@/shared/components/ui";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";
import { useNotificationStore } from "@/store/notificationStore";
import { formatInt, formatTime } from "@/shared/utils/format";
import HybridClsPolicyForm from "./HybridClsPolicyForm";
import { connectionToDraft, formatBytes, isSameDraft } from "./hybridClsModel";

const ENDPOINT = "/api/hybrid-cls";

async function requestHybridCls(options, fallback) {
  let response;
  try {
    response = await fetch(ENDPOINT, { cache: "no-store", ...options });
  } catch {
    throw new Error(fallback);
  }
  const json = await response.json().catch(() => null);
  if (!response.ok || !json?.success) throw new Error(json?.message || fallback);
  return json.data;
}

function jsonRequest(method, body) {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

const STEPS = [
  {
    title: "Start the service",
    body: <>Run the separate service in <code className="break-all font-mono text-w-90">integrations/hybrid_cls</code> with model weights stored on that machine.</>,
  },
  {
    title: "Add it as a provider",
    body: <>Under <Link href="/dashboard/providers" className="text-foreground underline hover:opacity-80">Providers</Link>, add an OpenAI-compatible Chat Completions node with the service’s <code>/v1</code> URL (HTTPS or loopback) and its API key.</>,
  },
  {
    title: "Check and enable",
    body: <>Select the connection below, check it, switch Hybrid CLS on and save.</>,
  },
  {
    title: "Send requests",
    body: <>Call the model as <code className="font-mono text-w-90">prefix/model</code> through this router.</>,
  },
];

function Onboarding() {
  return (
    <Card
      title="Hybrid CLS-v2"
      action={<Link href="/dashboard/usage?tab=hybrid-cls" className="text-[12px] text-foreground underline hover:opacity-80">View insights</Link>}
    >
      <p className="text-[13px] text-w-70">
        Changes how your own model service holds context in memory (inference memory). It does not reduce prompt tokens and does not lower what a provider bills. The service handles text chat only.
      </p>
      <p className="mt-3 border border-warning/30 bg-warning-soft p-3 text-[13px] text-warning">
        CLS-v2 is lossy, even when nothing spills: answers can differ from standard KV. How well KV quantization works depends on the model. Test with your own prompts before relying on it.
      </p>
      <ol className="mt-4 grid grid-cols-1 gap-px border border-w-10 bg-w-10 sm:grid-cols-2 xl:grid-cols-4">
        {STEPS.map((step, index) => (
          <li key={step.title} className="flex min-w-0 flex-col gap-1 bg-background p-3">
            <span className="ui-kicker">{index + 1}. {step.title}</span>
            <span className="text-[12px] text-muted">{step.body}</span>
          </li>
        ))}
      </ol>
    </Card>
  );
}

export default function HybridClsPanel() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [drafts, setDrafts] = useState({});
  const [checks, setChecks] = useState({});
  const [savingId, setSavingId] = useState("");
  const [saveErrors, setSaveErrors] = useState({});
  const [confirmClear, setConfirmClear] = useState(null);
  const notify = useNotificationStore();
  const { copied, copy } = useCopyToClipboard();

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      setData(await requestHybridCls(undefined, "Could not load Hybrid CLS connections."));
    } catch (error) {
      setLoadError(error.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const connections = data?.connections || [];
  const connection = connections.find((c) => c.id === selectedId) || connections.find((c) => c.enabled) || connections[0] || null;

  const runCheck = async (target, action) => {
    setChecks((prev) => ({ ...prev, [target.id]: { ...prev[target.id], busy: action, error: "" } }));
    try {
      const result = await requestHybridCls(
        jsonRequest("POST", { connectionId: target.id, action }),
        action === "clear" ? "Could not clear the session cache." : "The service did not answer the check."
      );
      setChecks((prev) => ({ ...prev, [target.id]: { busy: "", error: "", result, at: Date.now() } }));
      notify.success(action === "clear" ? "Session cache cleared" : "Connection check passed");
    } catch (error) {
      setChecks((prev) => ({
        ...prev,
        [target.id]: {
          busy: "",
          error: error.message,
          result: action === "clear" ? prev[target.id]?.result : undefined,
          at: prev[target.id]?.at,
        },
      }));
    }
  };

  const save = async (target, payload) => {
    setSelectedId(target.id);
    setSavingId(target.id);
    setSaveErrors((prev) => ({ ...prev, [target.id]: "" }));
    try {
      const updated = await requestHybridCls(
        jsonRequest("PUT", { connectionId: target.id, ...payload }),
        "Could not save the settings."
      );
      setData((prev) => ({ ...prev, connections: prev.connections.map((c) => (c.id === updated.id ? updated : c)) }));
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[target.id];
        return next;
      });
      notify.success(updated.enabled ? `Saved. Hybrid CLS is on for ${updated.name}` : `Saved. ${updated.name} uses standard KV`);
    } catch (error) {
      setSaveErrors((prev) => ({ ...prev, [target.id]: error.message }));
    } finally {
      setSavingId("");
    }
  };

  const confirmAndClear = async () => {
    await runCheck(confirmClear, "clear");
    setConfirmClear(null);
  };

  const renderConnection = () => {
    const check = checks[connection.id] || {};
    const saved = connectionToDraft(connection, data.defaults);
    const draft = drafts[connection.id] || saved;
    const model = check.result?.model || connection.model || "";
    const modelPath = `${connection.prefix}/${model || "model"}`;
    const rebind = Boolean(connection.enabled && connection.model && check.result?.model && connection.model !== check.result.model);

    return (
      <>
        <Card title="Connection">
          <div className="flex min-w-0 flex-col gap-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <Select
                id="hybrid-cls-connection"
                label="Connection"
                options={connections.map((c) => ({ value: c.id, label: `${c.name} (${c.prefix})${c.enabled ? " - on" : ""}` }))}
                value={connection.id}
                onChange={(e) => setSelectedId(e.target.value)}
                disabled={Boolean(savingId)}
                className="w-full sm:max-w-sm"
              />
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={connection.enabled ? "success" : "default"} dot>{connection.enabled ? "Hybrid CLS on" : "Standard KV"}</Badge>
                {!connection.active && <Badge variant="warning" dot>Connection inactive</Badge>}
              </div>
            </div>

            <div className="flex min-w-0 flex-col gap-1">
              <span className="ui-kicker">Model path</span>
              <div className="flex min-w-0 items-center gap-2">
                <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap border border-w-10 bg-well px-2.5 py-1.5 font-mono text-[12px] text-w-90">{modelPath}</code>
                <Button type="button" size="sm" variant="secondary" disabled={!model} onClick={() => copy(modelPath, connection.id)}>
                  {copied === connection.id ? "Copied" : "Copy"}
                </Button>
              </div>
              {!model && <span className="text-[11px] text-muted">Check the connection to see the model the service reports.</span>}
            </div>

            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="secondary" icon="play_arrow" loading={check.busy === "status"} disabled={Boolean(check.busy)} onClick={() => runCheck(connection, "status")}>
                {check.busy === "status" ? "Checking" : "Check connection"}
              </Button>
              <Button type="button" size="sm" variant="danger" icon="delete" loading={check.busy === "clear"} disabled={Boolean(check.busy)} onClick={() => setConfirmClear(connection)}>
                {check.busy === "clear" ? "Clearing" : "Clear session cache"}
              </Button>
            </div>

            <div aria-live="polite" className="flex min-w-0 flex-col gap-2 empty:hidden">
              {check.error && <p className="border border-danger/30 bg-danger-soft p-3 text-[13px] text-danger" role="alert">{check.error}</p>}
              {check.result && (
                <>
                  <div className="grid grid-cols-1 gap-px border border-w-10 bg-w-10 sm:grid-cols-2 xl:grid-cols-4">
                    <StatTile label="Cached sessions" value={formatInt(check.result.sessions)} />
                    <StatTile label="Register memory" value={formatBytes(check.result.registerBytes)} />
                    <StatTile label="Unpacked adapters" value={formatBytes(check.result.adapterBytes)} />
                    <StatTile label="KV memory" value={formatBytes(check.result.kvBytes)} />
                  </div>
                  <p className="break-words text-[12px] text-muted">
                    Model <span className="font-mono text-w-90">{check.result.model}</span> on <span className="font-mono text-w-90">{check.result.device}</span>, protocol {check.result.protocol}, read at {formatTime(check.at)}.
                  </p>
                </>
              )}
              {rebind && (
                <p className="border border-warning/30 bg-warning-soft p-3 text-[13px] text-warning">
                  The service reports a different model than the bound one ({connection.model}). Save the settings to bind the new model.
                </p>
              )}
            </div>
          </div>
        </Card>

        <Card title="Settings">
          <HybridClsPolicyForm
            key={connection.id}
            connectionId={connection.id}
            draft={draft}
            defaults={data.defaults}
            dirty={rebind || !isSameDraft(draft, saved)}
            saving={savingId === connection.id}
            saveError={saveErrors[connection.id]}
            onChange={(next) => setDrafts((prev) => ({ ...prev, [connection.id]: next }))}
            onDiscard={() => setDrafts((prev) => ({ ...prev, [connection.id]: saved }))}
            onSave={(payload) => save(connection, payload)}
          />
        </Card>
      </>
    );
  };

  return (
    <div className="flex min-w-0 flex-col gap-4 sm:gap-6">
      <Onboarding />
      {loadError && (
        <div className="flex items-center justify-between gap-3 border border-danger/30 bg-danger-soft p-3 text-[13px] text-danger" role="alert">
          <span>{loadError}</span>
          <Button size="sm" variant="secondary" onClick={load}>Retry</Button>
        </div>
      )}
      {loading && !data ? (
        <div className="flex flex-col gap-4" role="status" aria-busy="true" aria-label="Loading Hybrid CLS connections">
          <Skeleton className="h-[180px] w-full" />
          <Skeleton className="h-[320px] w-full" />
        </div>
      ) : connection ? (
        renderConnection()
      ) : data ? (
        <EmptyState
          icon="memory"
          title="No compatible connection yet"
          description="Hybrid CLS needs an OpenAI compatible connection that uses Chat Completions. Add one, then return here."
          action={<Button size="sm" href="/dashboard/providers">Open Providers</Button>}
        />
      ) : null}

      <ConfirmModal
        isOpen={Boolean(confirmClear)}
        onClose={() => setConfirmClear(null)}
        onConfirm={confirmAndClear}
        title="Clear session cache"
        message={`Cached sessions on the service behind ${confirmClear?.name || "this connection"} are dropped. Following requests have to rebuild their context.`}
        confirmText="Clear cache"
        loading={Boolean(confirmClear && checks[confirmClear.id]?.busy === "clear")}
      />
    </div>
  );
}
