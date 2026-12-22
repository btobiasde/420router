"use client";

import { applyQoderModelNames } from "@/shared/utils/providerCustomModels";

import { useState, useCallback, useEffect } from "react";
import PropTypes from "prop-types";
import { Card, Button, Modal, Input, Badge, EmptyState } from "@/shared/components/ui";
import { getModelsByProviderId, getModelKind } from "@/shared/constants/models";
import { getProviderAlias } from "@/shared/constants/providers";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";

export function ModelRow({ model, fullModel, copied, onCopy, testStatus, isCustom, isFree, onDeleteAlias, onTest, isTesting }) {
  const icon = testStatus === "ok" ? "check_circle" : testStatus === "error" ? "cancel" : "smart_toy";
  const tone = testStatus === "ok" ? "text-highlight" : testStatus === "error" ? "text-danger" : "text-icon";

  return (
    <tr>
      <td className="w-8 pr-0">
        <span className={`material-symbols-outlined text-[16px] ${tone}`}>{icon}</span>
      </td>
      <td>
        <code className="font-mono text-[12px] text-w-70 break-all">{fullModel}</code>
        {model.name && <p className="mt-0.5 text-[11px] text-muted">{model.name}</p>}
      </td>
      <td className="w-20">
        {isFree && (
          <Badge variant="highlight" size="sm">
            Free
          </Badge>
        )}
      </td>
      <td className="w-28">
        <div className="flex items-center justify-end gap-0.5">
          {onTest && (
            <Button
              size="xs"
              variant="ghost"
              icon="science"
              loading={isTesting}
              onClick={onTest}
              disabled={isTesting}
              title={isTesting ? "Testing..." : "Test"}
              aria-label={isTesting ? "Testing..." : "Test model"}
            />
          )}
          <Button
            size="xs"
            variant="ghost"
            icon={copied === `model-${model.id}` ? "check" : "content_copy"}
            onClick={() => onCopy(fullModel, `model-${model.id}`)}
            title={copied === `model-${model.id}` ? "Copied" : "Copy"}
            aria-label="Copy model ID"
          />
          {isCustom && (
            <Button
              size="xs"
              variant="danger"
              icon="close"
              onClick={onDeleteAlias}
              title="Remove custom model"
              aria-label="Remove custom model"
            />
          )}
        </div>
      </td>
    </tr>
  );
}

ModelRow.propTypes = {
  model: PropTypes.shape({ id: PropTypes.string.isRequired }).isRequired,
  fullModel: PropTypes.string.isRequired,
  copied: PropTypes.string,
  onCopy: PropTypes.func.isRequired,
  testStatus: PropTypes.oneOf(["ok", "error"]),
  isCustom: PropTypes.bool,
  isFree: PropTypes.bool,
  onDeleteAlias: PropTypes.func,
  onTest: PropTypes.func,
  isTesting: PropTypes.bool,
};

function AddCustomModelModal({ isOpen, onSave, onClose }) {
  const [modelId, setModelId] = useState("");

  const handleSave = () => {
    if (!modelId.trim()) return;
    onSave(modelId.trim());
    setModelId("");
  };

  return (
    <Modal
      isOpen={isOpen}
      title="Add Custom Model"
      onClose={onClose}
      size="sm"
      footer={
        <>
          <Button onClick={onClose} variant="ghost">Cancel</Button>
          <Button onClick={handleSave} disabled={!modelId.trim()}>Add</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Input
          label="Model ID"
          value={modelId}
          onChange={(e) => setModelId(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && handleSave()}
          placeholder="e.g. tts-1-hd"
          inputClassName="font-mono"
          autoFocus
        />
      </div>
    </Modal>
  );
}

AddCustomModelModal.propTypes = {
  isOpen: PropTypes.bool.isRequired,
  onSave: PropTypes.func.isRequired,
  onClose: PropTypes.func.isRequired,
};

export default function ModelsCard({ providerId, kindFilter, providerAliasOverride }) {
  const { copied, copy } = useCopyToClipboard();
  const [modelAliases, setModelAliases] = useState({});
  const [customModels, setCustomModels] = useState([]);
  const [modelTestResults, setModelTestResults] = useState({});
  const [testingModelId, setTestingModelId] = useState(null);
  const [testError, setTestError] = useState("");
  const [showAddCustomModel, setShowAddCustomModel] = useState(false);

  const providerAlias = providerAliasOverride || getProviderAlias(providerId);
  const effectiveType = kindFilter || "llm";

  const fetchData = useCallback(async () => {
    try {
      const [aliasRes, customRes] = await Promise.all([
        fetch("/api/models/alias"),
        fetch("/api/models/custom", { cache: "no-store" }),
      ]);
      const aliasData = await aliasRes.json();
      const customData = await customRes.json();
      if (aliasRes.ok) setModelAliases(aliasData.aliases || {});
      if (customRes.ok) setCustomModels(customData.models || []);
    } catch (e) { console.error("ModelsCard fetch error:", e); }
  }, []);

  useEffect(() => { fetchData(); }, [fetchData]);

  const handleSetAlias = async (modelId, alias) => {
    const fullModel = `${providerAlias}/${modelId}`;
    try {
      const res = await fetch("/api/models/alias", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: fullModel, alias }),
      });
      if (res.ok) await fetchData();
    } catch (e) { console.error("set alias error:", e); }
  };

  const handleDeleteAlias = async (alias) => {
    try {
      const res = await fetch(`/api/models/alias?alias=${encodeURIComponent(alias)}`, { method: "DELETE" });
      if (res.ok) await fetchData();
    } catch (e) { console.error("delete alias error:", e); }
  };

  const handleAddCustomModel = async (modelId) => {
    try {
      const res = await fetch("/api/models/custom", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerAlias, id: modelId, type: effectiveType }),
      });
      if (res.ok) {
        await fetchData();
        window.dispatchEvent(new CustomEvent("customModelChanged"));
      }
    } catch (e) { console.error("add custom model error:", e); }
  };

  const handleDeleteCustomModel = async (modelId) => {
    try {
      const params = new URLSearchParams({ providerAlias, id: modelId, type: effectiveType });
      const res = await fetch(`/api/models/custom?${params}`, { method: "DELETE" });
      if (res.ok) {
        await fetchData();
        window.dispatchEvent(new CustomEvent("customModelChanged"));
      }
    } catch (e) { console.error("delete custom model error:", e); }
  };

  const handleTestModel = async (modelId) => {
    if (testingModelId) return;
    setTestingModelId(modelId);
    try {
      const res = await fetch("/api/models/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: `${providerAlias}/${modelId}`, kind: kindFilter }),
      });
      const data = await res.json();
      setModelTestResults((prev) => ({ ...prev, [modelId]: data.ok ? "ok" : "error" }));
      setTestError(data.ok ? "" : (data.error || "Model not reachable"));
    } catch {
      setModelTestResults((prev) => ({ ...prev, [modelId]: "error" }));
      setTestError("Network error");
    } finally { setTestingModelId(null); }
  };

  const allBuiltIn = getModelsByProviderId(providerId);
  const builtInModels = kindFilter
    ? allBuiltIn.filter((m) => {
        if (m.kinds) return m.kinds.includes(kindFilter);
        return getModelKind(m, "llm") === kindFilter;
      })
    : allBuiltIn;

  const myCustomModels = customModels.filter(
    (m) => m.providerAlias === providerAlias
      && getModelKind(m, "llm") === effectiveType
      && !builtInModels.some((b) => b.id === m.id)
  );

  const displayModels = applyQoderModelNames(builtInModels, customModels, providerAlias);
  const hasModels = displayModels.length > 0 || myCustomModels.length > 0;

  return (
    <>
      <Card
        title={`MODELS${kindFilter ? ` ${kindFilter.toUpperCase()}` : ""}`}
        padding="none"
        action={
          <Button size="xs" variant="secondary" icon="add" onClick={() => setShowAddCustomModel(true)}>
            Add Model
          </Button>
        }
      >
        {testError && <p className="border-b border-w-8 px-4 py-2 text-[12px] text-danger break-words">{testError}</p>}
        {!hasModels ? (
          <div className="p-4">
            <EmptyState
              icon="smart_toy"
              title="No models"
              description="Add a custom model to make it available for this provider."
              actionLabel="Add Model"
              onAction={() => setShowAddCustomModel(true)}
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="ui-table">
              <thead>
                <tr>
                  <th aria-label="Status" />
                  <th>Model</th>
                  <th>Type</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {displayModels.map((model) => {
                  const fullModel = `${providerAlias}/${model.id}`;
                  const existingAlias = Object.entries(modelAliases).find(([, m]) => m === fullModel)?.[0];
                  return (
                    <ModelRow
                      key={model.id}
                      model={model}
                      fullModel={fullModel}
                      alias={existingAlias}
                      copied={copied}
                      onCopy={copy}
                      onSetAlias={(alias) => handleSetAlias(model.id, alias)}
                      onDeleteAlias={() => handleDeleteAlias(existingAlias)}
                      testStatus={modelTestResults[model.id]}
                      onTest={() => handleTestModel(model.id)}
                      isTesting={testingModelId === model.id}
                      isFree={model.isFree}
                    />
                  );
                })}

                {myCustomModels.map((model) => (
                  <ModelRow
                    key={`${model.id}-${model.type}`}
                    model={{ id: model.id, name: model.name }}
                    fullModel={`${providerAlias}/${model.id}`}
                    copied={copied}
                    onCopy={copy}
                    onSetAlias={() => {}}
                    onDeleteAlias={() => handleDeleteCustomModel(model.id)}
                    testStatus={modelTestResults[model.id]}
                    onTest={() => handleTestModel(model.id)}
                    isTesting={testingModelId === model.id}
                    isCustom
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <AddCustomModelModal
        isOpen={showAddCustomModel}
        onSave={async (modelId) => {
          await handleAddCustomModel(modelId);
          setShowAddCustomModel(false);
        }}
        onClose={() => setShowAddCustomModel(false)}
      />
    </>
  );
}

ModelsCard.propTypes = {
  providerId: PropTypes.string.isRequired,
  kindFilter: PropTypes.string,
  providerAliasOverride: PropTypes.string,
};
