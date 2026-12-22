"use client";

import { useState, useEffect } from "react";
import { Card, Button, Select } from "@/shared/components/ui";
import { getProviderAlias } from "@/shared/constants/providers";
import { getModelKind } from "@/shared/constants/models";
import { getModelsByProviderId } from "@/shared/constants/models";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";
import { Row, FIELD_INPUT, FIELD_INPUT_MONO, CODE_BLOCK, SECTION_LABEL } from "./exampleShared";

export function SttExampleCard({ providerId }) {
  const providerAlias = getProviderAlias(providerId);
  const builtinSttModels = getModelsByProviderId(providerId).filter((m) => getModelKind(m) === "stt");
  const [customSttModels, setCustomSttModels] = useState([]);
  const sttModels = [...builtinSttModels, ...customSttModels];

  const [selectedModel, setSelectedModel] = useState(builtinSttModels[0]?.id ?? "");
  const selectedModelObj = sttModels.find((m) => m.id === selectedModel);
  const allowedParams = Array.isArray(selectedModelObj?.params) ? selectedModelObj.params : [];
  const responseFormats = selectedModelObj?.responseFormats || ["json", "text", "srt", "verbose_json", "vtt"];

  const [audioFile, setAudioFile] = useState(null);
  const [language, setLanguage] = useState("");
  const [prompt, setPrompt] = useState("");
  const [responseFormat, setResponseFormat] = useState("json");
  const [temperature, setTemperature] = useState("");
  const [granularity, setGranularity] = useState("");
  const [tagAudioEvents, setTagAudioEvents] = useState(false);
  const [diarize, setDiarize] = useState(false);
  const [numSpeakers, setNumSpeakers] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [useTunnel, setUseTunnel] = useState(false);
  const [localEndpoint, setLocalEndpoint] = useState("");
  const [tunnelEndpoint, setTunnelEndpoint] = useState("");
  const [result, setResult] = useState(null);
  const [latency, setLatency] = useState(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const { copied: copiedCurl, copy: copyCurl } = useCopyToClipboard();
  const { copied: copiedRes, copy: copyRes } = useCopyToClipboard();

  useEffect(() => {
    setLocalEndpoint(window.location.origin);
    fetch("/api/keys")
      .then((r) => r.json())
      .then((d) => { setApiKey((d.keys || []).find((k) => k.isActive !== false)?.key || ""); })
      .catch(() => {});
    fetch("/api/tunnel/status")
      .then((r) => r.json())
      .then((d) => { if (d.publicUrl) setTunnelEndpoint(d.publicUrl); })
      .catch(() => {});
    const loadCustom = () => {
      fetch("/api/models/custom", { cache: "no-store" })
        .then((r) => r.json())
        .then((d) => {
          const list = (d.models || []).filter((m) => getModelKind(m) === "stt" && m.providerAlias === providerAlias);
          setCustomSttModels(list);
        })
        .catch(() => {});
    };
    loadCustom();
    window.addEventListener("focus", loadCustom);
    window.addEventListener("customModelChanged", loadCustom);
    return () => {
      window.removeEventListener("focus", loadCustom);
      window.removeEventListener("customModelChanged", loadCustom);
    };
  }, [providerAlias]);

  const endpoint = useTunnel ? tunnelEndpoint : localEndpoint;
  const modelFull = selectedModel ? `${providerAlias}/${selectedModel}` : "";

  const curlSnippet = `curl -X POST ${endpoint}/v1/audio/transcriptions \\
  -H "Authorization: Bearer ${apiKey || "YOUR_KEY"}" \\
  -F "file=@${audioFile?.name || "audio.mp3"}" \\
  -F "model=${modelFull}"${allowedParams.includes("language") && language ? ` \\\n  -F "language=${language}"` : ""}${allowedParams.includes("response_format") ? ` \\\n  -F "response_format=${responseFormat}"` : ""}${allowedParams.includes("temperature") && temperature ? ` \\\n  -F "temperature=${temperature}"` : ""}${allowedParams.includes("prompt") && prompt ? ` \\\n  -F "prompt=${prompt}"` : ""}${allowedParams.includes("timestamps_granularity") && granularity ? ` \\\n  -F "timestamps_granularity=${granularity}"` : ""}${allowedParams.includes("tag_audio_events") && tagAudioEvents ? ` \\\n  -F "tag_audio_events=true"` : ""}${allowedParams.includes("diarize") && diarize ? ` \\\n  -F "diarize=true"` : ""}${allowedParams.includes("num_speakers") && !diarize && numSpeakers ? ` \\\n  -F "num_speakers=${numSpeakers}"` : ""}`;

  const handleRun = async () => {
    if (!audioFile || !modelFull) return;
    setRunning(true);
    setError("");
    setResult(null);
    const start = Date.now();
    try {
      const fd = new FormData();
      fd.append("file", audioFile);
      fd.append("model", modelFull);
      if (allowedParams.includes("language") && language) fd.append("language", language);
      if (allowedParams.includes("response_format")) fd.append("response_format", responseFormat);
      if (allowedParams.includes("temperature") && temperature) fd.append("temperature", temperature);
      if (allowedParams.includes("prompt") && prompt) fd.append("prompt", prompt);
      if (allowedParams.includes("timestamps_granularity") && granularity) {
        fd.append("timestamps_granularity", granularity);
      }
      if (allowedParams.includes("tag_audio_events") && tagAudioEvents) {
        fd.append("tag_audio_events", "true");
      }
      // diarize and num_speakers are mutually exclusive upstream — only one goes out.
      if (allowedParams.includes("diarize") && diarize) {
        fd.append("diarize", "true");
      } else if (allowedParams.includes("num_speakers") && numSpeakers) {
        fd.append("num_speakers", numSpeakers);
      }

      const headers = {};
      if (apiKey) headers["Authorization"] = `Bearer ${apiKey}`;
      const res = await fetch("/api/v1/audio/transcriptions", { method: "POST", headers, body: fd });
      setLatency(Date.now() - start);
      const ct = res.headers.get("content-type") || "";
      const data = ct.includes("application/json") ? await res.json() : await res.text();
      if (!res.ok) {
        setError(data?.error?.message || data?.error || data || `HTTP ${res.status}`);
        return;
      }
      setResult(data);
    } catch (e) {
      setError(e.message || "Network error");
    } finally {
      setRunning(false);
    }
  };

  const resultStr = typeof result === "string" ? result : (result ? JSON.stringify(result, null, 2) : `{\n  "text": "Hello world..."\n}`);

  return (
    <Card title="EXAMPLE">
      <div className="flex flex-col gap-3">
        {/* Model */}
        {sttModels.length > 0 ? (
          <Row label="Model">
            <Select
              aria-label="Model"
              value={selectedModel}
              onChange={(e) => setSelectedModel(e.target.value)}
              options={sttModels.map((m) => ({ value: m.id, label: m.name || m.id }))}
            />
          </Row>
        ) : (
          <Row label="Model">
            <input
              value={selectedModel}
              onChange={(e) => setSelectedModel(e.target.value)}
              placeholder="Enter model id"
              className={FIELD_INPUT_MONO}
            />
          </Row>
        )}

        {/* Endpoint */}
        <Row label="Endpoint">
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
            <span className="flex h-8 w-full min-w-0 flex-1 items-center truncate border border-w-10 bg-well px-2.5 font-mono text-[12px] text-w-90">
              {endpoint}/v1/audio/transcriptions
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

        {/* API Key */}
        <Row label="API Key">
          <span className="flex h-8 w-full items-center truncate border border-w-10 bg-well px-2.5 font-mono text-[12px] text-w-90">
            {apiKey ? `${apiKey.slice(0, 8)}${"\u2022".repeat(Math.min(20, Math.max(0, apiKey.length - 8)))}` : <span className="text-muted">No key configured</span>}
          </span>
        </Row>

        {/* Audio file */}
        <Row label="Audio File">
          <div className="flex flex-col gap-2">
            <input
              type="file"
              accept="audio/*,video/mp4,.m4a,.mp3,.wav,.ogg,.flac,.webm,.opus"
              onChange={(e) => setAudioFile(e.target.files?.[0] || null)}
              className="w-full text-[12px] text-muted file:mr-2 file:h-7 file:px-2.5 file:border file:border-w-10 file:bg-surface-2 file:text-[12px] file:text-w-90 file:cursor-pointer hover:file:bg-w-10"
            />
            {audioFile && (
              <span className="font-mono text-[11px] text-muted">
                {audioFile.name} · {(audioFile.size / 1024).toFixed(1)} KB
              </span>
            )}
          </div>
        </Row>

        {/* Language (if model supports) */}
        {allowedParams.includes("language") && (
          <Row label="Language">
            <input
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              placeholder="e.g. en, vi, ja (auto-detect if empty)"
              className={FIELD_INPUT_MONO}
            />
          </Row>
        )}

        {/* Prompt (if model supports) */}
        {allowedParams.includes("prompt") && (
          <Row label="Prompt">
            <input
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="optional context to improve accuracy"
              className={FIELD_INPUT}
            />
          </Row>
        )}

        {/* Temperature (if model supports) */}
        {allowedParams.includes("temperature") && (
          <Row label="Temperature">
            <input
              type="number"
              step="0.1"
              min="0"
              max="1"
              value={temperature}
              onChange={(e) => setTemperature(e.target.value)}
              placeholder="0 - 1 (default 0)"
              className={FIELD_INPUT}
            />
          </Row>
        )}

        {/* Response format (if model supports) */}
        {allowedParams.includes("response_format") && (
          <Row label="Response Format">
            <Select
              aria-label="Response format"
              value={responseFormat}
              onChange={(e) => setResponseFormat(e.target.value)}
              options={responseFormats.map((format) => ({ value: format, label: format }))}
            />
          </Row>
        )}

        {/* Scribe-style extras — shown only when the model declares the param */}
        {allowedParams.includes("timestamps_granularity") && (
          <Row label="Timestamps">
            <Select
              aria-label="Timestamps granularity"
              value={granularity}
              onChange={(e) => setGranularity(e.target.value)}
              placeholder="provider default"
              options={[
                { value: "word", label: "word" },
                { value: "character", label: "character" },
                { value: "none", label: "none" },
              ]}
            />
          </Row>
        )}

        {allowedParams.includes("tag_audio_events") && (
          <Row label="Tag audio events">
            <label className="flex items-center gap-2 text-[13px] text-w-90">
              <input
                type="checkbox"
                checked={tagAudioEvents}
                onChange={(e) => setTagAudioEvents(e.target.checked)}
                className="size-3.5 accent-foreground"
              />
              Label non-speech sounds as [laughter], [applause], ...
            </label>
          </Row>
        )}

        {allowedParams.includes("diarize") && (
          <Row label="Speaker labels">
            <label className="flex items-center gap-2 text-[13px] text-w-90">
              <input
                type="checkbox"
                checked={diarize}
                onChange={(e) => setDiarize(e.target.checked)}
                className="size-3.5 accent-foreground"
              />
              Detect speakers automatically (overrides speaker count)
            </label>
          </Row>
        )}

        {allowedParams.includes("num_speakers") && (
          <Row label="Speaker count">
            <input
              type="number"
              step="1"
              min="1"
              max="32"
              value={numSpeakers}
              onChange={(e) => setNumSpeakers(e.target.value)}
              disabled={diarize}
              placeholder="auto-detect"
              className={`${FIELD_INPUT} disabled:opacity-50`}
            />
          </Row>
        )}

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
                disabled={running || !audioFile || !modelFull}
                className="w-full sm:w-auto"
              >
                {running ? "Transcribing..." : "Run"}
              </Button>
            </div>
          </div>
          <pre className={CODE_BLOCK}>{curlSnippet}</pre>
        </div>

        {error && (
          <div className="border border-danger/30 bg-danger-soft px-3 py-2 text-[12px] text-danger break-words">{error}</div>
        )}

        {/* Response */}
        <div>
          <div className="mb-1.5 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <span className={`${SECTION_LABEL} flex items-center gap-2`}>
              // RESPONSE
              {result && latency && <span className="font-mono text-[11px] normal-case text-muted">{latency} ms</span>}
            </span>
            {result && (
              <Button
                size="sm"
                variant="ghost"
                icon={copiedRes ? "check" : "content_copy"}
                onClick={() => copyRes(resultStr)}
                className="w-full sm:w-auto"
              >
                {copiedRes ? "Copied" : "Copy"}
              </Button>
            )}
          </div>
          <pre className={`${CODE_BLOCK} opacity-70`}>
            {resultStr}
          </pre>
        </div>
      </div>
    </Card>
  );
}
