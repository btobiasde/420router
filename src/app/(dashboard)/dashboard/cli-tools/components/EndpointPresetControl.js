"use client";

import { useEffect, useMemo, useState } from "react";
import Select from "@/shared/components/Select";
import Modal from "@/shared/components/Modal";
import Button from "@/shared/components/Button";
import Input from "@/shared/components/Input";

const STORAGE_KEY = "9router.cliToolEndpointPresets";

function maskApiKey(apiKey) {
  if (!apiKey) return "No API key";
  if (apiKey.length <= 12) return `${apiKey.slice(0, 4)}...`;
  return `${apiKey.slice(0, 8)}...${apiKey.slice(-4)}`;
}

function normalizePresets(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((preset) => preset?.name && preset?.baseUrl && preset?.apiKey);
}

function readPresets() {
  if (typeof window === "undefined") return [];
  try {
    return normalizePresets(JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "[]"));
  } catch {
    return [];
  }
}

function writePresets(presets) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(normalizePresets(presets)));
}

export default function EndpointPresetControl({
  baseUrl,
  apiKey,
  onBaseUrlChange,
  onApiKeyChange,
}) {
  const [presets, setPresets] = useState([]);
  const [selectedName, setSelectedName] = useState("");
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState("");

  useEffect(() => {
    setPresets(readPresets());
  }, []);

  const selectedPreset = useMemo(
    () => presets.find((preset) => preset.name === selectedName) || null,
    [presets, selectedName]
  );

  const handleSelect = (name) => {
    setSelectedName(name);
    const preset = presets.find((item) => item.name === name);
    if (!preset) return;
    onBaseUrlChange(preset.baseUrl);
    onApiKeyChange(preset.apiKey);
  };

  const openSaveDialog = () => {
    const trimmedBaseUrl = (baseUrl || "").trim();
    const trimmedApiKey = (apiKey || "").trim();
    if (!trimmedBaseUrl || !trimmedApiKey) return;

    let defaultName = selectedPreset?.name || trimmedBaseUrl;
    try {
      defaultName = selectedPreset?.name || new URL(trimmedBaseUrl).host;
    } catch {
      defaultName = selectedPreset?.name || trimmedBaseUrl;
    }
    setSaveName(defaultName);
    setSaveOpen(true);
  };

  const handleSave = () => {
    const trimmedBaseUrl = (baseUrl || "").trim();
    const trimmedApiKey = (apiKey || "").trim();
    const name = saveName.trim();
    if (!trimmedBaseUrl || !trimmedApiKey || !name) return;

    const nextPreset = { name, baseUrl: trimmedBaseUrl, apiKey: trimmedApiKey };
    const nextPresets = [
      ...presets.filter((preset) => preset.name !== nextPreset.name),
      nextPreset,
    ].sort((a, b) => a.name.localeCompare(b.name));

    setPresets(nextPresets);
    setSelectedName(nextPreset.name);
    writePresets(nextPresets);
    setSaveOpen(false);
  };

  const handleDelete = () => {
    if (!selectedPreset) return;
    const nextPresets = presets.filter((preset) => preset.name !== selectedPreset.name);
    setPresets(nextPresets);
    setSelectedName("");
    writePresets(nextPresets);
  };

  return (
    <div className="flex items-center gap-2">
      <span className="w-32 shrink-0 text-sm font-semibold text-foreground text-right">Preset</span>
      <span className="material-symbols-outlined text-w-70 text-[14px]">arrow_forward</span>
      <Select
        aria-label="Endpoint preset"
        value={selectedName}
        onChange={(event) => handleSelect(event.target.value)}
        placeholder="Manual / current endpoint"
        options={presets.map((preset) => ({
          value: preset.name,
          label: `${preset.name} - ${preset.baseUrl} (${maskApiKey(preset.apiKey)})`,
        }))}
        className="flex-1"
      />
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={openSaveDialog}
        disabled={!baseUrl || !apiKey}
        className="shrink-0"
      >
        Save
      </Button>
      {selectedPreset && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          icon="delete"
          aria-label="Delete selected preset"
          onClick={handleDelete}
          className="shrink-0 px-2 text-w-70 hover:text-danger"
        />
      )}
      <Modal
        isOpen={saveOpen}
        onClose={() => setSaveOpen(false)}
        title="Save preset"
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setSaveOpen(false)}>Cancel</Button>
            <Button variant="primary" onClick={handleSave} disabled={!saveName.trim()}>Save</Button>
          </>
        }
      >
        <Input
          label="Preset name"
          value={saveName}
          onChange={(e) => setSaveName(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && saveName.trim()) handleSave(); }}
          placeholder="e.g. Home server"
          autoFocus
        />
      </Modal>
    </div>
  );
}
