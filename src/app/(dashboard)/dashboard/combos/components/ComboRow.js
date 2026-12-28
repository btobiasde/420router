"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Badge, Button, Dropdown, Select, Tooltip } from "@/shared/components/ui";
import CapacityBadges from "@/shared/components/CapacityBadges";
import lazyDialog from "@/shared/components/lazyDialog";
import { aggregateComboCapabilities } from "open-sse/providers/capabilities.js";
import { supportsFastMode } from "open-sse/services/fastMode.js";
import { resolveProviderId, AI_PROVIDERS } from "@/shared/constants/providers";
import { formatCompact, formatInt } from "@/shared/utils/format.js";
import { STATE_DOT, stepAccountLabel, stepRule, stepState } from "@/shared/utils/comboStatus";
import SpreadPanel from "./SpreadPanel";

const ModelSelectModal = lazyDialog(() => import("@/shared/components/ModelSelectModal"));
const SmartPolicyModal = lazyDialog(() => import("@/shared/components/SmartPolicyModal"));

export const STRATEGY_OPTIONS = [
  { value: "fallback", label: "Fallback" },
  { value: "spread", label: "Auto Spread" },
  { value: "round-robin", label: "Round Robin" },
  { value: "smart", label: "Smart Router" },
  { value: "fusion", label: "Fusion" },
];

const STRATEGY_DESCRIPTIONS = {
  fallback: "Try the models in order",
  spread: "Agents share the accounts",
  "round-robin": "Rotate across the models",
  smart: "System One picks the model per session",
  fusion: "Panel of models, one judge fuses the answers",
};

export function getPolicyBadgeLabel(strategy = {}) {
  const policy = strategy.smartPolicy || (strategy.sessionSticky === false ? "per-turn" : "smart");
  if (policy === "strict") return "Strict Lock";
  if (policy === "per-turn") return "Per-Turn";
  if (policy === "custom") {
    const raw = strategy.confidenceThreshold;
    const pct = Math.round((raw || 0.8) * (raw && raw <= 1 ? 100 : 1));
    return `Custom ${pct || 80}%`;
  }
  return "Smart 80%";
}

function getRouterModelStatus(routerModel, activeProviders) {
  const effectiveModel = (typeof routerModel === "string" && routerModel.trim())
    ? routerModel.trim()
    : "oc/jev-1.13-free";
  const slashIdx = effectiveModel.indexOf("/");
  const prefix = slashIdx !== -1 ? effectiveModel.slice(0, slashIdx) : effectiveModel;
  const providerId = resolveProviderId(prefix);
  const providerDef = AI_PROVIDERS[providerId];
  const isNoAuth = !!providerDef?.noAuth;

  if (isNoAuth) {
    return { ready: true, label: "Ready (Free)", providerId };
  }

  const isConnected = (activeProviders || []).some((c) => c.provider === providerId && c.isActive !== false);
  if (isConnected) {
    return { ready: true, label: "Connected", providerId };
  }

  return { ready: false, label: "Not configured", providerId };
}

const FAST_MAX_DEPTH = 5;

function fastProviders(models, comboByName, depth = 0) {
  return (models || []).flatMap((model) => {
    if (comboByName[model]) return depth < FAST_MAX_DEPTH ? fastProviders(comboByName[model], comboByName, depth + 1) : [];
    const slash = model.indexOf("/");
    if (slash < 1) return [];
    const provider = resolveProviderId(model.slice(0, slash));
    return supportsFastMode(provider, model.slice(slash + 1)) ? [provider] : [];
  });
}

function fastLabel(providers, enabled) {
  const cost = providers.some((provider) => provider !== "codex")
    ? "Claude bills it to usage credits at 2x the price."
    : "Uses the Codex limits about 2x as fast.";
  return `Fast mode ${enabled ? "on" : "off"}. Same model, faster output. ${cost}`;
}

const CELL = "transition-[background-color,border-color,color,opacity] duration-150 ease-terminal";

export default function ComboRow({ combo, getCaps, comboByName = {}, activeProviders = [], copied, onCopy, onEdit, onDelete, strategy = {}, onSetStrategy, selected = false, onToggleSelect, requests = null, upgrades = [], status = null }) {
  const [expanded, setExpanded] = useState(false);
  const [agentsOpen, setAgentsOpen] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [showJudgeSelect, setShowJudgeSelect] = useState(false);
  const [showRouterSelect, setShowRouterSelect] = useState(false);
  const [showPolicyModal, setShowPolicyModal] = useState(false);
  const menuRef = useRef(null);
  const current = strategy.fallbackStrategy || "fallback";
  const judge = strategy.judgeModel || "";
  const routerModel = strategy.routerModel || "";
  const isFusion = current === "fusion";
  const isSmart = current === "smart";
  const isSpread = current === "spread";
  const hasExtra = isFusion || isSmart;
  const fast = strategy.fast === true;
  const fastCapable = fastProviders(combo.models, comboByName);
  const fastText = fastCapable.length ? fastLabel(fastCapable, fast) : "Fast mode is on, but no model in this combo supports it.";

  useEffect(() => {
    if (!menuOpen) return undefined;
    const close = (event) => {
      if (menuRef.current?.contains(event.target)) return;
      setMenuOpen(false);
    };
    const onKey = (event) => { if (event.key === "Escape") setMenuOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  const comboCaps = aggregateComboCapabilities(combo.models, comboByName, getCaps);
  const steps = combo.steps?.length ? combo.steps : combo.models.map((model) => ({ model }));
  const maxEffort = steps.find((step) => step.maxEffort)?.maxEffort;
  const upgradeByStep = new Map();
  steps.filter((step) => !step.off).forEach((step, index) => {
    const upgrade = upgrades.find((u) => u.index === index);
    if (upgrade) upgradeByStep.set(step, upgrade);
  });
  const capsFor = (model) => (
    comboByName[model]
      ? aggregateComboCapabilities(comboByName[model], comboByName, getCaps)
      : getCaps?.(model)
  );
  const copiedName = copied === `combo-${combo.id}`;

  return (
    <div className={`border-b border-w-5 last:border-b-0 ${CELL} hover:bg-w-2 ${selected ? "bg-w-5" : ""}`}>
      <div className="grid grid-cols-[16px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-3 md:min-h-14 md:grid-cols-[16px_minmax(110px,0.7fr)_minmax(0,1.5fr)_156px_136px_24px] md:gap-3 md:py-1.5">
        <label className="col-start-1 row-start-1 flex cursor-pointer items-center md:col-start-1">
          <input
            type="checkbox"
            checked={selected}
            onChange={onToggleSelect}
            className="size-3.5 accent-foreground"
            aria-label={`Select ${combo.name}`}
          />
        </label>

        <button
          type="button"
          onClick={() => onCopy(combo.name, `combo-${combo.id}`)}
          className="col-start-2 row-start-1 flex min-w-0 items-center gap-1.5 text-left md:col-start-2"
          title="Copy combo name"
          aria-label={`Copy ${combo.name}`}
        >
          <span className="truncate font-mono text-[13px] font-medium text-foreground">{combo.name}</span>
          <span className="material-symbols-outlined shrink-0 text-[13px] text-faint" aria-hidden="true">
            {copiedName ? "check" : "content_copy"}
          </span>
        </button>

        <div className="col-start-3 row-start-1 relative justify-self-end md:col-start-6 md:row-start-1" ref={menuRef}>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            icon="more_horiz"
            aria-label={`Actions for ${combo.name}`}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
          />
          <Dropdown open={menuOpen} align="right">
            <Dropdown.Item onClick={() => { setMenuOpen(false); onCopy(combo.name, `combo-${combo.id}`); }}>
              Copy name
            </Dropdown.Item>
            <Dropdown.Item onClick={() => { setMenuOpen(false); onEdit(); }}>
              Edit
            </Dropdown.Item>
            <Dropdown.Item danger onClick={() => { setMenuOpen(false); onDelete(); }}>
              Delete
            </Dropdown.Item>
          </Dropdown>
        </div>

        <div className="col-span-2 col-start-2 row-start-2 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 md:col-span-1 md:col-start-3 md:row-start-1">
          {steps.length === 0 ? (
            <span className="text-[12px] italic text-muted">No models</span>
          ) : (
            steps.map((step, index) => {
              const { model } = step;
              const upgrade = upgradeByStep.get(step);
              const state = stepState(step, status);
              const accountLabel = stepAccountLabel(step, status);
              const rule = step.off ? "" : stepRule(step, status);
              const tooltipText = upgrade?.kind === "gone"
                ? `${typeof upgrade.gone?.status === "number" ? "No longer served by the provider" : upgrade.gone?.message || "Not available"}${upgrade.suggested ? `. Suggested: ${upgrade.suggested}` : ""}`
                : upgrade?.kind === "upgrade"
                  ? `Newer model available: ${upgrade.suggested}`
                  : "";
              return (
              <span key={`${model}-${index}`} className="inline-flex max-w-full min-w-0 items-center gap-1">
                {index > 0 && (
                  <span className="material-symbols-outlined shrink-0 text-[14px] text-faint" aria-hidden="true">chevron_right</span>
                )}
                <span className={`inline-flex max-w-full min-w-0 items-center gap-1.5 border border-w-10 bg-w-2 px-1.5 py-0.5 ${step.off ? "opacity-50" : ""}`}>
                  <span className="font-mono text-[10px] leading-none text-faint">{index + 1}</span>
                  {state && <span className={`size-1.5 shrink-0 ${STATE_DOT[state.kind]}`} role="img" aria-label={state.label} title={state.label} />}
                  <code className={`truncate font-mono text-[12px] text-w-90 ${step.off ? "line-through" : ""}`} title={model}>{model}</code>
                  {accountLabel && <span className="shrink-0 text-[11px] text-muted" title={state?.label}>{accountLabel}</span>}
                  {rule && (
                    <Tooltip text={`A routing rule sends this to ${rule}`}>
                      <span tabIndex={0} aria-label={`A routing rule sends this to ${rule}`} className="material-symbols-outlined shrink-0 text-[13px] leading-none text-warning">warning</span>
                    </Tooltip>
                  )}
                  {upgrade && (upgrade.kind === "upgrade" || upgrade.kind === "gone") && (
                    <Tooltip text={tooltipText}>
                      <span
                        tabIndex={0}
                        aria-label={tooltipText}
                        className={`material-symbols-outlined shrink-0 text-[13px] leading-none ${upgrade.kind === "gone" ? "text-warning" : "text-highlight"}`}
                      >
                        {upgrade.kind === "gone" ? "warning" : "arrow_upward"}
                      </span>
                    </Tooltip>
                  )}
                  <CapacityBadges caps={capsFor(model)} size={12} />
                </span>
              </span>
              );
            })
          )}
        </div>

        <div className="col-span-2 col-start-2 row-start-3 flex min-w-0 flex-col gap-1 md:col-span-1 md:col-start-4 md:row-start-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <Select
              options={STRATEGY_OPTIONS}
              value={current}
              onChange={(e) => onSetStrategy({ fallbackStrategy: e.target.value })}
              aria-label={`Strategy for ${combo.name}`}
              selectClassName="px-2 text-xs"
              className="min-w-0 flex-1"
            />
            {(fast || fastCapable.length > 0) && (
              <Tooltip text={fastText} position="left">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  icon="bolt"
                  aria-label={`Fast mode for ${combo.name}`}
                  aria-pressed={fast}
                  className={fast ? "bg-w-10 text-highlight hover:text-highlight" : "text-faint"}
                  onClick={() => onSetStrategy({ fast: !fast })}
                />
              </Tooltip>
            )}
            {hasExtra && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                icon={expanded ? "expand_less" : "expand_more"}
                aria-label={expanded ? `Hide ${combo.name} options` : `Show ${combo.name} options`}
                aria-expanded={expanded}
                onClick={() => setExpanded((open) => !open)}
              />
            )}
            {isSpread && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                icon={agentsOpen ? "expand_less" : "expand_more"}
                aria-label={agentsOpen ? `Hide agents of ${combo.name}` : `Show agents of ${combo.name}`}
                aria-expanded={agentsOpen}
                onClick={() => setAgentsOpen((open) => !open)}
              />
            )}
          </div>
          <span className="truncate text-[11px] leading-4 text-muted">{STRATEGY_DESCRIPTIONS[current] || STRATEGY_DESCRIPTIONS.fallback}</span>
        </div>

        <div className="col-span-2 col-start-2 row-start-4 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 whitespace-nowrap md:col-span-1 md:flex-col md:flex-nowrap font-mono text-[11px] text-muted md:col-start-5 md:row-start-1 md:items-start md:justify-self-start">
          {comboCaps ? (
            <span className="inline-flex items-center gap-1">
              <span title={`${formatInt(comboCaps.contextWindow)} tokens`}>ctx {formatCompact(comboCaps.contextWindow)}</span>
              <span className="text-faint" aria-hidden="true">·</span>
              <span title={`${formatInt(comboCaps.maxOutput)} tokens`}>max {formatCompact(comboCaps.maxOutput)}</span>
            </span>
          ) : (
            <span className="text-faint">-</span>
          )}
          {maxEffort && <span title={`Requests above ${maxEffort} are lowered to ${maxEffort}`}>effort up to {maxEffort}</span>}
          {requests !== null && (
            <span className="text-faint" title={`${formatInt(requests)} requests in the last 7 days`}>
              {formatInt(requests)} req / 7d
            </span>
          )}
        </div>

        {isSpread && agentsOpen && (
          <div className="col-span-full min-w-0 border-t border-w-5 pt-2.5 md:col-start-1 md:pb-1.5 md:pl-7">
            <SpreadPanel comboName={combo.name} spread={status?.spread?.[combo.name]} loading={!status} />
          </div>
        )}

        {expanded && hasExtra && (
          <div className="col-span-full flex min-w-0 flex-wrap items-center gap-1.5 border-t border-w-5 pt-2.5 md:col-start-1 md:pl-7">
            {isFusion && (
              <>
                <span className="text-[11px] font-medium text-muted">Judge</span>
                <button
                  type="button"
                  onClick={() => setShowJudgeSelect(true)}
                  className={`inline-flex max-w-full items-center gap-1 border border-dashed border-w-16 px-1.5 py-0.5 font-mono text-[11px] text-foreground hover:border-w-24 hover:bg-w-5 ${CELL}`}
                  title="Pick the model that fuses panel answers"
                  aria-label={`Judge model for ${combo.name}`}
                >
                  <span className="material-symbols-outlined text-[13px]" aria-hidden="true">gavel</span>
                  <span className="truncate">{judge || `Auto: ${combo.models[0] || "first model"}`}</span>
                </button>
                {judge && (
                  <button
                    type="button"
                    onClick={() => onSetStrategy({ judgeModel: "" })}
                    className={`p-0.5 text-muted hover:bg-danger-soft hover:text-danger ${CELL}`}
                    title="Reset judge to Auto"
                    aria-label="Reset judge to Auto"
                  >
                    <span className="material-symbols-outlined text-[13px]" aria-hidden="true">close</span>
                  </button>
                )}
              </>
            )}
            {isSmart && (() => {
              const routerStatus = getRouterModelStatus(routerModel, activeProviders);
              const policyLabel = getPolicyBadgeLabel(strategy);
              return (
                <>
                  <span className="text-[11px] font-medium text-muted">Router</span>
                  <button
                    type="button"
                    onClick={() => setShowRouterSelect(true)}
                    className={`inline-flex max-w-full items-center gap-1 border border-dashed border-w-16 px-1.5 py-0.5 font-mono text-[11px] text-foreground hover:border-w-24 hover:bg-w-5 ${CELL}`}
                    title="Pick the System One model that decides model routing"
                    aria-label={`Router model for ${combo.name}`}
                  >
                    <span className="material-symbols-outlined text-[13px]" aria-hidden="true">psychology</span>
                    <span className="truncate">{routerModel || "Auto: oc/jev-1.13-free"}</span>
                  </button>
                  {routerStatus.ready ? (
                    <Badge variant="success" size="sm" dot>{routerStatus.label}</Badge>
                  ) : (
                    <span className="inline-flex items-center gap-1">
                      <Badge variant="error" size="sm" dot>{routerStatus.label}</Badge>
                      <Link
                        href={`/dashboard/media-providers/systemone/${routerStatus.providerId}`}
                        className="text-[10px] font-medium text-foreground underline hover:opacity-80"
                        title="Configure in Media Providers"
                      >
                        Configure
                      </Link>
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowPolicyModal(true)}
                    className={`inline-flex items-center gap-1 border border-w-10 bg-w-5 px-2 py-0.5 text-[11px] text-foreground hover:border-w-24 hover:bg-w-10 ${CELL}`}
                    title="Configure routing policy and prompt cache retention"
                    aria-label={`Policy for ${combo.name}`}
                  >
                    <span className="material-symbols-outlined text-[13px] text-muted" aria-hidden="true">tune</span>
                    <span className="font-medium">{policyLabel}</span>
                  </button>
                  {routerModel && (
                    <button
                      type="button"
                      onClick={() => onSetStrategy({ routerModel: "" })}
                      className={`p-0.5 text-muted hover:bg-danger-soft hover:text-danger ${CELL}`}
                      title="Reset router to Auto"
                      aria-label="Reset router to Auto"
                    >
                      <span className="material-symbols-outlined text-[13px]" aria-hidden="true">close</span>
                    </button>
                  )}
                </>
              );
            })()}
          </div>
        )}
      </div>

      {showJudgeSelect && (
        <ModelSelectModal
          isOpen={showJudgeSelect}
          onClose={() => setShowJudgeSelect(false)}
          onSelect={(m) => { onSetStrategy({ judgeModel: m?.value || "" }); setShowJudgeSelect(false); }}
          activeProviders={activeProviders}
          title="Select Judge Model"
          addedModelValues={judge ? [judge] : []}
          closeOnSelect={true}
        />
      )}

      {showRouterSelect && (
        <ModelSelectModal
          isOpen={showRouterSelect}
          onClose={() => setShowRouterSelect(false)}
          onSelect={(m) => { onSetStrategy({ routerModel: m?.value || "" }); setShowRouterSelect(false); }}
          activeProviders={activeProviders}
          title="Select System One Router Model"
          kindFilter="systemone"
          addedModelValues={routerModel ? [routerModel] : []}
          closeOnSelect={true}
        />
      )}

      {showPolicyModal && (
        <SmartPolicyModal
          isOpen={showPolicyModal}
          onClose={() => setShowPolicyModal(false)}
          comboName={combo.name}
          currentPolicy={strategy.smartPolicy || (strategy.sessionSticky === false ? "per-turn" : "smart")}
          currentThreshold={strategy.confidenceThreshold ?? 80}
          onSave={onSetStrategy}
        />
      )}
    </div>
  );
}
