"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Card, SegmentedControl, Select, Skeleton } from "@/shared/components/ui";
import { shareFetch } from "./api";
import { buildSetup, CLIENTS, detectSystem, SYSTEMS } from "./clientSetup";

const COPY_FEEDBACK_MS = 2200;
const CLAUDE_MODEL = /claude|sonnet|opus|haiku|fable/i;
const SETUP_MODES = [{ value: "once", label: "Try once" }, { value: "save", label: "Save for later" }];
const MODEL_HINTS = {
  desktop: CLAUDE_MODEL,
  cowork: CLAUDE_MODEL,
  claude: CLAUDE_MODEL,
  codex: /gpt|codex|^cx\//i,
  "gemini-cli": /gemini/i,
};

function GuideLink({ href, children }) {
  return (
    <a className="inline-flex items-center gap-1 text-[13px] font-medium text-foreground underline decoration-w-24 underline-offset-4 hover:decoration-current" href={href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
      {children}<span aria-hidden="true" className="material-symbols-outlined text-[14px]">open_in_new</span>
    </a>
  );
}

function CopyButton({ label, action, getValue, primary = false, disabled }) {
  const [status, setStatus] = useState("");
  const timer = useRef(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; clearTimeout(timer.current); };
  }, []);

  const copy = async () => {
    clearTimeout(timer.current);
    setStatus("busy");
    try {
      if (!navigator.clipboard) throw new Error();
      const read = async () => {
        const value = await getValue();
        if (!mounted.current || !value) throw new Error();
        return value;
      };
      if (navigator.clipboard.write && typeof ClipboardItem !== "undefined") {
        const text = read().then((value) => new Blob([value], { type: "text/plain" }));
        await navigator.clipboard.write([new ClipboardItem({ "text/plain": text })]);
      } else {
        await navigator.clipboard.writeText(await read());
      }
      if (!mounted.current) return;
      setStatus("copied");
      timer.current = setTimeout(() => setStatus(""), COPY_FEEDBACK_MS);
    } catch {
      if (mounted.current) setStatus("error");
    }
  };

  return (
    <div className="flex shrink-0 flex-col items-end gap-1">
      <Button size="sm" variant={primary ? "primary" : "secondary"} className="min-h-10 sm:min-h-8" icon={status === "copied" ? "check" : "content_copy"} aria-label={`Copy ${label}`} disabled={disabled} loading={status === "busy"} onClick={copy}>
        <span aria-live="polite">{status === "copied" ? "Copied" : action || "Copy"}</span>
      </Button>
      {status === "error" && <p role="alert" className="max-w-40 text-right text-xs text-warning">Copy failed. Allow clipboard access and try again.</p>}
    </div>
  );
}

function SetupValues({ guide, maskedKey, fetchKey, model, busy }) {
  const fields = [
    ["Base URL", guide.url], ["API key", maskedKey, fetchKey], ["Model ID", model],
  ];
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {guide.blocks ? guide.blocks.map((block) => (
        <div key={block.title} className="min-w-0 border border-w-10 bg-well">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-w-10 bg-surface px-3 py-2">
            <code className="min-w-0 break-all font-mono text-xs text-w-90">{block.title}</code>
            <CopyButton label={block.title} action={guide.terminal ? "Copy commands" : "Copy config"} primary disabled={busy}
              getValue={async () => block.render(block.secret ? await fetchKey() : "")} />
          </div>
          <pre tabIndex={0} aria-label="Configuration preview" className="max-h-52 overflow-auto whitespace-pre-wrap break-all p-3 font-mono text-xs leading-5 text-w-90 custom-scrollbar">{block.render(maskedKey)}</pre>
        </div>
      )) : (
        <div className="divide-y divide-w-10 border border-w-10 bg-well px-3">
          {fields.map(([name, value, getValue]) => (
            <div key={name} className="flex items-center justify-between gap-3 py-2.5">
              <dl className="min-w-0">
                <dt className="text-xs text-w-70">{name}</dt>
                <dd className="mt-0.5 break-all font-mono text-[13px] text-foreground">{value}</dd>
              </dl>
              <CopyButton label={name} getValue={getValue || (() => value)} disabled={busy} />
            </div>
          ))}
        </div>
      )}
      <p className="flex items-start gap-1.5 text-xs leading-5 text-w-70">
        <span className="material-symbols-outlined mt-0.5 text-[15px] text-icon" aria-hidden="true">lock</span>
        {guide.blocks ? `Copy includes your full key. ${guide.terminal ? "Your terminal may save it in history." : "Keep the file private and out of Git."}` : "Copy the key into your app only. Never share this link or paste the key into a chat."}
      </p>
    </div>
  );
}

export default function SetupCard({ id, secret, maskedKey, busy, fetchKey, onInvalid }) {
  const [open, setOpen] = useState(true);
  const [system, setSystem] = useState(() => detectSystem(navigator.userAgentData?.platform || navigator.platform));
  const [chosenClient, setClient] = useState("");
  const [mode, setMode] = useState("once");
  const [selected, setSelected] = useState("");
  const [models, setModels] = useState(null);
  const [retry, setRetry] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    shareFetch(id, secret, "models").then((data) => {
      if (!Array.isArray(data?.models)) throw new Error();
      if (!cancelled) setModels(data.models);
    }).catch((error) => {
      if (cancelled) return;
      if (error.invalid) onInvalid(true);
      else setFailed(true);
    });
    return () => { cancelled = true; };
  }, [id, secret, retry, onInvalid]);

  const hasClaude = models?.some((value) => CLAUDE_MODEL.test(value));
  const preferred = !hasClaude && models?.some((value) => MODEL_HINTS.codex.test(value)) ? "codex" : system === "Linux" ? "claude" : "desktop";
  const client = chosenClient || preferred;
  const hint = MODEL_HINTS[client];
  const model = (models?.includes(selected) && selected) || (hint && models?.find((value) => hint.test(value))) || models?.[0] || "";
  const guide = buildSetup(client, system, window.location.origin, model, mode === "save");
  const clientLabel = CLIENTS.find((entry) => entry.value === client).label;
  const reload = () => { setFailed(false); setModels(null); setRetry((count) => count + 1); };
  return (
    <Card title="Client setup" padding="none" className="min-w-0" action={
      <Button variant="ghost" size="sm" className="min-h-9" iconRight={open ? "expand_less" : "expand_more"} aria-expanded={open} aria-controls="setup-guide" onClick={() => setOpen(!open)}>
        {open ? "Hide guide" : "Show guide"}
      </Button>
    }>
      <section id="setup-guide" hidden={!open} aria-label="Client setup instructions">
        <div className="grid gap-3 p-4 sm:grid-cols-[1fr_0.7fr_1.2fr]">
          <Select label="Client" options={CLIENTS} value={client} onChange={(e) => setClient(e.target.value)} selectClassName="h-11 sm:h-9" />
          <Select label="Operating system" options={SYSTEMS} value={system} onChange={(e) => { setClient(client); setSystem(e.target.value); }} selectClassName="h-11 sm:h-9" />
          <Select label="Model" value={model} placeholder={failed ? "Unavailable" : models ? "No models" : "Loading models..."} disabled={!models?.length || !!guide.alternative} options={models || []} onChange={(e) => setSelected(e.target.value)} selectClassName="h-11 font-mono sm:h-9" />
        </div>
        {guide.note ? (
          <div className="flex flex-wrap items-center gap-3 border-t border-w-10 p-4 text-[13px] text-w-80">
            <p className="min-w-0 flex-1 basis-64">{guide.note}</p>
            {guide.alternative && <Button size="sm" variant="secondary" onClick={() => setClient(guide.alternative)}>Set up {CLIENTS.find((entry) => entry.value === guide.alternative).label}</Button>}
          </div>
        ) : failed || models?.length === 0 ? (
          <div role="status" className="flex flex-wrap items-center gap-3 border-t border-w-10 p-4 text-[13px] text-w-80">
            <span className="material-symbols-outlined text-highlight" aria-hidden="true">info</span>
            <p className="flex-1 basis-48">{failed ? "Could not load your models. Please try again." : "No chat model is available for this key. Ask the sender to enable one, then refresh."}</p>
            <Button size="sm" variant="secondary" icon="refresh" onClick={reload}>{failed ? "Retry" : "Refresh"}</Button>
          </div>
        ) : !models ? (
          <div className="px-4 pb-4" role="status" aria-label="Loading setup"><Skeleton className="h-36 w-full" /></div>
        ) : (
          <div className="grid min-w-0 gap-5 border-t border-w-10 p-4 lg:grid-cols-2 lg:gap-8">
            <div className="flex min-w-0 flex-col items-start gap-4">
              {client === "claude" && <SegmentedControl options={SETUP_MODES} value={mode} onChange={setMode} size="lg" className="max-w-full" />}
              {hint === CLAUDE_MODEL && !CLAUDE_MODEL.test(model) && (
                <p className="text-[13px] leading-5 text-warning">Claude requires a Claude model. If this ID is an alias, ask the sender which model it uses.</p>
              )}
              <ol className="flex min-w-0 flex-col gap-4">
                {guide.steps.map(({ title, text }, index) => (
                  <li key={title} className="flex items-start gap-3">
                    <span className="flex size-6 shrink-0 items-center justify-center border border-w-10 bg-w-5 font-mono text-xs text-highlight" aria-hidden="true">{index + 1}</span>
                    <div className="min-w-0 text-[13px] leading-5">
                      <p className="font-medium text-foreground">{title}</p>
                      <p className="mt-0.5 text-w-70">{text}</p>
                      {index === 0 && (guide.install || guide.docs) && <GuideLink href={guide.install || guide.docs}>{guide.install ? `Get ${client === "desktop" || client === "cowork" ? "Claude Desktop" : clientLabel}` : "Setup docs"}</GuideLink>}
                    </div>
                  </li>
                ))}
              </ol>
            </div>
            <SetupValues key={JSON.stringify([client, system, mode, model, maskedKey])} guide={guide} maskedKey={maskedKey} model={model} busy={busy} fetchKey={fetchKey} />
          </div>
        )}
      </section>
    </Card>
  );
}
