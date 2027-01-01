"use client";

import { useState } from "react";
import Link from "next/link";
import { Badge, Button, Select, Tooltip } from "@/shared/components/ui";
import CapacityBadges from "@/shared/components/CapacityBadges";
import RowMenu from "@/shared/components/RowMenu";
import lazyDialog from "@/shared/components/lazyDialog";
import { aggregateComboCapabilities } from "open-sse/providers/capabilities.js";
import { supportsFastMode } from "open-sse/services/fastMode.js";
import { resolveProviderId, AI_PROVIDERS } from "@/shared/constants/providers";
import { formatCompact, formatInt } from "@/shared/utils/format.js";
import { STATE_DOT, stepRule, stepState } from "@/shared/utils/comboStatus";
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
const ACCOUNT_NAMES_SHOWN = 3;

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

function accountNames(step, status) {
  if (!step.accounts?.length) return [];
  const chosen = (status?.accounts || []).filter((account) => step.accounts.includes(account.id));
  const usable = chosen.filter((account) => account.active !== false);
  return usable.length ? usable.map((account) => account.name) : chosen.map((account) => `${account.name} (off)`);
}

const shortTokens = (value) => (value >= 1e6 ? `${Math.round(value / 1e5) / 10}M` : `${Math.round(value / 1000)}K`);

function accountText(step, status) {
  const names = accountNames(step, status);
  if (!names.length) return status && step.accounts?.length ? "Account missing" : "";
  if (names.length <= ACCOUNT_NAMES_SHOWN) return names.join(", ");
  return `${names.slice(0, ACCOUNT_NAMES_SHOWN).join(", ")} +${names.length - ACCOUNT_NAMES_SHOWN}`;
}

function upgradeTooltip(upgrade) {
  if (upgrade.kind === "gone") {
    const reason = typeof upgrade.gone?.status === "number" ? "No longer served by the provider" : upgrade.gone?.message || "Not available";
    return `${reason}${upgrade.suggested ? `. Suggested: ${upgrade.suggested}` : ""}`;
  }
  return `Newer model available: ${upgrade.suggested}`;
}

function StepMarks({ rule, upgrade }) {
  return (
    <>
      {rule && (
        <Tooltip text={`A routing rule sends this to ${rule}`}>
          <span tabIndex={0} aria-label={`A routing rule sends this to ${rule}`} className="material-symbols-outlined shrink-0 text-[13px] leading-none text-warning">warning</span>
        </Tooltip>
      )}
      {upgrade && (upgrade.kind === "upgrade" || upgrade.kind === "gone") && (
        <Tooltip text={upgradeTooltip(upgrade)}>
          <span
            tabIndex={0}
            aria-label={upgradeTooltip(upgrade)}
            className={`material-symbols-outlined shrink-0 text-[13px] leading-none ${upgrade.kind === "gone" ? "text-warning" : "text-highlight"}`}
          >
            {upgrade.kind === "gone" ? "warning" : "arrow_upward"}
          </span>
        </Tooltip>
      )}
    </>
  );
}

const CELL = "transition-[background-color,border-color,color,opacity] duration-150 ease-terminal";

export default function ComboRow({ combo, getCaps, comboByName = {}, activeProviders = [], copied, onCopy, onEdit, onDelete, strategy = {}, onSetStrategy, selected = false, onToggleSelect, requests = null, upgrades = [], status = null }) {
  const [expanded, setExpanded] = useState(false);
  const [agentsToggle, setAgentsToggle] = useState(null);
  const [offOpen, setOffOpen] = useState(false);
  const [showJudgeSelect, setShowJudgeSelect] = useState(false);
  const [showRouterSelect, setShowRouterSelect] = useState(false);
  const [showPolicyModal, setShowPolicyModal] = useState(false);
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
  const spread = status?.spread?.[combo.name];
  const runningAgents = (spread?.agents || []).filter((agent) => agent.running > 0).length;
  const agentsOpen = agentsToggle ?? runningAgents > 0;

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
  const numbered = steps.map((step, index) => ({ step, index }));
  const activeSteps = numbered.filter((item) => !item.step.off);
  const offSteps = numbered.filter((item) => item.step.off);
  const isLongChain = steps.length > 2;

  const stepInfo = ({ step, index }) => {
    const upgrade = upgradeByStep.get(step);
    return {
      step,
      index,
      model: step.model,
      upgrade,
      state: stepState(step, status),
      rule: step.off ? "" : stepRule(step, status),
      accountLabel: accountText(step, status),
      accountTitle: accountNames(step, status).join(", ") || undefined,
    };
  };

  const offToggle = offSteps.length > 0 ? (
    <button
      type="button"
      onClick={() => setOffOpen((open) => !open)}
      aria-expanded={offOpen}
      className={`inline-flex w-fit items-center gap-0.5 text-[11px] leading-4 text-muted hover:text-foreground focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-w-70 ${CELL}`}
    >
      {offSteps.length} step{offSteps.length === 1 ? "" : "s"} off
      <span className="material-symbols-outlined text-[14px] leading-none" aria-hidden="true">{offOpen ? "expand_less" : "expand_more"}</span>
    </button>
  ) : null;

  const renderVertical = (item) => {
    const { step, index, model, upgrade, state, rule, accountLabel, accountTitle } = stepInfo(item);
    return (
      <li
        key={`${model}-${index}`}
        className={`grid grid-cols-[14px_6px_minmax(0,1.5fr)_minmax(0,1fr)] items-center gap-x-2 sm:grid-cols-[14px_6px_minmax(0,1.5fr)_minmax(0,1fr)] ${step.off ? "opacity-50" : ""}`}
      >
        <span className="text-right font-mono text-[10px] leading-none text-faint">{index + 1}</span>
        {state
          ? <span className={`size-1.5 shrink-0 ${STATE_DOT[state.kind]}`} role="img" aria-label={state.label} title={state.label} />
          : <span />}
        <span className="flex min-w-0 items-center gap-1.5">
          <code className={`truncate font-mono text-[12px] text-w-90 ${step.off ? "line-through" : ""}`} title={model}>{model}</code>
          <StepMarks rule={rule} upgrade={upgrade} />
          <CapacityBadges caps={capsFor(model)} size={12} />
        </span>
        <span className="truncate text-[11px] text-muted" title={accountTitle}>{accountLabel}</span>
      </li>
    );
  };

  const renderChip = (item, position) => {
    const { step, index, model, upgrade, state, rule, accountLabel } = stepInfo(item);
    return (
      <span key={`${model}-${index}`} className="inline-flex max-w-full min-w-0 items-center gap-1">
        {position > 0 && (
          <span className="material-symbols-outlined shrink-0 text-[14px] text-faint" aria-hidden="true">chevron_right</span>
        )}
        <span className={`inline-flex max-w-full min-w-0 items-center gap-1.5 border border-w-10 bg-w-2 px-1.5 py-0.5 ${step.off ? "opacity-50" : ""}`}>
          <span className="font-mono text-[10px] leading-none text-faint">{index + 1}</span>
          {state && <span className={`size-1.5 shrink-0 ${STATE_DOT[state.kind]}`} role="img" aria-label={state.label} title={state.label} />}
          <code className={`truncate font-mono text-[12px] text-w-90 ${step.off ? "line-through" : ""}`} title={model}>{model}</code>
          {accountLabel && <span className="shrink-0 text-[11px] text-muted" title={state?.label}>{accountLabel}</span>}
          <StepMarks rule={rule} upgrade={upgrade} />
          <CapacityBadges caps={capsFor(model)} size={12} />
        </span>
      </span>
    );
  };

  return (
    <div className={`border-b border-w-5 last:border-b-0 ${CELL} hover:bg-w-2 ${selected ? "bg-w-5" : ""}`}>
      <div className="grid grid-cols-[16px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-3 md:min-h-14 md:grid-cols-[16px_minmax(110px,0.55fr)_minmax(0,1.6fr)_176px_196px_104px] md:items-start md:gap-3 md:py-2">
        <label className="col-start-1 row-start-1 flex cursor-pointer items-center md:col-start-1 md:pt-1.5">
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
          className="col-start-2 row-start-1 flex min-w-0 items-center gap-1.5 text-left md:col-start-2 md:pt-1"
          title="Copy combo name"
          aria-label={`Copy ${combo.name}`}
        >
          <span className="truncate font-mono text-[13px] font-medium text-foreground">{combo.name}</span>
          <span className="material-symbols-outlined shrink-0 text-[13px] text-faint" aria-hidden="true">
            {copiedName ? "check" : "content_copy"}
          </span>
        </button>

        <div className="col-start-3 row-start-1 flex items-center justify-end gap-0.5 justify-self-end md:col-start-6 md:row-start-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            icon="edit"
            onClick={onEdit}
            aria-label={`Edit ${combo.name}`}
            className="px-2"
          >
            Edit
          </Button>
          <RowMenu
            label={`More actions for ${combo.name}`}
            items={[
              { label: "Copy name", icon: "content_copy", onClick: () => onCopy(combo.name, `combo-${combo.id}`) },
              { label: "Delete", icon: "delete", onClick: onDelete, danger: true },
            ]}
          />
        </div>

        <div className="col-span-2 col-start-2 row-start-2 flex min-w-0 md:col-span-1 md:col-start-3 md:row-start-1 md:pt-1">
          {steps.length === 0 ? (
            <span className="text-[12px] italic text-muted">No models</span>
          ) : isLongChain ? (
            <div className="flex w-full min-w-0 flex-col gap-1">
              <ol className="flex min-w-0 flex-col gap-0.5">
                {activeSteps.map(renderVertical)}
              </ol>
              {offToggle}
              {offOpen && offSteps.length > 0 && (
                <ol className="flex min-w-0 flex-col gap-0.5">
                  {offSteps.map(renderVertical)}
                </ol>
              )}
            </div>
          ) : (
            <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
              {activeSteps.map((item, position) => renderChip(item, position))}
              {offToggle}
              {offOpen && offSteps.map((item) => renderChip(item, 0))}
            </div>
          )}
        </div>

        <div className="col-span-2 col-start-2 row-start-3 flex min-w-0 flex-col gap-1 md:col-span-1 md:col-start-4 md:row-start-1 md:pt-1">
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
                onClick={() => setAgentsToggle(!agentsOpen)}
              />
            )}
          </div>
          <span className="truncate text-[11px] leading-4 text-muted">{STRATEGY_DESCRIPTIONS[current] || STRATEGY_DESCRIPTIONS.fallback}</span>
        </div>

        <div className="col-span-2 col-start-2 row-start-4 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 md:col-span-1 md:col-start-5 md:row-start-1 md:flex-col md:flex-nowrap md:items-start md:gap-0.5 md:pt-1.5 font-mono text-[11px] leading-4 text-muted">
          {comboCaps ? (
            <span title={`${formatInt(comboCaps.contextWindow)} tokens in, ${formatInt(comboCaps.maxOutput)} tokens out`}>
              {shortTokens(comboCaps.contextWindow)} context, {shortTokens(comboCaps.maxOutput)} output
            </span>
          ) : (
            <span className="text-faint">-</span>
          )}
          {maxEffort && <span title={`Requests above ${maxEffort} are lowered to ${maxEffort}`}>effort up to {maxEffort}</span>}
          {requests !== null && (
            <span title={`${formatInt(requests)} requests in the last 7 days`}>
              {requests > 0 ? `${formatInt(requests)} requests, 7 days` : "Not used in 7 days"}
            </span>
          )}
        </div>

        {isSpread && agentsOpen && (
          <div className="col-span-full min-w-0 border-t border-w-5 pt-2.5 md:col-start-1 md:pb-1.5 md:pl-7">
            <SpreadPanel comboName={combo.name} spread={spread} loading={!status} />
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
