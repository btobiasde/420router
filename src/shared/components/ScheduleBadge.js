"use client";

import PropTypes from "prop-types";
import Badge from "./Badge";
import Tooltip from "./Tooltip";

export default function ScheduleBadge({ state }) {
  if (!state) return null;
  return (
    <Tooltip text={state.label}>
      <Badge size="sm" variant={state.open ? "highlight" : "neutral"} icon="schedule">{state.open ? "In hours" : "Off hours"}</Badge>
    </Tooltip>
  );
}

ScheduleBadge.propTypes = { state: PropTypes.shape({ open: PropTypes.bool, label: PropTypes.string }) };
