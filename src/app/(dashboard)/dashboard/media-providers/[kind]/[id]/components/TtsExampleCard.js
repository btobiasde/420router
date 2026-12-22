"use client";

import { useState, useEffect } from "react";
import { Card, Modal, Button, Select, Skeleton } from "@/shared/components/ui";
import { AI_PROVIDERS, getProviderAlias } from "@/shared/constants/providers";
import { getModelsByProviderId, getModelKind } from "@/shared/constants/models";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";
import { TTS_PROVIDER_CONFIG } from "@/shared/constants/ttsProviders";
import { getTtsVoicesForModel } from "open-sse/config/ttsModels.js";
import { GOOGLE_TTS_LANGUAGES } from "open-sse/config/googleTtsLanguages.js";
import { Row, FIELD_INPUT, FIELD_INPUT_MONO, CODE_BLOCK, SECTION_LABEL } from "./exampleShared";

const DEFAULT_TTS_RESPONSE_EXAMPLE = `// Audio will appear here after running.
// Example JSON response (response_format=json):
{
  "format": "mp3",
  "audio": "//NExAANaAIIAUAAANNNNNNNN..." // base64 encoded MP3
}`;

function pcmToWavBlob(pcmArrayBuffer, sampleRate = 24000, numChannels = 1) {
  const bytesPerSample = 2; // 16-bit
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = pcmArrayBuffer.byteLength;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  function writeString(offset, string) {
    for (let i = 0; i < string.length; i++) {
      view.setUint8(offset + i, string.charCodeAt(i));
    }
  }

  writeString(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // 16-bit
  writeString(36, "data");
  view.setUint32(40, dataSize, true);

  new Uint8Array(buffer, 44).set(new Uint8Array(pcmArrayBuffer));
  return new Blob([buffer], { type: "audio/wav" });
}

export function TtsExampleCard({ providerId }) {
  const providerAlias = getProviderAlias(providerId);
  const config = TTS_PROVIDER_CONFIG[providerId] || TTS_PROVIDER_CONFIG["edge-tts"];
  const formatOptions = config.formatOptions || [
    { value: "mp3", label: "MP3 (Binary)" },
    { value: "json", label: "JSON (Base64)" },
  ];

  // Voice state
  const [selectedVoice, setSelectedVoice]     = useState(config.defaultVoiceId || "");
  const [selectedVoiceName, setSelectedVoiceName] = useState("");
  const [voiceId, setVoiceId]               = useState(config.defaultVoiceId || ""); // editable voice id (elevenlabs/config providers)
  // Voices shown below Voice row after language selected
  const [countryVoices, setCountryVoices]     = useState([]);
  const [selectedLang, setSelectedLang]       = useState("");
  const [selectedModel, setSelectedModel]     = useState(() => {
    const cfgModels = AI_PROVIDERS[providerId]?.ttsConfig?.models;
    if (cfgModels?.length) return cfgModels[0].id;
    if (config.hasModelSelector && config.modelKey) {
      const models = getModelsByProviderId(config.modelKey);
      return models?.[0]?.id || "";
    }
    return "";
  });

  // Form state
  const [input, setInput]               = useState("Hello, this is a text to speech test.");
  const [style, setStyle]               = useState(""); // style/voice instructions (e.g. MiMo voicedesign)
  const [apiKey, setApiKey]             = useState("");
  const [useTunnel, setUseTunnel]       = useState(false);
  const [localEndpoint, setLocalEndpoint]   = useState("");
  const [tunnelEndpoint, setTunnelEndpoint] = useState("");
  const [responseFormat, setResponseFormat] = useState(() => config.defaultFormat || config.formatOptions?.[0]?.value || "mp3");
  const [audioUrl, setAudioUrl]         = useState("");
  const [downloadUrl, setDownloadUrl]   = useState("");
  const [jsonResponse, setJsonResponse] = useState(null); // Store JSON response
  const [running, setRunning]           = useState(false);
  const [error, setError]               = useState("");
  const [latency, setLatency]           = useState(null);
  const { copied: copiedCurl, copy: copyCurl } = useCopyToClipboard();

  // Country picker modal state
  const [modalOpen, setModalOpen]           = useState(false);
  const [languages, setLanguages]           = useState([]);
  const [modalLoading, setModalLoading]     = useState(false);
  const [modalSearch, setModalSearch]       = useState("");
  const [modalError, setModalError]         = useState("");
  const [byLang, setByLang]                 = useState({});
  // Language hint (e.g. Gemini/MiMo): guides the spoken language without affecting voice selection
  const [languageHint, setLanguageHint]     = useState("");
  // Number of stored provider connections (shown when no dashboard API key)
  const [connectionCount, setConnectionCount] = useState(0);

  useEffect(() => {
    setLocalEndpoint(window.location.origin);
    fetch("/api/keys")
      .then((r) => r.json())
      .then((d) => { setApiKey((d.keys || []).find((k) => k.isActive !== false)?.key || ""); })
      .catch(() => {});
    fetch("/api/providers", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => { setConnectionCount((d.connections || []).filter((c) => c.provider === providerId && c.isActive !== false).length); })
      .catch(() => {});
    fetch("/api/tunnel/status")
      .then((r) => r.json())
      .then((d) => { if (d.publicUrl) setTunnelEndpoint(d.publicUrl); })
      .catch(() => {});

    // Re-initialize model and voice state when providerId changes
    const initialModel = (() => {
      const cfgModels = AI_PROVIDERS[providerId]?.ttsConfig?.models;
      if (cfgModels?.length) return cfgModels[0].id;
      if (config.hasModelSelector && config.modelKey) {
        const models = getModelsByProviderId(config.modelKey);
        return models?.[0]?.id || "";
      }
      return "";
    })();
    setSelectedModel(initialModel);
    setVoiceId(config.defaultVoiceId || "");
    setSelectedVoice(config.defaultVoiceId || "");
    setSelectedVoiceName("");
    setCountryVoices([]);
    setSelectedLang("");
    setResponseFormat(config.defaultFormat || config.formatOptions?.[0]?.value || "mp3");
    setAudioUrl("");
    setDownloadUrl("");

    // Pre-select default voice based on provider config
    if (config.voiceSource === "hardcoded") {
      const defaultModel = initialModel;
      // Use per-model voices if available, else flat list
      const voices = (config.voicesPerModel && defaultModel)
        ? (getTtsVoicesForModel(providerId, defaultModel) || [])
        : getModelsByProviderId(config.voiceKey || providerId).filter((m) => getModelKind(m) === "tts");
      if (voices.length) {
        if (config.hasBrowseButton) {
          // Google TTS: pre-select "en" (English) as default, show as single voice chip
          const defaultVoice = voices.find((v) => v.id === "en") || voices[0];
          setSelectedLang(defaultVoice.id);
          setSelectedVoice(defaultVoice.id);
          setSelectedVoiceName(defaultVoice.name);
          setCountryVoices([{ id: defaultVoice.id, name: defaultVoice.name }]);
        } else {
          // OpenAI/OpenRouter: set voice chips directly (no language picker)
          setCountryVoices(voices);
          setSelectedVoice(voices[0].id);
          setSelectedVoiceName(voices[0].name || voices[0].id);
          if (config.hasVoiceIdInput) setVoiceId(voices[0].id);
        }
      }
    }
    // api-language (edge-tts, local-device, elevenlabs): NO default load, wait for user to pick language
    // config (nvidia, hyperbolic, deepgram, huggingface, cartesia, playht, coqui, tortoise, inworld, qwen):
    // use ttsConfig.models for model selector; voice is empty by default (backend uses provider default)
  }, [providerId]);

  // Update voices when model changes (voicesPerModel providers)
  useEffect(() => {
    if (!config.voicesPerModel || !selectedModel) return;
    const voices = getTtsVoicesForModel(providerId, selectedModel) || [];
    setCountryVoices(voices);
    if (voices.length) {
      setSelectedVoice(voices[0].id);
      setSelectedVoiceName(voices[0].name || voices[0].id);
    } else {
      // Model has no preset voices (voicedesign/voiceclone) — drop stale voice
      setSelectedVoice("");
      setSelectedVoiceName("");
    }
  }, [selectedModel]);

  // Open modal — load language list
  const openModal = async () => {
    setModalOpen(true);
    setModalSearch("");
    setModalError("");
    if (languages.length) return; // already loaded
    setModalLoading(true);
    try {
      if (config.voiceSource === "hardcoded") {
        // Build languages/byLang from static providerModels data
        const voiceKey = config.voiceKey || providerId;
        const voices = getModelsByProviderId(voiceKey).filter((m) => getModelKind(m) === "tts");
        const byLangMap = {};
        for (const v of voices) {
          if (!byLangMap[v.id]) byLangMap[v.id] = { code: v.id, name: v.name, voices: [{ id: v.id, name: v.name }] };
        }
        setByLang(byLangMap);
        setLanguages(Object.values(byLangMap).sort((a, b) => a.name.localeCompare(b.name)));
      } else {
        // Use provider-specific apiEndpoint if available, else default to edge-tts voices API
        const url = config.apiEndpoint
          ? config.apiEndpoint
          : `/api/media-providers/tts/voices?provider=${providerId === "local-device" ? "local-device" : "edge-tts"}`;
        const r = await fetch(url);
        const d = await r.json();
        if (d.error) { setModalError(d.error); return; }
        setLanguages(d.languages || []);
        setByLang(d.byLang || {});
      }
    } catch (e) {
      setModalError(e.message);
    } finally {
      setModalLoading(false);
    }
  };

  // Click language → close modal → show voices below
  const handlePickLanguage = (lang) => {
    setModalOpen(false);
    setSelectedLang(lang.code);
    const voices = byLang[lang.code]?.voices || [];
    setCountryVoices(voices);
    // Auto-select first voice
    if (voices.length) {
      setSelectedVoice(voices[0].id);
      setSelectedVoiceName(voices[0].name);
      if (config.hasVoiceIdInput) setVoiceId(voices[0].id);
    }
  };

  const filteredLanguages = modalSearch
    ? languages.filter((c) =>
        c.name.toLowerCase().includes(modalSearch.toLowerCase()) ||
        c.code.toLowerCase().includes(modalSearch.toLowerCase())
      )
    : languages;

  const endpoint = useTunnel ? tunnelEndpoint : localEndpoint;
  // For ElevenLabs/config-driven: prefer manual voiceId (if any), else fall back to selectedVoice
  const activeVoiceId = config.hasVoiceIdInput ? (voiceId || selectedVoice) : selectedVoice;
  const modelFull = (() => {
    if (providerId === "selfhosted-tts") {
      const model = selectedModel.trim();
      const voice = activeVoiceId.trim();
      return model ? `${providerAlias}/${model}${voice ? `/${voice}` : ""}` : "";
    }
    if (providerId === "ollama-local") {
      const model = (selectedModel || "phonon:multilingual").trim();
      const voice = activeVoiceId.trim();
      return `${providerAlias}/${model}${voice && voice !== "default" ? `/${voice}` : ""}`;
    }
    if (config.hasModelSelector && selectedModel && activeVoiceId) return `${providerAlias}/${selectedModel}/${activeVoiceId}`;
    if (config.hasModelSelector && selectedModel) return `${providerAlias}/${selectedModel}`;
    if (activeVoiceId) return `${providerAlias}/${activeVoiceId}`;
    return "";
  })();

  const ttsBody = (() => {
    const b = { model: modelFull, input };
    if (config.hasLanguageHint && languageHint) b.language = languageHint;
    if (config.hasStyleInput && style.trim()) b.style = style.trim();
    if (responseFormat && responseFormat !== "json" && responseFormat !== "mp3") {
      b.response_format = responseFormat;
    }
    return b;
  })();

  const outputExt = responseFormat === "pcm" ? "pcm" : (responseFormat === "wav" || providerId === "ollama-local") ? "wav" : "mp3";
  const curlSnippet = `curl -X POST ${endpoint}/v1/audio/speech${responseFormat === "json" ? "?response_format=json" : ""} \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${apiKey || "YOUR_KEY"}" \\
  -d '${JSON.stringify(ttsBody)}' \\
  ${responseFormat === "json" ? "" : `--output speech.${outputExt}`}`;

  const handleRun = async () => {
    if (!input.trim() || !modelFull) return;
    setRunning(true);
    setError("");
    setAudioUrl("");
    setDownloadUrl("");
    setJsonResponse(null);
    const start = Date.now();
    try {
      const headers = { "Content-Type": "application/json" };
      if (apiKey) headers["Authorization"] = `Bearer ${apiKey}`;
      const url = `/api/v1/audio/speech${responseFormat === "json" ? "?response_format=json" : ""}`;
      const res = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ ...ttsBody, input: input.trim() }),
      });
      setLatency(Date.now() - start);
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setError(d?.error?.message || d?.error || `HTTP ${res.status}`);
        return;
      }
      
      if (responseFormat === "json") {
        const data = await res.json();
        setJsonResponse(data); // Store full JSON response
        const format = data.format || "mp3";
        const audioBlob = await fetch(`data:audio/${format};base64,${data.audio}`).then(r => r.blob());
        const objUrl = URL.createObjectURL(audioBlob);
        setAudioUrl(objUrl);
        setDownloadUrl(objUrl);
      } else if (responseFormat === "pcm") {
        const pcmBuffer = await res.arrayBuffer();
        const pcmBlob = new Blob([pcmBuffer], { type: "audio/pcm" });
        setDownloadUrl(URL.createObjectURL(pcmBlob));
        // Wrap raw PCM buffer with WAV header so browser <audio> tag can play it
        const wavBlob = pcmToWavBlob(pcmBuffer, 24000, 1);
        setAudioUrl(URL.createObjectURL(wavBlob));
      } else {
        const blob = await res.blob();
        const objUrl = URL.createObjectURL(blob);
        setAudioUrl(objUrl);
        setDownloadUrl(objUrl);
      }
    } catch (e) {
      setError(e.message || "Network error");
    } finally {
      setRunning(false);
    }
  };

  return (
    <>
      <Card title="EXAMPLE">
        <div className="flex flex-col gap-3">
          {/* Endpoint + API Key as read-only text */}
          <Row label="Endpoint">
            <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
              <span className="flex h-8 w-full min-w-0 flex-1 items-center truncate border border-w-10 bg-well px-2.5 font-mono text-[12px] text-w-90">
                {endpoint}/v1/audio/speech
              </span>
              {tunnelEndpoint && (
                <Button
                  size="md"
                  variant={useTunnel ? "primary" : "secondary"}
                  icon="wifi_tethering"
                  onClick={() => setUseTunnel((v) => !v)}
                  title={useTunnel ? "Using tunnel" : "Using local"}
                  className="shrink-0"
                >
                  Tunnel
                </Button>
              )}
            </div>
          </Row>
          <Row label="API Key">
            <span className="flex h-8 w-full items-center truncate border border-w-10 bg-well px-2.5 font-mono text-[12px] text-w-90">
              {apiKey
                ? `${apiKey.slice(0, 8)}${"•".repeat(Math.min(20, Math.max(0, apiKey.length - 8)))}`
                : connectionCount > 0
                  ? <span className="text-muted">Using stored key(s) · {connectionCount} connection{connectionCount > 1 ? "s" : ""}</span>
                  : <span className="text-muted">No key configured</span>}
            </span>
          </Row>

          {/* Model selector — prefer PROVIDER_MODELS[kind=tts], else providerModels via modelKey */}
          {providerId === "selfhosted-tts" && (
            <Row label="Model">
              <input
                value={selectedModel}
                onChange={(e) => setSelectedModel(e.target.value)}
                placeholder="e.g. kokoro or Qwen3-TTS-12Hz-1.7B-CustomVoice-bf16"
                className={FIELD_INPUT_MONO}
              />
            </Row>
          )}
          {providerId !== "selfhosted-tts" && config.hasModelSelector && (config.modelKey || getModelsByProviderId(providerId).some(m => getModelKind(m) === "tts")) && (
            <Row label="Model">
              <Select
                aria-label="Model"
                value={selectedModel}
                onChange={(e) => setSelectedModel(e.target.value)}
                options={(() => {
                  const ttsModels = getModelsByProviderId(providerId).filter(m => getModelKind(m) === "tts");
                  return (ttsModels.length ? ttsModels : getModelsByProviderId(config.modelKey) || []).map((m) => ({
                    value: m.id,
                    label: m.name || m.id,
                  }));
                })()}
              />
            </Row>
          )}

          {/* Language hint dropdown (Gemini, Xiaomi MiMo) — sends body.language to guide pronunciation */}
          {config.hasLanguageHint && (
            <Row label="Language">
              <Select
                aria-label="Language"
                value={languageHint}
                onChange={(e) => setLanguageHint(e.target.value)}
                placeholder="Auto-detect"
                options={(config.languageOptions || GOOGLE_TTS_LANGUAGES).map((l) =>
                  typeof l === "string"
                    ? { value: l, label: l }
                    : { value: l.name, label: l.name }
                )}
              />
            </Row>
          )}

          {/* Language row + Browse button (edge-tts, local-device, elevenlabs) */}
          {config.hasBrowseButton && (
            <Row label="Language">
              <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
                <button
                  type="button"
                  onClick={openModal}
                  className={`min-w-0 flex-1 truncate text-left ${FIELD_INPUT_MONO}`}
                >
                  {selectedLang
                    ? <span className="text-foreground">{languages.find((l) => l.code === selectedLang)?.name || selectedLang}</span>
                    : <span className="text-muted">No language selected</span>}
                </button>
                <Button
                  size="md"
                  variant="secondary"
                  icon="language"
                  onClick={openModal}
                  className="w-full sm:w-auto sm:shrink-0"
                >
                  Select language
                </Button>
              </div>
            </Row>
          )}

          {/* Voice chips — shown after language picked (edge-tts, local-device) or always (OpenAI/ElevenLabs/MiMo) */}
          {countryVoices.length > 0 && (
            <Row label="Voice">
              <div className="flex flex-wrap gap-1.5">
                {countryVoices.map((v) => (
                  <button
                    key={v.id}
                    onClick={() => {
                      setSelectedVoice(v.id);
                      setSelectedVoiceName(v.name);
                      if (config.hasVoiceIdInput) setVoiceId(v.id);
                    }}
                    className={`border px-2 py-1 text-[12px] transition-[background-color,border-color,color,opacity] duration-150 ease-terminal ${
                      selectedVoice === v.id
                        ? "border-w-24 bg-w-10 font-medium text-foreground"
                        : "border-w-10 bg-surface text-muted hover:border-w-16 hover:text-foreground"
                    }`}
                  >
                    {v.name}
                    {v.language ? ` · ${v.language}` : ""}
                    {v.gender ? ` · ${v.gender[0].toUpperCase()}` : ""}
                    {v.free_users_allowed === true && (
                      <span className="ml-1.5 inline-block text-[10px] font-medium uppercase text-highlight">Free</span>
                    )}
                    {v.free_users_allowed === false && (
                      <span className="ml-1.5 inline-block text-[10px] font-medium uppercase text-warning">Paid</span>
                    )}
                  </button>
                ))}
              </div>
            </Row>
          )}

          {/* Voice ID input (ElevenLabs) — manual entry or auto-fill from chip */}
          {config.hasVoiceIdInput && (
            <Row label="Voice ID">
              <div className="flex flex-col gap-1">
                <div className="relative">
                  <input
                    value={voiceId}
                    onChange={(e) => {
                      setVoiceId(e.target.value);
                      setSelectedVoice(e.target.value);
                    }}
                    placeholder={providerId === "selfhosted-tts" || providerId === "ollama-local" ? "e.g. Zoey, Easton, Freya, or default" : "e.g. CwhRBWXzGAHq8TQ4Fs17"}
                    className={`${FIELD_INPUT_MONO} pr-8`}
                  />
                  {voiceId && (
                    <button
                      type="button"
                      onClick={() => { setVoiceId(""); setSelectedVoice(""); }}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-muted transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:text-foreground"
                    >
                      <span className="material-symbols-outlined text-[14px]">close</span>
                    </button>
                  )}
                </div>
              </div>
            </Row>
          )}

          {/* Google TTS: Language dropdown */}
          {config.hasLanguageDropdown && (
            <Row label="Language">
              <Select
                aria-label="Voice"
                value={selectedVoice}
                onChange={(e) => {
                  const m = getModelsByProviderId(providerId).filter((m) => getModelKind(m) === "tts").find((m) => m.id === e.target.value);
                  setSelectedVoice(e.target.value);
                  setSelectedVoiceName(m?.name || e.target.value);
                }}
                options={getModelsByProviderId(providerId)
                  .filter((m) => getModelKind(m) === "tts")
                  .map((m) => ({ value: m.id, label: m.name || m.id }))}
              />
            </Row>
          )}

          {/* Input */}
          <Row label="Input">
            <div className="relative">
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                className={`${FIELD_INPUT} pr-8`}
              />
              {input && (
                <button
                  type="button"
                  onClick={() => setInput("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:text-foreground"
                >
                  <span className="material-symbols-outlined text-[14px]">close</span>
                </button>
              )}
            </div>
          </Row>

          {/* Style / voice instructions (Xiaomi MiMo) */}
          {config.hasStyleInput && (
            <Row label={"Style"}>
              <div className="relative">
                <textarea
                  value={style}
                  onChange={(e) => setStyle(e.target.value)}
                  placeholder={"e.g. a warm, gentle voice, speaking slowly with a British accent"}
                  rows={2}
                  className={`${FIELD_INPUT} h-auto resize-none py-2 pr-8`}
                />
                {style && (
                  <button
                    type="button"
                    onClick={() => setStyle("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-muted transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:text-foreground"
                  >
                    <span className="material-symbols-outlined text-[14px]">close</span>
                  </button>
                )}
              </div>
            </Row>
          )}

          {/* Output Format */}
          <Row label="Output Format">
            <Select
              aria-label="Output format"
              value={responseFormat}
              onChange={(e) => setResponseFormat(e.target.value)}
              options={formatOptions}
            />
          </Row>

          {/* Curl + Run */}
          <div className="mt-1">
            <div className="mb-1.5 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <span className={SECTION_LABEL}>// REQUEST</span>
              <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
                <Button
                  size="sm"
                  variant="ghost"
                  icon={copiedCurl ? "check" : "content_copy"}
                  onClick={() => copyCurl(curlSnippet)}
                  className="w-full sm:w-auto"
                >
                  {copiedCurl ? "Copied" : "Copy"}
                </Button>
                <Button
                  size="sm"
                  icon="play_arrow"
                  loading={running}
                  onClick={handleRun}
                  disabled={running || !input.trim() || !modelFull}
                  className="w-full sm:w-auto"
                >
                  {running ? "Generating..." : "Run"}
                </Button>
              </div>
            </div>
            <pre className={CODE_BLOCK}>{curlSnippet}</pre>
          </div>

          {error && (
            <div className="border border-danger/30 bg-danger-soft px-3 py-2 text-[12px] text-danger break-words">{error}</div>
          )}

          {/* Audio player */}
          {audioUrl ? (
            <div>
              <div className="mb-1.5 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <span className={`${SECTION_LABEL} flex items-center gap-2`}>
                  // RESPONSE
                  {latency && <span className="font-mono text-[11px] normal-case text-muted">{latency} ms</span>}
                </span>
                <a
                  href={downloadUrl || audioUrl}
                  download={`speech.${responseFormat === "pcm" ? "pcm" : (responseFormat === "wav" || providerId === "ollama-local") ? "wav" : "mp3"}`}
                  className="inline-flex h-7 items-center gap-1.5 border border-w-10 bg-surface-2 px-2.5 text-[12px] text-w-90 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:bg-w-10"
                >
                  <span className="material-symbols-outlined text-[14px]">download</span>
                  Download
                </a>
              </div>
              <audio controls src={audioUrl} className="w-full" />
              
              {/* JSON Response (if format is json) */}
              {jsonResponse && (
                <div className="mt-3">
                  <div className="mb-1.5">
                    <span className={SECTION_LABEL}>// JSON RESPONSE</span>
                  </div>
                  <pre className={CODE_BLOCK}>
                    {JSON.stringify({
                      format: jsonResponse.format,
                      audio: jsonResponse.audio ? `${jsonResponse.audio.substring(0, 100)}...` : ""
                    }, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          ) : (
            <div>
            <span className={SECTION_LABEL}>// RESPONSE</span>
            <pre className={`mt-1.5 ${CODE_BLOCK} opacity-50`}>{DEFAULT_TTS_RESPONSE_EXAMPLE}</pre>
          </div>
          )}
        </div>
      </Card>

      <Modal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Select Language"
        size="md"
      >
        <div className="flex flex-col gap-3">
          <input
            autoFocus
            value={modalSearch}
            onChange={(e) => setModalSearch(e.target.value)}
            placeholder="Search language..."
            className="w-full h-8 border border-w-10 bg-well px-2.5 text-[13px] text-foreground placeholder:text-faint focus:outline-none hover:border-w-16 focus:border-w-40"
          />
          <div className="flex flex-col">
            {modalError && <p className="px-2 py-1 text-[12px] text-danger">{modalError}</p>}
            {modalLoading ? (
              <div className="flex flex-col">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="flex items-center justify-between border-b border-w-5 px-3 py-2 last:border-b-0">
                    <Skeleton className="h-3.5 w-28" />
                    <Skeleton className="h-3 w-14" />
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex flex-col">
                {filteredLanguages.map((c) => (
                  <button
                    key={c.code}
                    onClick={() => handlePickLanguage(c)}
                    className={`flex w-full items-center justify-between px-3 py-2 text-left transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:bg-w-5 ${
                      selectedLang === c.code ? "bg-w-10 text-foreground" : "text-w-90"
                    }`}
                  >
                    <span className="text-[13px]">{c.name}</span>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="font-mono text-[11px] text-muted">{c.voices.length} voices</span>
                      {selectedLang === c.code && (
                        <span className="material-symbols-outlined text-[16px] text-highlight">check</span>
                      )}
                    </div>
                  </button>
                ))}
                {filteredLanguages.length === 0 && (
                  <p className="px-2 py-3 text-[12px] text-muted">No languages found.</p>
                )}
              </div>
            )}
          </div>
        </div>
      </Modal>
    </>
  );
}
