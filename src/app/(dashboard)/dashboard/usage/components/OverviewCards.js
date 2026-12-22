"use client";

import PropTypes from "prop-types";
import StatTile from "@/shared/components/StatTile";
import Crosshairs from "@/shared/components/Crosshairs";
import { formatCompact, formatInt, formatUsd } from "@/shared/utils/format";

function CompactValue({ value }) {
  const text = formatCompact(value);
  return <span title={formatInt(value)}>{text}</span>;
}

CompactValue.propTypes = { value: PropTypes.number };

export default function OverviewCards({ stats }) {
  const cost = `~${formatUsd(stats.totalCost)}`;
  return (
    <div className="relative grid min-w-0 grid-cols-1 gap-px border border-w-10 bg-w-10 sm:grid-cols-2 lg:grid-cols-5">
      <Crosshairs />
      <StatTile label="Total Requests" value={<CompactValue value={stats.totalRequests} />} subtitle="Across all keys" active className="min-w-0" />
      <StatTile label="Input Tokens" value={<CompactValue value={stats.totalPromptTokens} />} subtitle="Prompt, cached included" className="min-w-0" />
      <StatTile label="Cached Tokens" value={<CompactValue value={stats.totalCachedTokens} />} subtitle="Served from cache" className="min-w-0" />
      <StatTile label="Output Tokens" value={<CompactValue value={stats.totalCompletionTokens} />} subtitle="Generated output" className="min-w-0" />
      <StatTile label="Est. Cost" value={<span title={cost}>{cost}</span>} subtitle="Estimated, not actual billing" className="min-w-0" />
    </div>
  );
}

OverviewCards.propTypes = {
  stats: PropTypes.object.isRequired,
};
