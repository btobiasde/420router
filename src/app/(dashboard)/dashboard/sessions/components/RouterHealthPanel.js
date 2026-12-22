"use client";

import PropTypes from "prop-types";
import Card from "@/shared/components/Card";
import { fmtMs, fmtTps, LOOP_LAG_SLOW_MS, ROUTER_SLOW_MS } from "../speed";

function state(router) {
  const lag = router?.loopLagP99Ms;
  const work = router?.lastHour?.routerP90;
  if ((lag != null && lag >= LOOP_LAG_SLOW_MS) || (work != null && work >= ROUTER_SLOW_MS)) {
    return { label: "Router under load", tone: "text-warning", icon: "warning" };
  }
  return { label: "Router healthy", tone: "text-highlight", icon: "check_circle" };
}

function Stat({ label, value, hint }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 border border-w-10 bg-surface px-3 py-2.5" title={hint}>
      <span className="ui-kicker truncate">{label}</span>
      <span className="font-mono text-[15px] tabular-nums text-w-80">{value}</span>
    </div>
  );
}

export default function RouterHealthPanel({ router }) {
  if (!router) return null;
  const st = state(router);
  const hour = router.lastHour || {};
  return (
    <Card
      title="Speed · Last Hour"
      action={
        <span className={`flex items-center gap-1 font-mono text-[11px] uppercase tracking-[0.02em] ${st.tone}`}>
          <span className="material-symbols-outlined text-[14px]" aria-hidden="true">{st.icon}</span>
          {st.label}
        </span>
      }
    >
      <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-px border border-w-10 bg-w-10 sm:grid-cols-4 lg:grid-cols-8">
        <Stat label="Router time p50" value={fmtMs(hour.routerP50)} hint="Time the router itself adds per request (median)" />
        <Stat label="Router time p90" value={fmtMs(hour.routerP90)} hint="Router time for the slowest 10%" />
        <Stat label="First token p50" value={fmtMs(hour.ttftP50)} hint="Anthropic: request sent until first token (median)" />
        <Stat label="First token p90" value={fmtMs(hour.ttftP90)} hint="Anthropic first token for the slowest 10%" />
        <Stat label="Output speed" value={fmtTps(hour.tpsP50)} hint="Median generation speed" />
        <Stat label="Waited on limits" value={fmtMs(hour.waitTotal)} hint="Total time requests waited for limits or other accounts" />
        <Stat label="Loop lag p99" value={fmtMs(router.loopLagP99Ms)} hint="How long the router process was blocked (should stay under 100ms)" />
        <Stat label="CPU / RAM" value={`${router.cpuPctAvg1m ?? "-"}% · ${router.rssMb ?? "-"} MB`} hint="Router process, average of the last minute" />
      </div>
      <p className="text-[11px] text-muted">
        {hour.count ? `${hour.count} requests measured.` : "No requests in the last hour."} Router time is what the router adds; first token and output speed come from Anthropic.
      </p>
      </div>
    </Card>
  );
}

RouterHealthPanel.propTypes = { router: PropTypes.object };
Stat.propTypes = { label: PropTypes.string, value: PropTypes.node, hint: PropTypes.string };
