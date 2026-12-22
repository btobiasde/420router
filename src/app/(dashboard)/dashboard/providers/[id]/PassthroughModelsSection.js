"use client";

import { useState } from "react";
import PropTypes from "prop-types";
import { Button, Input } from "@/shared/components/ui";
import { getProviderCustomModelRows } from "@/shared/utils/providerCustomModels";
import { useNotificationStore } from "@/store/notificationStore";

function PassthroughModelRow({ modelId, fullModel, copied, onCopy, onDeleteAlias, onTest, testStatus, isTesting }) {
  const tone = testStatus === "ok" ? "text-highlight" : testStatus === "error" ? "text-danger" : "text-icon";

  return (
    <div className="flex items-center gap-3 border-b border-w-5 px-1 py-2.5 last:border-b-0">
      <span className={`material-symbols-outlined text-[16px] ${tone}`}>
        {testStatus === "ok" ? "check_circle" : testStatus === "error" ? "cancel" : "smart_toy"}
      </span>

      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium text-foreground">{modelId}</p>

        <div className="mt-1 flex items-center gap-1">
          <code className="truncate font-mono text-[12px] text-w-70">{fullModel}</code>
          <Button
            size="xs"
            variant="ghost"
            icon={copied === `model-${modelId}` ? "check" : "content_copy"}
            onClick={() => onCopy(fullModel, `model-${modelId}`)}
            title={copied === `model-${modelId}` ? "Copied" : "Copy"}
            aria-label="Copy model ID"
          />
          {onTest && (
            <Button
              size="xs"
              variant="ghost"
              icon="science"
              loading={isTesting}
              onClick={onTest}
              disabled={isTesting}
              title={isTesting ? "Testing..." : "Test"}
              aria-label={isTesting ? "Testing model" : "Test model"}
            />
          )}
        </div>
      </div>

      <Button
        size="xs"
        variant="danger"
        icon="delete"
        onClick={onDeleteAlias}
        title="Remove model"
        aria-label="Remove model"
      />
    </div>
  );
}

PassthroughModelRow.propTypes = {
  modelId: PropTypes.string.isRequired,
  fullModel: PropTypes.string.isRequired,
  copied: PropTypes.string,
  onCopy: PropTypes.func.isRequired,
  onDeleteAlias: PropTypes.func.isRequired,
  onTest: PropTypes.func,
  testStatus: PropTypes.oneOf(["ok", "error"]),
  isTesting: PropTypes.bool,
};

export default function PassthroughModelsSection({ providerAlias, modelAliases, customModels, copied, onCopy, onDeleteAlias, onAddCustomModel, onDeleteCustomModel }) {
  const [newModel, setNewModel] = useState("");
  const [adding, setAdding] = useState(false);
  const notify = useNotificationStore();

  const allModels = getProviderCustomModelRows({
    customModels,
    modelAliases,
    providerAlias,
    type: "llm",
  });

  const handleAdd = async () => {
    if (!newModel.trim() || adding) return;
    const modelId = newModel.trim();

    if (allModels.some((model) => model.id === modelId)) {
      notify.error("Model already exists for this provider.");
      return;
    }

    setAdding(true);
    try {
      await onAddCustomModel(modelId);
      setNewModel("");
    } catch (error) {
      console.error("Error adding model:", error);
      notify.error("Failed to add model");
    } finally {
      setAdding(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <p className="text-[13px] text-muted">
        OpenRouter supports any model. Add models and create aliases for quick access.
      </p>

      <div className="flex flex-wrap items-end gap-2">
        <Input
          id="new-model-input"
          label="Model ID (from OpenRouter)"
          value={newModel}
          onChange={(e) => setNewModel(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && handleAdd()}
          placeholder="anthropic/claude-3-opus"
          inputClassName="font-mono"
          className="min-w-[240px] flex-1"
        />
        <Button size="md" icon="add" onClick={handleAdd} disabled={!newModel.trim() || adding} loading={adding}>
          {adding ? "Adding..." : "Add"}
        </Button>
      </div>

      {allModels.length > 0 && (
        <div className="border border-w-10 bg-surface-2/40 px-3">
          {allModels.map(({ id, fullModel, alias, source }) => (
            <PassthroughModelRow
              key={`${source}-${fullModel}`}
              modelId={id}
              fullModel={fullModel}
              copied={copied}
              onCopy={onCopy}
              onDeleteAlias={() => source === "custom" ? onDeleteCustomModel(id) : onDeleteAlias(alias)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

PassthroughModelsSection.propTypes = {
  providerAlias: PropTypes.string.isRequired,
  modelAliases: PropTypes.object.isRequired,
  customModels: PropTypes.arrayOf(PropTypes.object),
  copied: PropTypes.string,
  onCopy: PropTypes.func.isRequired,
  onDeleteAlias: PropTypes.func.isRequired,
  onAddCustomModel: PropTypes.func.isRequired,
  onDeleteCustomModel: PropTypes.func.isRequired,
};
