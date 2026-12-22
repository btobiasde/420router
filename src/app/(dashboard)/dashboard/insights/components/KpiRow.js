"use client";

import PropTypes from "prop-types";
import StatTile from "@/shared/components/StatTile";
import Crosshairs from "@/shared/components/Crosshairs";
import { fmtUsd, fmtPct, fmtInt } from "../format";

export default function KpiRow({ data }) {
  const t = data.totals;
  const share = t.cost.withoutSavers > 0 ? t.saved.total / t.cost.withoutSavers : 0;

  return (
    <div className="relative grid min-w-0 grid-cols-1 gap-px border border-w-10 bg-w-10 sm:grid-cols-3">
      <Crosshairs />
      <StatTile label="Saved" value={fmtUsd(t.saved.total)} subtitle={`${fmtPct(share)} below list price`} active className="min-w-0" />
      <StatTile label="Cache hit rate" value={fmtPct(t.cacheHitRate)} subtitle={`${fmtInt(t.requests)} requests`} className="min-w-0" />
      <StatTile label="List-price value" value={fmtUsd(t.cost.actual)} subtitle={`${fmtUsd(t.cost.withoutSavers)} without savers`} className="min-w-0" />
    </div>
  );
}

KpiRow.propTypes = { data: PropTypes.object.isRequired };
