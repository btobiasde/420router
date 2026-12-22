"use client";

import { useEffect, useMemo, useState } from "react";
import Image from "next/image";
import { Badge, Button, Card, Drawer, EmptyState, Input, SegmentedControl, Select } from "@/shared/components/ui";
import { CLI_TOOLS } from "@/shared/constants/cliTools";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";

const DEFAULT_MODEL = "cc/claude-sonnet-5";
const API_KEY_PLACEHOLDER = "YOUR_API_KEY";

const EXCLUDED_TOOL_IDS = new Set(["devin", "kiro-cli", "opendesign"]);
const IDE_TOOL_IDS = new Set(["copilot", "cursor", "cline", "kilo", "roo", "continue", "windsurf", "zed"]);
const CHAT_TOOL_IDS = new Set(["cowork"]);

const CATEGORIES = [
  { value: "all", label: "All" },
  { value: "agents", label: "Coding agents" },
  { value: "ide", label: "IDE" },
  { value: "chat", label: "Chat apps" },
  { value: "sdk", label: "SDK/HTTP" },
];

const CATEGORY_LABELS = {
  agents: "Coding agent",
  ide: "IDE",
  chat: "Chat app",
  sdk: "SDK/HTTP",
};

const SYNTHETIC_TOOLS = [
  {
    id: "openai-compat",
    name: "OpenAI-compatible API",
    description: "Any OpenAI-compatible client, SDK or script",
    image: "",
    color: "",
    icon: "api",
    category: "sdk",
    model: DEFAULT_MODEL,
    guide: {
      notes: [
        { type: "info", text: "Point any client that accepts a custom OpenAI-compatible endpoint at this host. Chat requests go to /v1/chat/completions." },
      ],
      steps: [
        {
          step: 1,
          title: "Set the endpoint",
          desc: "Use the base URL and your 420router API key.",
          values: ["OPENAI_BASE_URL={{baseUrl}}", "OPENAI_API_KEY={{apiKey}}"],
        },
        {
          step: 2,
          title: "Pick a model",
          desc: "Use any model id available on this host.",
          value: "{{model}}",
        },
      ],
      codeBlocks: [
        {
          language: "bash",
          title: "curl",
          code: `curl {{baseUrl}}/chat/completions \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer {{apiKey}}" \\
  -d '{
    "model": "{{model}}",
    "messages": [
      { "role": "user", "content": "Hello" }
    ]
  }'`,
        },
        {
          language: "python",
          title: "Python (OpenAI SDK)",
          code: `from openai import OpenAI

client = OpenAI(
    base_url="{{baseUrl}}",
    api_key="{{apiKey}}",
)

response = client.chat.completions.create(
    model="{{model}}",
    messages=[{"role": "user", "content": "Hello"}],
)
print(response.choices[0].message.content)`,
        },
      ],
    },
  },
  {
    id: "anthropic-compat",
    name: "Anthropic-compatible API",
    description: "Claude Messages format via /v1/messages",
    image: "",
    color: "",
    icon: "chat",
    category: "sdk",
    model: DEFAULT_MODEL,
    guide: {
      notes: [
        { type: "info", text: "Clients that speak the Anthropic Messages API can call /v1/messages on this host." },
      ],
      steps: [
        {
          step: 1,
          title: "Set the endpoint",
          desc: "Use the base URL and your 420router API key.",
          values: ["ANTHROPIC_BASE_URL={{baseUrl}}", "ANTHROPIC_API_KEY={{apiKey}}"],
        },
        {
          step: 2,
          title: "Pick a model",
          desc: "Use any model id available on this host.",
          value: "{{model}}",
        },
      ],
      codeBlocks: [
        {
          language: "bash",
          title: "curl",
          code: `curl {{guideBaseUrl}}/v1/messages \\
  -H "Content-Type: application/json" \\
  -H "x-api-key: {{apiKey}}" \\
  -H "anthropic-version: 2023-06-01" \\
  -d '{
    "model": "{{model}}",
    "max_tokens": 256,
    "messages": [
      { "role": "user", "content": "Hello" }
    ]
  }'`,
        },
        {
          language: "python",
          title: "Python (Anthropic SDK)",
          code: `import anthropic

client = anthropic.Anthropic(
    base_url="{{guideBaseUrl}}",
    api_key="{{apiKey}}",
)

message = client.messages.create(
    model="{{model}}",
    max_tokens=256,
    messages=[{"role": "user", "content": "Hello"}],
)
print(message.content[0].text)`,
        },
      ],
    },
  },
];

function categoryFor(id) {
  if (IDE_TOOL_IDS.has(id)) return "ide";
  if (CHAT_TOOL_IDS.has(id)) return "chat";
  return "agents";
}

function modelFor(tool) {
  const first = tool?.defaultModels?.[0];
  return first?.defaultValue || first?.alias || first?.id || DEFAULT_MODEL;
}

function buildEntries() {
  const tools = Object.entries(CLI_TOOLS)
    .filter(([id]) => !EXCLUDED_TOOL_IDS.has(id))
    .map(([id, tool]) => {
      const guide = tool.guide || {};
      const useFallbackSteps = id === "qwen" && tool.guideSteps?.length;
      const steps = (useFallbackSteps ? tool.guideSteps : guide.steps) || tool.guideSteps || [];
      const baseBlock = guide.codeBlock || tool.codeBlock;
      const codeBlocks = guide.codeBlocks || (baseBlock ? [baseBlock] : []);
      return {
        id,
        name: tool.name,
        description: tool.description || "",
        image: tool.image || "",
        color: tool.color || "",
        icon: "",
        category: categoryFor(id),
        model: modelFor(tool),
        guide: {
          notes: guide.notes || tool.notes || [],
          steps,
          codeBlocks,
          docsUrl: guide.docsUrl || tool.docsUrl || "",
        },
      };
    });
  return [...tools, ...SYNTHETIC_TOOLS];
}

function applyVars(text, vars) {
  return String(text || "").replace(/\{\{(\w+)\}\}/g, (match, key) => (key in vars ? vars[key] : match));
}

function sanitizeText(text) {
  return String(text || "")
    .split(/(?<=[.!?])\s+/)
    .filter((part) => !/\bApply\b|Manual Config/.test(part))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function initials(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function ToolLogo({ entry, size = "sm" }) {
  const [failed, setFailed] = useState(false);
  const boxClass = size === "md" ? "size-10" : "size-9";
  const iconClass = size === "md" ? "text-[20px]" : "text-[18px]";
  const showImage = entry.image && !failed;
  return (
    <span className={`flex ${boxClass} shrink-0 items-center justify-center border border-w-10 bg-well`}>
      {showImage ? (
        <Image
          src={entry.image}
          alt=""
          width={28}
          height={28}
          className={size === "md" ? "size-7 object-contain" : "size-6 object-contain"}
          onError={() => setFailed(true)}
          loading="lazy"
          decoding="async"
        />
      ) : entry.icon ? (
        <span className={`material-symbols-outlined ${iconClass} text-icon`}>{entry.icon}</span>
      ) : (
        <span className="font-mono text-[11px] font-medium" style={{ color: entry.color || "var(--color-foreground)" }}>
          {initials(entry.name)}
        </span>
      )}
    </span>
  );
}

function CopyField({ label, value }) {
  const { copied, copy } = useCopyToClipboard();
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {label ? (
        <span className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">{label}</span>
      ) : null}
      <div className="flex min-w-0 items-stretch gap-1.5">
        <code className="min-w-0 flex-1 overflow-x-auto whitespace-pre border border-w-10 bg-well px-2.5 py-1.5 font-mono text-[12px] leading-relaxed text-foreground">
          {value}
        </code>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => copy(value, label || value)}
          aria-label={`Copy ${label || "value"}`}
        >
          <span className="material-symbols-outlined text-[14px]">{copied ? "check" : "content_copy"}</span>
        </Button>
      </div>
    </div>
  );
}

function CodeBlock({ block, vars }) {
  const { copied, copy } = useCopyToClipboard();
  const code = applyVars(block.code, vars);
  const title = applyVars(block.title || block.language || "Code", vars);
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">
          {title}
        </span>
        <Button type="button" variant="ghost" size="sm" onClick={() => copy(code, "code")}>
          <span className="material-symbols-outlined text-[14px]">{copied ? "check" : "content_copy"}</span>
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      <pre className="overflow-x-auto border border-w-10 bg-well p-3">
        <code className="whitespace-pre font-mono text-[12px] leading-relaxed text-foreground">{code}</code>
      </pre>
    </div>
  );
}

function StepFields({ step, vars }) {
  const values = step.values || (step.value ? [step.value] : []);
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {step.type === "apiKeySelector" ? <CopyField label="API key" value={vars.apiKey} /> : null}
      {step.type === "modelSelector" ? <CopyField label="Model" value={vars.model} /> : null}
      {values.map((value, index) => (
        <CopyField key={index} value={applyVars(value, vars)} />
      ))}
      {step.list?.length ? (
        <ul className="flex list-disc flex-col gap-1 pl-4">
          {step.list.map((item, index) => (
            <li key={index} className="text-[12px] leading-relaxed text-muted">
              {applyVars(item, vars)}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function GuideBody({ entry, vars, hasKey }) {
  const notes = (entry.guide.notes || [])
    .map((note) => ({ ...note, text: sanitizeText(note.text) }))
    .filter((note) => note.text);
  const steps = entry.guide.steps || [];
  const codeBlocks = entry.guide.codeBlocks || [];
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex items-start gap-3">
        <ToolLogo entry={entry} size="md" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-[14px] font-medium text-foreground">{entry.name}</p>
            <Badge variant="neutral" size="sm">{CATEGORY_LABELS[entry.category] || entry.category}</Badge>
          </div>
          <p className="text-[12px] text-muted">{entry.description}</p>
        </div>
      </div>

      {!hasKey ? (
        <p className="border border-warning/30 bg-warning-soft px-2.5 py-2 text-[12px] text-warning">
          Reveal your key above to fill it in. {API_KEY_PLACEHOLDER} is shown as a placeholder.
        </p>
      ) : null}

      {notes.map((note, index) => {
        const isWarning = note.type === "warning" || note.type === "cloudCheck";
        const isError = note.type === "error";
        const cls = isError
          ? "border-danger/30 bg-danger-soft text-danger"
          : isWarning
            ? "border-warning/30 bg-warning-soft text-warning"
            : "border-w-10 bg-w-5 text-muted";
        return (
          <p key={index} className={`border px-2.5 py-2 text-[12px] leading-relaxed ${cls}`}>
            {note.text}
          </p>
        );
      })}

      {steps.length ? (
        <ol className="flex flex-col gap-4">
          {steps.map((step, index) => {
            const desc = applyVars(sanitizeText(step.desc), vars);
            return (
              <li key={step.step ?? index} className="flex items-start gap-3">
                <span
                  className={`flex size-6 shrink-0 items-center justify-center text-[11px] font-medium ${
                    entry.color ? "" : "bg-w-10 text-foreground"
                  }`}
                  style={entry.color ? { backgroundColor: entry.color, color: "#08090b" } : undefined}
                >
                  {step.step ?? index + 1}
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <p className="text-[13px] font-medium text-foreground">{applyVars(step.title, vars)}</p>
                  {desc ? <p className="text-[12px] leading-relaxed text-muted">{desc}</p> : null}
                  <StepFields step={step} vars={vars} />
                  {step.docsUrl ? (
                    <a
                      href={step.docsUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="self-start text-[12px] text-w-90 underline-offset-2 hover:text-foreground hover:underline"
                    >
                      Official docs
                    </a>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
      ) : null}

      {codeBlocks.map((block, index) => (
        <CodeBlock key={index} block={block} vars={vars} />
      ))}

      {entry.guide.docsUrl ? (
        <a
          href={entry.guide.docsUrl}
          target="_blank"
          rel="noreferrer"
          className="self-start text-[12px] text-w-90 underline-offset-2 hover:text-foreground hover:underline"
        >
          Official docs
        </a>
      ) : null}
    </div>
  );
}

export default function ConnectGuide({ keys = [], revealed = {} }) {
  const [origin, setOrigin] = useState("");
  const [selectedKeyId, setSelectedKeyId] = useState("");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [openId, setOpenId] = useState("");

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  const entries = useMemo(() => buildEntries(), []);
  const activeKeys = useMemo(() => (keys || []).filter((item) => item.isActive), [keys]);

  useEffect(() => {
    setSelectedKeyId((current) => {
      if (current && activeKeys.some((item) => item.id === current)) return current;
      return activeKeys[0]?.id || "";
    });
  }, [activeKeys]);

  const baseUrl = origin ? `${origin}/v1` : "";
  const messagesUrl = origin ? `${origin}/v1/messages` : "";
  const secret = selectedKeyId ? revealed[selectedKeyId] || "" : "";
  const hasKey = Boolean(secret);
  const keyOptions = activeKeys.map((item) => ({
    value: item.id,
    label: `${item.name || "Key"} - ${item.key || ""}`,
  }));

  const visible = entries.filter((entry) => {
    if (category !== "all" && entry.category !== category) return false;
    const needle = query.trim().toLowerCase();
    if (!needle) return true;
    return (
      entry.name.toLowerCase().includes(needle) ||
      entry.description.toLowerCase().includes(needle) ||
      entry.id.toLowerCase().includes(needle)
    );
  });

  const activeEntry = entries.find((entry) => entry.id === openId) || null;
  const varsFor = (entry) => ({
    baseUrl,
    guideBaseUrl: origin,
    apiKey: secret || API_KEY_PLACEHOLDER,
    model: entry?.model || DEFAULT_MODEL,
  });

  const keyHint = activeKeys.length === 0
    ? "Create an API key above first."
    : !hasKey
      ? "Reveal your key above to fill it in."
      : "";

  return (
    <Card title="Connect" subtitle="Connect any client with your API key and this base URL." icon="link" className="min-w-0">
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-start xl:justify-between">
          <div className="grid min-w-0 flex-1 grid-cols-1 gap-2 md:grid-cols-3">
            <CopyField label="Base URL" value={baseUrl} />
            <CopyField label="Anthropic Messages" value={messagesUrl} />
            <CopyField label="Gemini CLI base" value={origin} />
          </div>
          <Select
            label="API key"
            value={selectedKeyId}
            onChange={(event) => setSelectedKeyId(event.target.value)}
            options={keyOptions}
            placeholder={keyOptions.length ? "Select a key" : "No API keys yet"}
            disabled={!keyOptions.length}
            hint={keyHint || undefined}
            className="w-full shrink-0 xl:w-72"
          />
        </div>

        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <Input
              icon="search"
              placeholder="Search clients"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label="Search clients"
              className="w-full sm:w-64"
            />
            <SegmentedControl options={CATEGORIES} value={category} onChange={setCategory} size="md" className="max-w-full" />
          </div>

          {visible.length ? (
            <div className="grid grid-cols-1 gap-px border border-w-10 bg-w-10 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {visible.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => setOpenId(entry.id)}
                  className="flex min-w-0 items-center gap-3 bg-surface p-3 text-left transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:bg-surface-2 focus-visible:outline-1 focus-visible:outline-offset-[-2px] focus-visible:outline-w-70"
                >
                  <ToolLogo entry={entry} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-[13px] font-medium text-foreground">{entry.name}</span>
                    <span className="mt-0.5 truncate text-[12px] text-muted">{entry.description}</span>
                  </span>
                  <span className="material-symbols-outlined shrink-0 text-[16px] text-faint">chevron_right</span>
                </button>
              ))}
            </div>
          ) : (
            <EmptyState
              icon="search_off"
              title="No clients found"
              description="Try another search term or category."
            />
          )}
        </div>
      </div>

      <Drawer isOpen={Boolean(activeEntry)} onClose={() => setOpenId("")} title={activeEntry?.name || ""} width="xl">
        {activeEntry ? (
          <GuideBody entry={activeEntry} vars={varsFor(activeEntry)} hasKey={hasKey} />
        ) : null}
      </Drawer>
    </Card>
  );
}
