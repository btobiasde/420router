"use client";

import { useState } from "react";
import { Button } from "@/shared/components/ui";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";

const replaceVars = (text, varMap = {}) =>
  String(text || "").replace(/\{\{(\w+)\}\}/g, (match, key) => (key in varMap ? varMap[key] : match));

function CopyField({ label, value, varMap, copyKey, className = "" }) {
  const { copy } = useCopyToClipboard();
  const [copied, setCopied] = useState(false);
  const resolved = replaceVars(value, varMap);

  const handleCopy = async () => {
    await copy(resolved, copyKey || resolved);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className={`flex flex-col gap-1 min-w-0 ${className}`}>
      {label && <span className="text-xs text-w-70">{label}</span>}
      <div className="flex items-stretch gap-1.5 min-w-0">
        <code className="min-w-0 flex-1 overflow-x-auto whitespace-pre px-2.5 py-1.5 bg-w-5 border border-border  font-mono text-[11px] leading-relaxed">
          {resolved}
        </code>
        <Button variant="secondary" size="sm" onClick={handleCopy} aria-label={`Copy ${label || "value"}`}>
          <span className="material-symbols-outlined text-[14px]">{copied ? "check" : "content_copy"}</span>
        </Button>
      </div>
    </div>
  );
}

function StepBody({ step, varMap }) {
  return (
    <>
      {step.desc && (
        <p className="text-[12px] leading-relaxed text-w-70 mt-0.5">
          {replaceVars(step.desc, varMap)}
        </p>
      )}
      {step.value && <CopyField value={step.value} varMap={varMap} copyKey={`step-${step.step}-value`} className="mt-1.5" />}
      {step.values?.map((value, index) => (
        <CopyField
          key={index}
          value={value}
          varMap={varMap}
          copyKey={`step-${step.step}-value-${index}`}
          className="mt-1.5"
        />
      ))}
      {step.list?.length > 0 && (
        <ul className="mt-1.5 flex flex-col gap-1">
          {step.list.map((item, index) => (
            <li key={index} className="text-[12px] leading-relaxed text-w-70">
              {replaceVars(item, varMap)}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function CodeBlock({ block, varMap, title }) {
  const { copy } = useCopyToClipboard();
  const [copied, setCopied] = useState(false);
  const code = replaceVars(block.code, varMap);

  const handleCopy = async () => {
    await copy(code, "install-guide-code");
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] uppercase tracking-wide text-w-70">{title || block.language}</span>
        <Button variant="ghost" size="sm" onClick={handleCopy}>
          <span className="material-symbols-outlined text-[14px] mr-1">{copied ? "check" : "content_copy"}</span>
          {copied ? "Copied!" : "Copy"}
        </Button>
      </div>
      <pre className="p-3 bg-w-5  border border-border overflow-x-auto">
        <code className="text-[12px] font-mono whitespace-pre">{code}</code>
      </pre>
    </div>
  );
}

export default function InstallGuide({ tool, guide, varMap = {}, defaultOpen = false }) {
  const [open, setOpen] = useState(defaultOpen);
  if (!guide) return null;

  const totalSteps = guide.steps?.length || 0;
  const color = tool?.color || "var(--color-primary)";

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-foreground">
          Installation guide{totalSteps > 0 ? ` (${totalSteps} steps)` : ""}
        </span>
        <Button variant="secondary" size="sm" onClick={() => setOpen(!open)} aria-expanded={open}>
          <span className="material-symbols-outlined text-[14px] mr-1">{open ? "expand_less" : "expand_more"}</span>
          {open ? "Hide guide" : "Show guide"}
        </Button>
      </div>
      {open && (
        <div className="flex flex-col gap-3 p-3 sm:p-4 bg-surface border border-border ">
          {guide.steps?.map((step) => (
            <div key={step.step} className="flex items-start gap-3">
              <div
                className="size-6  flex items-center justify-center shrink-0 text-[11px] font-semibold text-accent-foreground"
                style={{ backgroundColor: color }}
              >
                {step.step}
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-medium text-[13px] text-foreground">{step.title}</p>
                <StepBody step={step} varMap={varMap} />
                {step.docsUrl && (
                  <a href={step.docsUrl} target="_blank" rel="noreferrer" className="inline-block mt-1 text-xs text-foreground hover:underline">
                    Official docs
                  </a>
                )}
              </div>
            </div>
          ))}

          {guide.codeBlocks?.map((block, index) => (
            <CodeBlock key={`block-${index}`} block={block} varMap={varMap} title={block.title} />
          ))}
          {guide.codeBlock && !guide.codeBlocks && <CodeBlock block={guide.codeBlock} varMap={varMap} />}

          {guide.docsUrl && (
            <p className="text-xs text-w-70">
              Docs:{""}
              <a href={guide.docsUrl} target="_blank" rel="noreferrer" className="text-foreground hover:underline">
                {guide.docsUrl}
              </a>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
