"use client";

import { useParams, notFound, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, Button, Input, Toggle, ConfirmModal, EmptyState, CardSkeleton, PageHeader, Skeleton } from "@/shared/components/ui";
import ModelSelectModal from "@/shared/components/ModelSelectModal";
import ProviderIcon from "@/shared/components/ProviderIcon";
import { AI_PROVIDERS, MEDIA_PROVIDER_KINDS } from "@/shared/constants/providers";
import { useNotificationStore } from "@/store/notificationStore";

function parseModelEntry(entry) {
  if (typeof entry !== "string") return { providerId: "", model: "" };
  const idx = entry.indexOf("/");
  if (idx < 0) return { providerId: entry, model: "" };
  return { providerId: entry.slice(0, idx), model: entry.slice(idx + 1) };
}

const VALID_NAME_REGEX = /^[a-zA-Z0-9_.\-]+$/;

const KIND_LABELS = {
  webSearch: "Web Search",
  webFetch: "Web Fetch",
  image: "Text to image",
  tts: "Text to speech",
};

const EXAMPLE_PATHS = {
  webSearch: "/v1/search",
  webFetch: "/v1/web/fetch",
  image: "/v1/images/generations",
  tts: "/v1/audio/speech",
};

const EXAMPLE_BODIES = {
  webSearch: (n) => ({ model: n, query: "What is the latest news about AI?", search_type: "web", max_results: 5 }),
  webFetch: (n) => ({ model: n, url: "https://example.com", format: "markdown" }),
  image: (n) => ({ model: n, prompt: "A cute cat playing piano", n: 1, size: "1024x1024" }),
  tts: (n) => ({ model: n, input: "Hello, this is a test.", voice: "alloy" }),
};

function getListingHref(kind) {
  if (kind === "webSearch" || kind === "webFetch") return "/dashboard/media-providers/web";
  return `/dashboard/media-providers/${kind}`;
}

export default function ComboDetailPage() {
  const { id } = useParams();
  const router = useRouter();
  const notify = useNotificationStore();
  const [combo, setCombo] = useState(null);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState("");
  const [providers, setProviders] = useState([]);
  const [roundRobin, setRoundRobin] = useState(false);
  const [showPicker, setShowPicker] = useState(false);
  const [logs, setLogs] = useState([]);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [testError, setTestError] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [connections, setConnections] = useState([]);
  const [modelAliases, setModelAliases] = useState({});
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  const fetchAll = async () => {
    try {
      const [comboRes, settingsRes, logsRes, keysRes, connsRes, aliasesRes] = await Promise.all([
        fetch(`/api/combos/${id}`, { cache: "no-store" }),
        fetch("/api/settings", { cache: "no-store" }),
        fetch("/api/usage/logs", { cache: "no-store" }),
        fetch("/api/keys", { cache: "no-store" }),
        fetch("/api/providers", { cache: "no-store" }),
        fetch("/api/models/alias", { cache: "no-store" }),
      ]);
      if (aliasesRes.ok) setModelAliases((await aliasesRes.json()).aliases || {});
      if (keysRes.ok) {
        const k = await keysRes.json();
        setApiKey((k.keys || []).find((x) => x.isActive !== false)?.key || "");
      }
      if (connsRes.ok) setConnections(((await connsRes.json()).connections || []).filter((x) => x.isActive !== false));
      if (!comboRes.ok) { setCombo(null); setLoading(false); return; }
      const c = await comboRes.json();
      setCombo(c);
      setName(c.name);
      setProviders(c.models || []);
      const s = settingsRes.ok ? await settingsRes.json() : {};
      setRoundRobin(s.comboStrategies?.[c.name]?.fallbackStrategy === "round-robin");
      const allLogs = logsRes.ok ? await logsRes.json() : [];
      setLogs(allLogs.filter((l) => typeof l === "string" && l.includes(c.name)).slice(0, 50));
    } catch (error) {
      console.error("Error loading combo:", error);
    }
    setLoading(false);
  };

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { fetchAll(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const validateName = (v) => {
    if (!v.trim()) { setNameError("Name is required"); return false; }
    if (!VALID_NAME_REGEX.test(v)) { setNameError("Only letters, numbers, -, _ and ."); return false; }
    setNameError("");
    return true;
  };

  const saveCombo = async (patch) => {
    try {
      const res = await fetch(`/api/combos/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        notify.error(err.error || "Failed to save");
        return false;
      }
      return true;
    } catch {
      notify.error("Failed to save");
      return false;
    }
  };

  const handleSaveName = async () => {
    if (!validateName(name)) return;
    if (name === combo.name) return;
    const ok = await saveCombo({ name });
    if (ok) await fetchAll();
  };

  const handleAddModel = async (model) => {
    const value = model?.value || model;
    if (!value || providers.includes(value)) return;
    const next = [...providers, value];
    setProviders(next);
    await saveCombo({ models: next });
  };

  const handleDeselectModel = async (model) => {
    const value = model?.value || model;
    if (!value || !providers.includes(value)) return;
    const next = providers.filter((p) => p !== value);
    setProviders(next);
    await saveCombo({ models: next });
  };

  const handleRemoveProvider = async (idx) => {
    const next = providers.filter((_, i) => i !== idx);
    setProviders(next);
    await saveCombo({ models: next });
  };

  const handleMove = async (idx, dir) => {
    const next = [...providers];
    const swap = idx + dir;
    if (swap < 0 || swap >= next.length) return;
    [next[idx], next[swap]] = [next[swap], next[idx]];
    setProviders(next);
    await saveCombo({ models: next });
  };

  const handleToggleRoundRobin = async (enabled) => {
    setRoundRobin(enabled);
    try {
      const settingsRes = await fetch("/api/settings", { cache: "no-store" });
      const s = settingsRes.ok ? await settingsRes.json() : {};
      const updated = { ...(s.comboStrategies || {}) };
      if (enabled) updated[combo.name] = { fallbackStrategy: "round-robin" };
      else delete updated[combo.name];
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ comboStrategies: updated }),
      });
      if (!res.ok) {
        setRoundRobin(!enabled);
        notify.error("Failed to save round-robin setting");
      }
    } catch {
      setRoundRobin(!enabled);
      notify.error("Failed to save round-robin setting");
    }
  };

  const handleDelete = async () => {
    setShowDeleteConfirm(false);
    try {
      const res = await fetch(`/api/combos/${id}`, { method: "DELETE" });
      if (res.ok) router.push(getListingHref(combo.kind));
      else notify.error("Failed to delete combo");
    } catch {
      notify.error("Failed to delete combo");
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    setTestError("");
    if (testResult?.audioUrl) { try { URL.revokeObjectURL(testResult.audioUrl); } catch { /* ignore */ } }
    if (testResult?.imageUrl?.startsWith("blob:")) { try { URL.revokeObjectURL(testResult.imageUrl); } catch { /* ignore */ } }
    const start = Date.now();
    try {
      const path = EXAMPLE_PATHS[combo.kind];
      const body = EXAMPLE_BODIES[combo.kind](combo.name);
      const headers = { "Content-Type": "application/json" };
      if (apiKey) headers["Authorization"] = `Bearer ${apiKey}`;
      const res = await fetch(`/api${path}`, { method: "POST", headers, body: JSON.stringify(body) });
      const latencyMs = Date.now() - start;
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setTestError(d?.error?.message || d?.error || `HTTP ${res.status}`);
        setTestResult({ json: JSON.stringify(d, null, 2), latencyMs });
        return;
      }
      const ctype = res.headers.get("content-type") || "";
      if (ctype.startsWith("image/")) {
        const blob = await res.blob();
        setTestResult({ imageUrl: URL.createObjectURL(blob), latencyMs });
        return;
      }
      if (ctype.startsWith("audio/") || ctype === "application/octet-stream") {
        const blob = await res.blob();
        setTestResult({ audioUrl: URL.createObjectURL(blob), latencyMs });
        return;
      }
      const data = await res.json();
      const first = data?.data?.[0];
      const imageUrl = first?.b64_json
        ? `data:image/png;base64,${first.b64_json}`
        : (first?.url || "");
      setTestResult({ json: JSON.stringify(maskB64(data), null, 2), imageUrl, latencyMs });
    } catch (e) {
      setTestError(e.message || "Network error");
    }
    setTesting(false);
  };

  function maskB64(obj) {
    if (!obj || typeof obj !== "object") return obj;
    if (Array.isArray(obj)) return obj.map(maskB64);
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      out[k] = (k === "b64_json" && typeof v === "string" && v.length > 100)
        ? `<${v.length} chars base64>`
        : maskB64(v);
    }
    return out;
  }

  if (loading) {
    return (
      <div className="flex min-w-0 flex-col gap-10">
        <div className="flex flex-col gap-3">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-8 w-56" />
        </div>
        <div className="flex flex-col gap-10">
          <CardSkeleton />
          <CardSkeleton />
        </div>
      </div>
    );
  }
  if (!combo) return notFound();

  const kindLabel = KIND_LABELS[combo.kind] || MEDIA_PROVIDER_KINDS.find((k) => k.id === combo.kind)?.label || "Combo";
  const examplePath = EXAMPLE_PATHS[combo.kind];
  const exampleBody = combo.kind && EXAMPLE_BODIES[combo.kind] ? EXAMPLE_BODIES[combo.kind](combo.name) : null;
  const curlExample = examplePath
    ? `curl -X POST http://localhost:20128${examplePath} \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer ${apiKey || "YOUR_KEY"}" \\\n  -d '${JSON.stringify(exampleBody)}'`
    : "";
  const backHref = getListingHref(combo.kind);

  return (
    <div className="flex min-w-0 flex-col gap-10">
      <div className="flex flex-col gap-3">
        <Link href={backHref} className="inline-flex w-fit items-center gap-1 text-[12px] text-muted transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:text-foreground" aria-label="Back">
          <span className="material-symbols-outlined text-[16px]">arrow_back</span>
          Back
        </Link>
        <PageHeader
          title={combo.name}
          description={`${kindLabel} combo`}
          actions={
            <Button size="sm" variant="danger" icon="delete" onClick={() => setShowDeleteConfirm(true)}>
              Delete
            </Button>
          }
        />
      </div>

      <Card title="SETTINGS">
        <div className="flex flex-col gap-4">
          <div>
            <Input
              label="Combo Name"
              value={name}
              onChange={(e) => { setName(e.target.value); validateName(e.target.value); }}
              onBlur={handleSaveName}
              error={nameError}
              hint="Only letters, numbers, -, _ and ."
              inputClassName="font-mono"
            />
          </div>
          <div className="flex items-center justify-between gap-4 border-t border-w-8 pt-4">
            <div>
              <p className="text-[13px] font-medium text-foreground">Round Robin</p>
              <p className="text-[12px] text-muted">Rotate providers across requests instead of strict fallback order.</p>
            </div>
            <Toggle aria-label="Round Robin" checked={roundRobin} onChange={handleToggleRoundRobin} />
          </div>
        </div>
      </Card>

      <Card
        title="PROVIDERS"
        padding="none"
        action={
          <Button size="sm" icon="add" onClick={() => setShowPicker(true)}>Add Provider</Button>
        }
      >
        <p className="border-b border-w-8 px-4 py-2 text-[12px] text-muted">
          Tried in order (top-down) or rotated when round-robin is on.
        </p>
        {providers.length === 0 ? (
          <div className="p-4">
            <EmptyState
              icon="layers_clear"
              title="No providers"
              description="Add a provider to this combo to start routing through it."
              actionLabel="Add Provider"
              onAction={() => setShowPicker(true)}
            />
          </div>
        ) : (
          <div className="flex flex-col">
            {providers.map((entry, idx) => {
              const { providerId, model } = parseModelEntry(entry);
              const p = AI_PROVIDERS[providerId];
              return (
                <div key={`${entry}-${idx}`} className="flex items-center gap-3 border-b border-w-5 px-4 py-2.5 last:border-b-0 hover:bg-w-2">
                  <span className="w-5 text-center font-mono text-[11px] text-muted">{idx + 1}</span>
                  <div className="flex size-7 shrink-0 items-center justify-center border border-w-10 bg-surface-2">
                    <ProviderIcon
                      src={`/providers/${providerId}.png`}
                      alt={p?.name || providerId}
                      size={20}
                      className="max-h-5 max-w-5 object-contain"
                      fallbackText={p?.textIcon || providerId.slice(0, 2).toUpperCase()}
                      fallbackColor={p?.color}
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium text-foreground">{p?.name || providerId}</div>
                    {model && <code className="block truncate font-mono text-[11px] text-muted">{model}</code>}
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <Button
                      size="xs"
                      variant="ghost"
                      icon="arrow_upward"
                      onClick={() => handleMove(idx, -1)}
                      disabled={idx === 0}
                      title="Move up"
                      aria-label="Move provider up"
                    />
                    <Button
                      size="xs"
                      variant="ghost"
                      icon="arrow_downward"
                      onClick={() => handleMove(idx, 1)}
                      disabled={idx === providers.length - 1}
                      title="Move down"
                      aria-label="Move provider down"
                    />
                    <Button
                      size="xs"
                      variant="danger"
                      icon="close"
                      onClick={() => handleRemoveProvider(idx)}
                      title="Remove"
                      aria-label="Remove provider"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {combo.kind && examplePath && (
        <Card
          title="TEST EXAMPLE"
          padding="md"
          action={
            <Button size="sm" icon="play_arrow" loading={testing} onClick={handleTest} disabled={testing || providers.length === 0}>
              {testing ? "Running..." : "Run"}
            </Button>
          }
        >
          <pre className="overflow-x-auto whitespace-pre-wrap break-all border border-w-10 bg-well p-3 font-mono text-[12px] text-w-90">
            {curlExample}
          </pre>
          {testError && (
            <p className="mt-3 border border-danger/30 bg-danger-soft px-3 py-2 text-[12px] text-danger break-words">{testError}</p>
          )}
          {testResult && (
            <div className="mt-3 flex flex-col gap-3">
              {testResult.latencyMs != null && (
                <span className="font-mono text-[11px] text-muted">{testResult.latencyMs} ms</span>
              )}
              {testResult.imageUrl && (
                <div>
                  <div className="mb-1.5 flex items-center justify-end">
                    <a href={testResult.imageUrl} download="image.png" className="inline-flex items-center gap-1 text-[12px] text-muted transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:text-foreground">
                      <span className="material-symbols-outlined text-[14px]">download</span>
                      Download
                    </a>
                  </div>
                  <img src={testResult.imageUrl} alt="Generated" className="max-w-full border border-w-10" loading="lazy" decoding="async" />
                </div>
              )}
              {testResult.audioUrl && (
                <div>
                  <div className="mb-1.5 flex items-center justify-end">
                    <a href={testResult.audioUrl} download="speech.mp3" className="inline-flex items-center gap-1 text-[12px] text-muted transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:text-foreground">
                      <span className="material-symbols-outlined text-[14px]">download</span>
                      Download
                    </a>
                  </div>
                  <audio controls src={testResult.audioUrl} className="w-full" />
                </div>
              )}
              {testResult.json && (
                <pre className="max-h-[300px] overflow-auto whitespace-pre-wrap break-all border border-w-10 bg-well p-3 font-mono text-[12px] text-w-90">
                  {testResult.json}
                </pre>
              )}
            </div>
          )}
        </Card>
      )}

      <Card title="USAGE LOGS" padding="none">
        {logs.length === 0 ? (
          <div className="p-4">
            <EmptyState icon="receipt_long" title="No usage yet" description="Requests through this combo will appear here." />
          </div>
        ) : (
          <pre className="max-h-[400px] overflow-auto whitespace-pre-wrap border-0 p-3 font-mono text-[11px] text-w-70 custom-scrollbar">
            {logs.join("\n")}
          </pre>
        )}
      </Card>

      {showPicker && (
        <ModelSelectModal
          isOpen={showPicker}
          onClose={() => setShowPicker(false)}
          onSelect={handleAddModel}
          onDeselect={handleDeselectModel}
          activeProviders={connections}
          modelAliases={modelAliases}
          title={`Add ${kindLabel} Model`}
          kindFilter={combo.kind}
          addedModelValues={providers}
          closeOnSelect={false}
        />
      )}

      <ConfirmModal
        isOpen={showDeleteConfirm}
        onClose={() => setShowDeleteConfirm(false)}
        onConfirm={handleDelete}
        title="Delete Combo"
        message={`Delete combo "${combo.name}"?`}
        confirmText="Delete"
        variant="danger"
      />
    </div>
  );
}
