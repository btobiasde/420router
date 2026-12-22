"use client";

import { useState, useEffect, useRef } from "react";
import { Card, Button } from "@/shared/components/ui";
import ModelSelectModal from "@/shared/components/ModelSelectModal";
import ManualConfigModal from "@/shared/components/ManualConfigModal";
import BaseUrlSelect from "./BaseUrlSelect";
import ApiKeySelect from "./ApiKeySelect";
import { matchKnownEndpoint } from "./cliEndpointMatch";
import InstallGuide from "./InstallGuide";
import { buildGrokManualConfig } from "@/lib/cli-tools/grokConfig";

export default function GrokToolCard({
  tool,
  isExpanded,
  onToggle,
  baseUrl,
  hasActiveProviders,
  apiKeys,
  activeProviders,
  cloudEnabled,
  initialStatus,
  tunnelEnabled,
  tunnelPublicUrl,
  tailscaleEnabled,
  tailscaleUrl,
}) {
  const [grokStatus, setGrokStatus] = useState(initialStatus || null);
  const [checkingGrok, setCheckingGrok] = useState(false);
  const [applying, setApplying] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [message, setMessage] = useState(null);
  const [selectedApiKey, setSelectedApiKey] = useState("");
  const [selectedModel, setSelectedModel] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [modelAliases, setModelAliases] = useState({});
  const [showManualConfigModal, setShowManualConfigModal] = useState(false);
  const [customBaseUrl, setCustomBaseUrl] = useState("");
  const hasInitializedModel = useRef(false);

  const getConfigStatus = () => {
    if (!grokStatus) return null;
    if (!grokStatus?.has9Router) return "not_configured";
    const currentUrl = grokStatus.config?.model?.["9router"]?.base_url;
    return matchKnownEndpoint(currentUrl, { tunnelPublicUrl, tailscaleUrl }) ? "configured" : "other";
  };

  const configStatus = getConfigStatus();

  useEffect(() => {
    if (apiKeys?.length > 0 && !selectedApiKey) {
      setSelectedApiKey(apiKeys[0].key);
    }
  }, [apiKeys, selectedApiKey]);

  useEffect(() => {
    if (initialStatus) setGrokStatus(initialStatus);
  }, [initialStatus]);

  useEffect(() => {
    if (isExpanded && !grokStatus) {
      checkGrokStatus();
      fetchModelAliases();
    }
    if (isExpanded) fetchModelAliases();
  }, [isExpanded]);

  const fetchModelAliases = async () => {
    try {
      const res = await fetch("/api/models/alias");
      const data = await res.json();
      if (res.ok) setModelAliases(data.aliases || {});
    } catch (error) {
      console.log("Error fetching model aliases:", error);
    }
  };

  useEffect(() => {
    if (!hasInitializedModel.current && grokStatus?.config) {
      hasInitializedModel.current = true;
      const entry = grokStatus.config?.model?.["9router"];
      if (entry?.model) setSelectedModel(entry.model);
    }
  }, [grokStatus]);

  const checkGrokStatus = async () => {
    setCheckingGrok(true);
    try {
      const res = await fetch("/api/cli-tools/grok-settings");
      const data = await res.json();
      setGrokStatus(data);
    } catch (error) {
      setGrokStatus({ installed: false, error: error.message });
    } finally {
      setCheckingGrok(false);
    }
  };

  const getEffectiveBaseUrl = () => {
    const url = customBaseUrl || `${baseUrl}/v1`;
    return url.endsWith("/v1") ? url : `${url}/v1`;
  };

  const getDisplayUrl = () => customBaseUrl || `${baseUrl}/v1`;

  const handleApplySettings = async () => {
    setApplying(true);
    setMessage(null);
    try {
      const keyToUse = (selectedApiKey && selectedApiKey.trim())
        ? selectedApiKey
        : (!cloudEnabled ? "sk_9router" : selectedApiKey);

      const res = await fetch("/api/cli-tools/grok-settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          baseUrl: getEffectiveBaseUrl(),
          apiKey: keyToUse,
          model: selectedModel,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setMessage({ type: "success", text: "Settings applied successfully!" });
        checkGrokStatus();
      } else {
        setMessage({ type: "error", text: data.error || "Failed to apply settings" });
      }
    } catch (error) {
      setMessage({ type: "error", text: error.message });
    } finally {
      setApplying(false);
    }
  };

  const handleResetSettings = async () => {
    setRestoring(true);
    setMessage(null);
    try {
      const res = await fetch("/api/cli-tools/grok-settings", { method: "DELETE" });
      const data = await res.json();
      if (res.ok) {
        setMessage({ type: "success", text: "Settings reset successfully!" });
        setSelectedModel("");
        checkGrokStatus();
      } else {
        setMessage({ type: "error", text: data.error || "Failed to reset settings" });
      }
    } catch (error) {
      setMessage({ type: "error", text: error.message });
    } finally {
      setRestoring(false);
    }
  };

  const handleModelSelect = (model) => {
    setSelectedModel(model.value);
    setModalOpen(false);
  };

  const getManualConfigs = () => {
    const keyToUse = (selectedApiKey && selectedApiKey.trim())
      ? selectedApiKey
      : (!cloudEnabled ? "sk_9router" : "<API_KEY_FROM_DASHBOARD>");

    return [
      {
        filename: "~/.grok/config.toml",
        content: buildGrokManualConfig({
          baseUrl: getEffectiveBaseUrl(),
          apiKey: keyToUse,
          model: selectedModel,
        }),
      },
    ];
  };

  const guide = (
    <InstallGuide
      tool={tool} guide={tool.guide}
      defaultOpen
      varMap={{
        baseUrl: getEffectiveBaseUrl(),
        apiKey: selectedApiKey?.trim() || (cloudEnabled ? "<API_KEY_FROM_DASHBOARD>" : "sk_9router"),
        model: selectedModel || "provider/model-id",
      }}
    />
  );

  return (
    <Card padding="md" className="overflow-hidden">
        <div className="flex flex-col gap-4">

          {guide}

          {!checkingGrok && (
            <>
              <div className="flex flex-col gap-2">
                {tool.notes && tool.notes.length > 0 && (
                  <div className="flex flex-col gap-2 mb-2">
                    {tool.notes.map((note, idx) => (
                      <div key={idx} className={`flex items-start gap-2 p-2  text-[13px] ${
                        note.type === "info" ? "bg-w-10 text-w-70" :
                        note.type === "warning" ? "bg-warning-soft text-warning" :
 "bg-w-10 text-w-70"
                      }`}>
                        <span className="material-symbols-outlined text-[14px] mt-0.5">
                          {note.type === "info" ? "info" : note.type === "warning" ? "warning" : "help"}
                        </span>
                        <span>{note.text}</span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-[8rem_auto_1fr] sm:items-center sm:gap-2">
                  <span className="text-[13px] font-semibold text-foreground sm:text-right sm:text-sm">Select Endpoint</span>
                  <span className="material-symbols-outlined hidden text-w-70 text-[14px] sm:inline">arrow_forward</span>
                  <BaseUrlSelect
                    value={customBaseUrl || getDisplayUrl()}
                    onChange={setCustomBaseUrl}
                    requiresExternalUrl={tool.requiresExternalUrl}
                    tunnelEnabled={tunnelEnabled}
                    tunnelPublicUrl={tunnelPublicUrl}
                    tailscaleEnabled={tailscaleEnabled}
                    tailscaleUrl={tailscaleUrl}
                  />
                </div>

                {grokStatus?.config?.model?.["9router"]?.base_url && (
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-[8rem_auto_1fr_auto] sm:items-center sm:gap-2">
                    <span className="text-[13px] font-semibold text-foreground sm:text-right sm:text-sm">Current</span>
                    <span className="material-symbols-outlined hidden text-w-70 text-[14px] sm:inline">arrow_forward</span>
                    <span className="min-w-0 truncate  bg-well px-2 py-2 text-[13px] text-w-70 ">
                      {grokStatus.config.model["9router"].base_url}
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-[8rem_auto_1fr_auto] sm:items-center sm:gap-2">
                  <span className="text-[13px] font-semibold text-foreground sm:text-right sm:text-sm">API Key</span>
                  <span className="material-symbols-outlined hidden text-w-70 text-[14px] sm:inline">arrow_forward</span>
                  <ApiKeySelect value={selectedApiKey} onChange={setSelectedApiKey} apiKeys={apiKeys} cloudEnabled={cloudEnabled} />
                </div>

                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-[8rem_auto_1fr_auto] sm:items-center sm:gap-2">
                  <span className="text-[13px] font-semibold text-foreground sm:text-right sm:text-sm">Model</span>
                  <span className="material-symbols-outlined hidden text-w-70 text-[14px] sm:inline">arrow_forward</span>
                  <div className="relative w-full min-w-0">
                    <input type="text" value={selectedModel} onChange={(e) => setSelectedModel(e.target.value)} placeholder="xai/grok-4" className="w-full min-w-0 pl-2 pr-7 py-2 bg-surface  border border-border text-[13px] focus:outline-none focus:ring-1 focus:border-w-24 " />
                    {selectedModel && <button onClick={() => setSelectedModel("")} className="absolute right-1 top-1/2 -translate-y-1/2 p-0.5 text-w-70 hover:text-danger  transition-colors" title="Clear"><span className="material-symbols-outlined text-[14px]">close</span></button>}
                  </div>
                  <button onClick={() => setModalOpen(true)} disabled={!hasActiveProviders} className={`w-full sm:w-auto  border px-2 py-2 text-[13px] transition-colors  whitespace-nowrap sm:shrink-0 ${hasActiveProviders ? "bg-surface border-border text-foreground hover:border-w-16 cursor-pointer" : "opacity-50 cursor-not-allowed border-border"}`}>Select</button>
                </div>

                <div className="flex flex-col gap-1 p-3 bg-w-5 border border-w-10">
                  <p className="text-[13px] font-medium text-w-70">Usage:</p>
                  <code className="text-[13px] font-mono text-w-70">grok</code>
                  <code className="text-[13px] font-mono text-w-70">grok -m 9router</code>
                  <code className="text-[13px] font-mono text-w-70">/model 9router</code>
                </div>
              </div>

              {message && (
                <div className={`flex items-center gap-2 px-2 py-1.5  text-[13px] ${message.type === "success" ? "bg-highlight-soft text-highlight" : "bg-danger-soft text-danger"}`}>
                  <span className="material-symbols-outlined text-[14px]">{message.type === "success" ? "check_circle" : "error"}</span>
                  <span>{message.text}</span>
                </div>
              )}

              <div className="grid grid-cols-1 gap-2 sm:flex sm:items-center">
                {(
                  <Button variant="primary" size="sm" onClick={handleApplySettings} disabled={!selectedModel || (!selectedApiKey && cloudEnabled && apiKeys.length > 0)} loading={applying}>
                    <span className="material-symbols-outlined text-[14px] mr-1">save</span>Apply
                  </Button>
                )}
                {(
                  <Button variant="outline" size="sm" onClick={handleResetSettings} disabled={!grokStatus?.has9Router} loading={restoring}>
                    <span className="material-symbols-outlined text-[14px] mr-1">restore</span>Reset
                  </Button>
                )}
                <Button variant="ghost" size="sm" onClick={() => setShowManualConfigModal(true)}>
                  <span className="material-symbols-outlined text-[14px] mr-1">content_copy</span>Manual Config
                </Button>
              </div>
            </>
          )}
        </div>

      <ModelSelectModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        onSelect={handleModelSelect}
        selectedModel={selectedModel}
        activeProviders={activeProviders}
        modelAliases={modelAliases}
        title="Select Model for Grok CLI"
      />

      <ManualConfigModal
        isOpen={showManualConfigModal}
        onClose={() => setShowManualConfigModal(false)}
        title="Grok CLI - Manual Configuration"
        configs={getManualConfigs()}
      />
    </Card>
  );
}
