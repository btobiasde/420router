"use client";

import { useState, useEffect } from "react";
import { Card, Button, Skeleton } from "@/shared/components/ui";
import ModelSelectModal from "@/shared/components/ModelSelectModal";
import ManualConfigModal from "@/shared/components/ManualConfigModal";
import ProviderIcon from "@/shared/components/ProviderIcon";
import BaseUrlSelect from "./BaseUrlSelect";
import ApiKeySelect from "./ApiKeySelect";
import { matchKnownEndpoint } from "./cliEndpointMatch";
import { rememberEndpoint } from "./cliEndpointPresets";
import { getCurrentCodexProviderSettings, deriveProfileNameFromModel, readCodexRouterSettings, buildCodexConfigToml } from "./codexConfig";
import InstallGuide from "./InstallGuide";

export default function CodexToolCard({ tool, isExpanded, onToggle, baseUrl, apiKeys, activeProviders, cloudEnabled, initialStatus, tunnelEnabled, tunnelPublicUrl, tailscaleEnabled, tailscaleUrl }) {
  const [codexStatus, setCodexStatus] = useState(initialStatus || null);
  const [checkingCodex, setCheckingCodex] = useState(false);
  const [applying, setApplying] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [message, setMessage] = useState(null);
  const [selectedApiKey, setSelectedApiKey] = useState("");
  const [selectedModel, setSelectedModel] = useState("");
  const [subagentModel, setSubagentModel] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [subagentModalOpen, setSubagentModalOpen] = useState(false);
  const [modelAliases, setModelAliases] = useState({});
  const [showManualConfigModal, setShowManualConfigModal] = useState(false);
  const [customBaseUrl, setCustomBaseUrl] = useState("");
  const [profiles, setProfiles] = useState([]);
  const [aliasInput, setAliasInput] = useState("");
  const [modelInput, setModelInput] = useState("");
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [creatingProfile, setCreatingProfile] = useState(false);
  const [deletingProfile, setDeletingProfile] = useState(null);
  const [copiedCommand, setCopiedCommand] = useState("");

  useEffect(() => {
    fetchProfiles();
  }, []);

  useEffect(() => {
    if (apiKeys?.length > 0 && !selectedApiKey && !codexStatus?.config) {
      setSelectedApiKey(apiKeys[0].key);
    }
  }, [apiKeys, selectedApiKey, codexStatus?.config]);

  useEffect(() => {
    if (initialStatus) setCodexStatus(initialStatus);
  }, [initialStatus]);

  useEffect(() => {
    if (isExpanded) {
      if (!codexStatus) checkCodexStatus();
      fetchModelAliases();
      fetchProfiles();
    }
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

  const fetchProfiles = async () => {
    try {
      const res = await fetch("/api/cli-tools/codex-profiles");
      const data = await res.json();
      if (res.ok) setProfiles(data.profiles || []);
    } catch (error) {
      console.log("Error fetching codex profiles:", error);
    }
  };

  const handleModelSelectForAlias = (model) => {
    setProfileModalOpen(false);
    const selectedModelId = model?.value || model?.id;
    if (!selectedModelId) return;

    setModelInput(selectedModelId);
    const providerName = model?.provider || (selectedModelId.includes("/") ? selectedModelId.split("/")[0] : selectedModelId);
    const existingNames = profiles.map((p) => p.name);
    setAliasInput(deriveProfileNameFromModel(providerName, existingNames));
  };

  const handleAddProfileWithAlias = async () => {
    const cleanAlias = aliasInput.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
    const cleanModel = modelInput.trim();
    if (!cleanAlias || !cleanModel) return;

    setCreatingProfile(true);
    try {
      const res = await fetch("/api/cli-tools/codex-profiles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: cleanAlias,
          model: cleanModel,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setAliasInput("");
        setModelInput("");
        fetchProfiles();
      } else {
        setMessage({ type: "error", text: data.error || "Failed to add model" });
      }
    } catch (error) {
      setMessage({ type: "error", text: error.message });
    } finally {
      setCreatingProfile(false);
    }
  };

  const handleDeleteProfile = async (name) => {
    setDeletingProfile(name);
    try {
      const res = await fetch("/api/cli-tools/codex-profiles", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (res.ok) fetchProfiles();
    } catch (error) {
      console.log("Error deleting codex profile:", error);
    } finally {
      setDeletingProfile(null);
    }
  };

  const handleCopyCommand = async (cmd) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCommand(cmd);
      setTimeout(() => setCopiedCommand(""), 2000);
    } catch (e) {
      console.log("Copy failed", e);
    }
  };

  useEffect(() => {
    const config = codexStatus?.config;
    if (!config || !codexStatus?.has9Router) return;
    const { baseUrl, apiKey, model, subagentModel } = readCodexRouterSettings(config);
    if (baseUrl) setCustomBaseUrl(baseUrl);
    if (apiKey) setSelectedApiKey(apiKey);
    if (model) setSelectedModel(model);
    if (subagentModel) setSubagentModel(subagentModel);
  }, [codexStatus?.config, codexStatus?.has9Router]);

  const currentRouter = readCodexRouterSettings(codexStatus?.config);
  const currentBaseUrl = codexStatus?.has9Router ? currentRouter.baseUrl : "";

  const getConfigStatus = () => {
    if (!codexStatus?.has9Router || !currentBaseUrl) return "not_configured";
    return matchKnownEndpoint(currentBaseUrl, { tunnelPublicUrl, tailscaleUrl }) ? "configured" : "other";
  };

  const configStatus = getConfigStatus();

  const getEffectiveBaseUrl = () => {
    const url = (customBaseUrl || `${baseUrl}/v1`).replace(/\/+$/, "");
    return url.endsWith("/v1") ? url : `${url}/v1`;
  };

  const getDisplayUrl = () => customBaseUrl || `${baseUrl}/v1`;

  const checkCodexStatus = async () => {
    setCheckingCodex(true);
    try {
      const res = await fetch("/api/cli-tools/codex-settings", { cache: "no-store" });
      const data = await res.json();
      setCodexStatus(data);
    } catch (error) {
      setCodexStatus({ installed: false, error: error.message });
    } finally {
      setCheckingCodex(false);
    }
  };

  const handleApplySettings = async () => {
    setApplying(true);
    setMessage(null);
    try {
      const keyToUse = (selectedApiKey && selectedApiKey.trim())
        ? selectedApiKey
        : (!cloudEnabled ? "sk_9router" : selectedApiKey);

      const res = await fetch("/api/cli-tools/codex-settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          baseUrl: getEffectiveBaseUrl(),
          apiKey: keyToUse,
          model: selectedModel,
          subagentModel: subagentModel || selectedModel
        }),
      });
      const data = await res.json();
      if (res.ok) {
        rememberEndpoint(getEffectiveBaseUrl(), { tunnelPublicUrl, tailscaleUrl });
        setMessage({ type: "success", text: "Settings applied successfully!" });
        checkCodexStatus();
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
      const res = await fetch("/api/cli-tools/codex-settings", { method: "DELETE" });
      const data = await res.json();
      if (res.ok) {
        setMessage({ type: "success", text: "Settings reset successfully!" });
        setSelectedModel("");
        setSubagentModel("");
        checkCodexStatus();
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
    if (!subagentModel) {
      setSubagentModel(model.value);
    }
    setModalOpen(false);
  };

  const getManualConfigs = () => {
    const keyToUse = (selectedApiKey && selectedApiKey.trim())
      ? selectedApiKey
      : (!cloudEnabled ? "sk_9router" : "<API_KEY_FROM_DASHBOARD>");

    const effectiveSubagentModel = subagentModel || selectedModel;
    const configContent = buildCodexConfigToml({
      model: selectedModel || "provider/model-id",
      modelProvider: "9router",
      providerName: "9router",
      baseUrl: getEffectiveBaseUrl(),
      apiKey: keyToUse,
      subagentModel: effectiveSubagentModel,
    });

    return [
      {
        filename: "~/.codex/config.toml",
        content: configContent,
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
          {checkingCodex && !codexStatus && (
              <div className="flex flex-col gap-3">
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-2/3" />
                <Skeleton className="h-24 w-full" />
              </div>
            )}

          {guide}

          {!checkingCodex && (
            <>
              <div className="flex flex-col gap-2">
                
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
                    currentUrl={currentBaseUrl}
                  />
                </div>

                
                {codexStatus?.config && (() => {
                  return currentBaseUrl ? (
                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-[8rem_auto_1fr_auto] sm:items-center sm:gap-2">
                      <span className="text-[13px] font-semibold text-foreground sm:text-right sm:text-sm">Current</span>
                      <span className="material-symbols-outlined hidden text-w-70 text-[14px] sm:inline">arrow_forward</span>
                      <span className="min-w-0 truncate  bg-well px-2 py-2 text-[13px] text-w-70 ">
                        {currentBaseUrl}
                      </span>
                    </div>
                  ) : null;
                })()}

                
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-[8rem_auto_1fr_auto] sm:items-center sm:gap-2">
                  <span className="text-[13px] font-semibold text-foreground sm:text-right sm:text-sm">API Key</span>
                  <span className="material-symbols-outlined hidden text-w-70 text-[14px] sm:inline">arrow_forward</span>
                  <ApiKeySelect value={selectedApiKey} onChange={setSelectedApiKey} apiKeys={apiKeys} cloudEnabled={cloudEnabled} />
                </div>

                
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-[8rem_auto_1fr_auto] sm:items-center sm:gap-2">
                  <span className="text-[13px] font-semibold text-foreground sm:text-right sm:text-sm">Model</span>
                  <span className="material-symbols-outlined hidden text-w-70 text-[14px] sm:inline">arrow_forward</span>
                  <div className="relative w-full min-w-0">
                    <input type="text" value={selectedModel} onChange={(e) => setSelectedModel(e.target.value)} placeholder="provider/model-id" className="w-full min-w-0 pl-2 pr-7 py-2 bg-surface  border border-border text-[13px] focus:outline-none focus:ring-1 focus:border-w-24 " />
                    {selectedModel && <button onClick={() => setSelectedModel("")} className="absolute right-1 top-1/2 -translate-y-1/2 p-0.5 text-w-70 hover:text-danger  transition-colors" title="Clear"><span className="material-symbols-outlined text-[14px]">close</span></button>}
                  </div>
                  <button onClick={() => setModalOpen(true)} disabled={!activeProviders?.length} className={`w-full sm:w-auto  border px-2 py-2 text-[13px] transition-colors  whitespace-nowrap sm:shrink-0 ${activeProviders?.length ? "bg-surface border-border text-foreground hover:border-w-16 cursor-pointer" : "opacity-50 cursor-not-allowed border-border"}`}>Select Model</button>
                </div>

                
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-[8rem_auto_1fr_auto] sm:items-center sm:gap-2">
                  <span className="text-[13px] font-semibold text-foreground sm:text-right sm:text-sm">Subagent Model</span>
                  <span className="material-symbols-outlined hidden text-w-70 text-[14px] sm:inline">arrow_forward</span>
                  <div className="relative w-full min-w-0">
                    <input
                      type="text"
                      value={subagentModel}
                      onChange={(e) => setSubagentModel(e.target.value)}
                      placeholder={selectedModel || "provider/model-id (defaults to main model)"}
                      className="w-full min-w-0 pl-2 pr-7 py-2 bg-surface  border border-border text-[13px] focus:outline-none focus:ring-1 focus:border-w-24 "
                    />
                    {subagentModel && (
                      <button
                        onClick={() => setSubagentModel("")}
                        className="absolute right-1 top-1/2 -translate-y-1/2 p-0.5 text-w-70 hover:text-danger  transition-colors"
                        title="Clear (will use main model)"
                      >
                        <span className="material-symbols-outlined text-[14px]">close</span>
                      </button>
                    )}
                  </div>
                  <button
                    onClick={() => setSubagentModalOpen(true)}
                    disabled={!activeProviders?.length}
                    className={`w-full sm:w-auto  border px-2 py-2 text-[13px] transition-colors  whitespace-nowrap sm:shrink-0 ${activeProviders?.length ? "bg-surface border-border text-foreground hover:border-w-16 cursor-pointer" : "opacity-50 cursor-not-allowed border-border"}`}
                  >
                    Select Model
                  </button>
                </div>
              </div>

              {message && (
                <div className={`flex items-center gap-2 px-2 py-1.5  text-[13px] ${message.type === "success" ? "bg-highlight-soft text-highlight" : "bg-danger-soft text-danger"}`}>
                  <span className="material-symbols-outlined text-[14px]">{message.type === "success" ? "check_circle" : "error"}</span>
                  <span>{message.text}</span>
                </div>
              )}

              <div className="grid grid-cols-1 gap-2 sm:flex sm:items-center">
                <Button variant="primary" size="sm" onClick={handleApplySettings} disabled={(!selectedApiKey && (cloudEnabled && apiKeys.length > 0)) || !selectedModel} loading={applying}>
                  <span className="material-symbols-outlined text-[14px] mr-1">save</span>Apply
                </Button>
                <Button variant="outline" size="sm" onClick={handleResetSettings} disabled={restoring} loading={restoring}>
                  <span className="material-symbols-outlined text-[14px] mr-1">restore</span>Reset
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setShowManualConfigModal(true)}>
                  <span className="material-symbols-outlined text-[14px] mr-1">content_copy</span>Manual Config
                </Button>
              </div>

              
              <div className="mt-4 pt-4 border-t border-border flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-[13px] font-semibold text-foreground flex items-center gap-1.5">
                      <span className="material-symbols-outlined text-[16px] text-foreground">layers</span>
                      Additional Models
                    </span>
                    {profiles.length > 0 && (
                      <span className="px-1.5 py-0.2 bg-w-5 text-foreground text-[10px] font-medium ">
                        {profiles.length}
                      </span>
                    )}
                  </div>
                </div>

                
                <div className="flex flex-col gap-1.5 p-2.5 bg-well border border-border">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-[10rem_1fr_auto_auto] sm:items-center">
                    <input
                      type="text"
                      value={aliasInput}
                      onChange={(e) => setAliasInput(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ""))}
                      placeholder="Alias (e.g. claude)"
                      className="w-full min-w-0 px-2.5 py-1.5 bg-surface  border border-border text-[13px] font-mono focus:outline-none focus:ring-1 focus:border-w-24"
                      onKeyDown={(e) => e.key === "Enter" && handleAddProfileWithAlias()}
                    />
                    <div className="relative w-full min-w-0">
                      <input
                        type="text"
                        value={modelInput}
                        onChange={(e) => {
                          const val = e.target.value;
                          setModelInput(val);
                          const provider = val.includes("/") ? val.split("/")[0] : val;
                          setAliasInput(deriveProfileNameFromModel(provider, profiles.map((p) => p.name)));
                        }}
                        placeholder="provider/model-id"
                        className="w-full min-w-0 pl-2.5 pr-7 py-1.5 bg-surface  border border-border text-[13px] focus:outline-none focus:ring-1 focus:border-w-24"
                        onKeyDown={(e) => e.key === "Enter" && handleAddProfileWithAlias()}
                      />
                      {modelInput && (
                        <button
                          onClick={() => setModelInput("")}
                          className="absolute right-1 top-1/2 -translate-y-1/2 p-0.5 text-w-70 hover:text-danger  transition-colors"
                          title="Clear"
                        >
                          <span className="material-symbols-outlined text-[14px]">close</span>
                        </button>
                      )}
                    </div>
                    <button
                      onClick={() => setProfileModalOpen(true)}
                      disabled={!activeProviders?.length}
                      className={`w-full sm:w-auto  border px-2.5 py-1.5 text-[13px] transition-colors whitespace-nowrap sm:shrink-0 ${
                        activeProviders?.length
                          ? "bg-surface border-border text-foreground hover:border-w-16 cursor-pointer"
                          : "opacity-50 cursor-not-allowed border-border"
                      }`}
                    >
                      Select Model
                    </button>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={handleAddProfileWithAlias}
                      disabled={!aliasInput.trim() || !modelInput.trim() || creatingProfile}
                      loading={creatingProfile}
                      className="!h-8 whitespace-nowrap"
                    >
                      <span className="material-symbols-outlined text-[15px] mr-1">add</span>
                      Add
                    </Button>
                  </div>
                </div>

                {profiles.length === 0 ? (
                  <div className="flex flex-col items-center justify-center p-4 border border-dashed border-border text-center bg-well">
                    <span className="material-symbols-outlined text-[20px] text-w-70 mb-1 opacity-60">
                      terminal
                    </span>
                    <p className="text-[13px] text-w-70">
                      Only the main model is active. Add an alias above to configure more models for Codex CLI.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {profiles.map((p) => {
                      const providerId = p.model.includes("/") ? p.model.split("/")[0] : p.name;
                      const isCopied = copiedCommand === p.command;
                      return (
                        <div
                          key={p.name}
                          className="flex items-center justify-between gap-2 p-2.5 bg-well border border-border hover:border-w-16 transition-colors group"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="size-6 flex items-center justify-center shrink-0  bg-w-5 p-0.5">
                              <ProviderIcon providerId={providerId} size={18} fallbackText={p.name.slice(0, 2).toUpperCase()} />
                            </div>
                            <div className="min-w-0 flex flex-col">
                              <span className="font-medium text-[13px] text-foreground truncate">
                                {p.name}
                              </span>
                              <span className="text-[11px] text-w-70 truncate font-mono">
                                {p.model}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              onClick={() => handleCopyCommand(p.command)}
                              className={`flex items-center gap-1 px-2 py-1  text-[11px] font-mono border transition-colors ${
                                isCopied
                                  ? "bg-highlight-soft border-highlight-border text-highlight"
                                  : "bg-surface border-border text-w-70 hover:text-foreground hover:border-w-16 cursor-pointer"
                              }`}
                              title="Click to copy command"
                            >
                              <span className="material-symbols-outlined text-[13px]">
                                {isCopied ? "check" : "terminal"}
                              </span>
                              <span className="hidden md:inline">{p.command}</span>
                              <span className="md:hidden">copy</span>
                            </button>

                            <button
                              onClick={() => handleDeleteProfile(p.name)}
                              disabled={deletingProfile === p.name}
                              className="p-1 text-w-70 hover:text-danger opacity-0 group-hover:opacity-100 transition-opacity "
                              title="Delete model"
                            >
                              <span className="material-symbols-outlined text-[15px]">close</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

      {modalOpen && (
        <ModelSelectModal
          isOpen={modalOpen}
          onClose={() => setModalOpen(false)}
          onSelect={handleModelSelect}
          selectedModel={selectedModel}
          activeProviders={activeProviders}
          modelAliases={modelAliases}
          title="Select Model for Codex"
        />
      )}

      {subagentModalOpen && (
        <ModelSelectModal
          isOpen={subagentModalOpen}
          onClose={() => setSubagentModalOpen(false)}
          onSelect={(model) => { setSubagentModel(model.value); setSubagentModalOpen(false); }}
          selectedModel={subagentModel}
          activeProviders={activeProviders}
          modelAliases={modelAliases}
          title="Select Subagent Model for Codex"
        />
      )}

      {profileModalOpen && (
        <ModelSelectModal
          isOpen={profileModalOpen}
          onClose={() => setProfileModalOpen(false)}
          onSelect={handleModelSelectForAlias}
          selectedModel={modelInput}
          activeProviders={activeProviders}
          modelAliases={modelAliases}
          title="Select Model for Codex CLI"
        />
      )}

      <ManualConfigModal
        isOpen={showManualConfigModal}
        onClose={() => setShowManualConfigModal(false)}
        title="Codex CLI - Manual Configuration"
        configs={getManualConfigs()}
      />
    </Card>
  );
}
