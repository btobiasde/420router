"use client";

import { useState } from "react";
import { Card } from "@/shared/components/ui";
import ModelSelectModal from "@/shared/components/ModelSelectModal";
import { getProviderIconSrc, markProviderIconMissing } from "@/shared/utils/providerIcon";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";
import Image from "next/image";
import ApiKeySelect from "./ApiKeySelect";
import { isPublicHttpUrl } from "./cliEndpointMatch";

export default function DefaultToolCard({ toolId, tool, isExpanded, onToggle, baseUrl, apiKeys, activeProviders = [], cloudEnabled = false, tunnelEnabled = false }) {
  const [copiedField, setCopiedField] = useState(null);
  const [showModelModal, setShowModelModal] = useState(false);
  const [modelValue, setModelValue] = useState("");
  
  const [selectedApiKey, setSelectedApiKey] = useState(() => 
    apiKeys?.length > 0 ? apiKeys[0].key : ""
  );

  const replaceVars = (text) => {
    const keyToUse = (selectedApiKey && selectedApiKey.trim()) 
      ? selectedApiKey 
      : (!cloudEnabled ? "sk_9router" : "your-api-key");
    
    const hostedBaseUrl = baseUrl && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(baseUrl) ? baseUrl : "";
    const normalizedBaseUrl = hostedBaseUrl || (typeof window !== "undefined" && window.location.origin ? window.location.origin : "http://localhost:20128");
    const baseUrlWithV1 = normalizedBaseUrl.endsWith("/v1") 
      ? normalizedBaseUrl 
      : `${normalizedBaseUrl}/v1`;
    
    return text
      .replaceAll("{{baseUrl}}", baseUrlWithV1)
      .replace(/\{\{apiKey\}\}/g, keyToUse)
      .replace(/\{\{model\}\}/g, modelValue || "provider/model-id")
      .replace(/\{\{guideBaseUrl\}\}/g, normalizedBaseUrl.replace(/\/+$/, ""));
  };

  const { copy: copyToClipboard } = useCopyToClipboard();

  const handleCopy = async (text, field) => {
    await copyToClipboard(replaceVars(text), `toolcard-${field}`);
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 2000);
  };

  const handleSelectModel = (model) => {
    setModelValue(model.value);
  };

  const hasActiveProviders = activeProviders.length > 0;

  const renderApiKeySelector = () => (
    <div className="mt-2 flex flex-col sm:flex-row sm:items-center gap-2">
      <ApiKeySelect value={selectedApiKey} onChange={setSelectedApiKey} apiKeys={apiKeys} cloudEnabled={cloudEnabled} className="flex-1" />
    </div>
  );

  const renderModelSelector = () => {
    return (
      <div className="mt-2 flex flex-col sm:flex-row sm:items-center gap-2">
        <input
          type="text"
          value={modelValue}
          onChange={(e) => setModelValue(e.target.value)}
          placeholder="provider/model-id"
          className="w-full sm:w-auto flex-1 px-3 py-2 bg-well text-sm border border-border focus:outline-none focus:ring-1 focus:border-w-24"
        />
        <button
          onClick={() => setShowModelModal(true)}
          disabled={!hasActiveProviders}
          className={`shrink-0 px-3 py-2 border text-sm transition-colors ${
            hasActiveProviders
              ? "bg-well border-border text-foreground hover:border-w-16 cursor-pointer"
              : "opacity-50 cursor-not-allowed border-border"
          }`}
        >
          Select Model
        </button>
        {modelValue && (
          <>
            <button
              onClick={() => handleCopy(modelValue, "model")}
              className="shrink-0 px-3 py-2 bg-well hover:bg-w-5 border border-border transition-colors"
            >
              <span className="material-symbols-outlined text-lg">
                {copiedField === "model" ? "check" : "content_copy"}
              </span>
            </button>
            <button
              onClick={() => setModelValue("")}
              className="p-2 text-w-70 hover:text-danger  transition-colors"
              title="Clear"
            >
              <span className="material-symbols-outlined text-lg">close</span>
            </button>
          </>
        )}
      </div>
    );
  };

  const renderNotes = () => {
    if (!tool.notes || tool.notes.length === 0) return null;
    
    return (
      <div className="flex flex-col gap-2 mb-4">
        {tool.notes.map((note, index) => {
          if (note.type === "cloudCheck" && (cloudEnabled || tunnelEnabled || isPublicHttpUrl(baseUrl))) return null;
          
          const isWarning = note.type === "warning";
          const isError = note.type === "cloudCheck" && !cloudEnabled && !tunnelEnabled;
          
          let bgClass = "bg-w-10 border-w-10";
          let textClass = "text-w-70";
          let iconClass = "text-w-70";
          let icon = "info";
          
          if (isWarning) {
            bgClass = "bg-warning-soft border-warning/30";
            textClass = "text-warning";
            iconClass = "text-warning";
            icon = "warning";
          } else if (isError) {
            bgClass = "bg-danger-soft border-danger/30";
            textClass = "text-danger";
            iconClass = "text-danger";
            icon = "error";
          }
          
          return (
            <div key={index} className={`flex items-start gap-3 p-3 border ${bgClass}`}>
              <span className={`material-symbols-outlined text-lg ${iconClass}`}>{icon}</span>
              <p className={`text-sm ${textClass}`}>{replaceVars(note.text)}</p>
            </div>
          );
        })}
      </div>
    );
  };

  const canShowGuide = () => {
    if (tool.requiresExternalUrl && !cloudEnabled && !tunnelEnabled && !isPublicHttpUrl(baseUrl)) return false;
    if (tool.requiresCloud && !cloudEnabled) return false;
    return true;
  };

  const guideData = tool.guide || tool;
  const guideSteps = guideData.steps || tool.guideSteps;
  const guideCodeBlock = guideData.codeBlock || tool.codeBlock;

  const renderGuideSteps = () => {
    if (!guideSteps?.length) return null;

    return (
      <div className="flex flex-col gap-4">
        {renderNotes()}
        {canShowGuide() && guideSteps.map((item) => (
          <div key={item.step} className="flex items-start gap-4">
            <div 
              className="size-8  flex items-center justify-center shrink-0 text-sm font-semibold text-accent-foreground"
              style={{ backgroundColor: tool.color }}
            >
              {item.step}
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-medium text-foreground">{item.title}</p>
              {item.desc && <p className="text-sm text-w-70 mt-0.5">{item.desc}</p>}
              {item.type === "apiKeySelector" && renderApiKeySelector()}
              {item.type === "modelSelector" && renderModelSelector()}
              {[...(item.values || (item.value ? [item.value] : []))].map((value, valueIndex) => {
                const copyId = `${item.step}-${item.title}-${valueIndex}`;
                return (
                  <div key={valueIndex} className="mt-2 flex flex-col sm:flex-row sm:items-center gap-2">
                    <code className="w-full sm:w-auto flex-1 px-3 py-2 bg-well text-sm font-mono border border-border overflow-x-auto whitespace-pre">
                      {replaceVars(value)}
                    </code>
                    <button
                      onClick={() => handleCopy(value, copyId)}
                      className="shrink-0 px-3 py-2 bg-well hover:bg-w-5 border border-border transition-colors"
                    >
                      <span className="material-symbols-outlined text-lg">
                        {copiedField === copyId ? "check" : "content_copy"}
                      </span>
                    </button>
                  </div>
                );
              })}
              {item.list?.length > 0 && (
                <ul className="mt-1.5 flex flex-col gap-1 list-disc pl-5">
                  {item.list.map((line, lineIndex) => (
                    <li key={lineIndex} className="text-sm text-w-70">{replaceVars(line)}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        ))}

        {canShowGuide() && guideCodeBlock && (
          <div className="mt-2">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[13px] text-w-70 uppercase tracking-wide">{guideCodeBlock.language}</span>
              <button
                onClick={() => handleCopy(guideCodeBlock.code, "codeblock")}
                className="flex items-center gap-1 px-2 py-1 text-[13px] bg-well hover:bg-w-5  border border-border transition-colors"
              >
                <span className="material-symbols-outlined text-sm">
                  {copiedField === "codeblock" ? "check" : "content_copy"}
                </span>
                {copiedField === "codeblock" ? "Copied!" : "Copy"}
              </button>
            </div>
            <pre className="p-4 bg-well border border-border overflow-x-auto">
              <code className="text-sm font-mono whitespace-pre">{replaceVars(guideCodeBlock.code)}</code>
            </pre>
          </div>
        )}
      </div>
    );
  };

  const renderIcon = () => {
    if (tool.image) {
      return (
        <Image
          src={tool.image}
          alt={tool.name}
          width={32}
          height={32}
          className="size-8 object-contain"
          sizes="32px"
          onError={(e) => { e.target.style.display = "none"; }}
        loading="lazy"
        decoding="async"
        />
      );
    }
    if (tool.icon) {
      return <span className="material-symbols-outlined text-xl" style={{ color: tool.color }}>{tool.icon}</span>;
    }
    const iconSrc = getProviderIconSrc(toolId);
    if (!iconSrc) {
      return <span className="text-[13px] font-bold" style={{ color: tool.color }}>{(toolId || "?").slice(0, 2).toUpperCase()}</span>;
    }
    return (
      <Image
        src={iconSrc}
        alt={tool.name}
        width={32}
        height={32}
        className="size-8 object-contain"
        sizes="32px"
        onError={(e) => {
          markProviderIconMissing(toolId);
          e.target.style.display = "none";
        }}
      loading="lazy"
      decoding="async"
      />
    );
  };

  return (
    <Card padding="md" className="overflow-hidden overflow-x-hidden">
        <div className="flex flex-col gap-4">
          {renderGuideSteps()}
        </div>

      {showModelModal && (
        <ModelSelectModal
          isOpen={showModelModal}
          onClose={() => setShowModelModal(false)}
          onSelect={handleSelectModel}
          selectedModel={modelValue}
          activeProviders={activeProviders}
          title="Select Model"
        />
      )}
    </Card>
  );
}

