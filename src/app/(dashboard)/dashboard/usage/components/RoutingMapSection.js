"use client";

import { useState } from "react";
import PropTypes from "prop-types";
import Card from "@/shared/components/Card";
import ProviderTopology from "./ProviderTopology";

export default function RoutingMapSection({ providers = [], activeRequests = [], lastProvider = "", errorProvider = "" }) {
  const [open, setOpen] = useState(false);

  return (
    <Card
      title="Routing map"
      padding="none"
      action={
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          aria-controls="routing-map-panel"
          className="inline-flex h-7 items-center gap-1.5 rounded-none border border-w-10 bg-background px-2.5 text-[13px] font-medium text-w-90 transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:border-w-16 hover:bg-surface hover:text-foreground"
        >
          <span aria-hidden="true" className="material-symbols-outlined text-[14px]">{open ? "expand_less" : "expand_more"}</span>
          {open ? "Hide" : "Show"}
        </button>
      }
    >
      {open ? (
        <div id="routing-map-panel">
          <ProviderTopology
            providers={providers}
            activeRequests={activeRequests}
            lastProvider={lastProvider}
            errorProvider={errorProvider}
          />
        </div>
      ) : (
        <div className="px-4 py-3 text-[12px] text-muted">
          How the router reaches providers, which provider served last and where the active requests are running.
        </div>
      )}
    </Card>
  );
}

RoutingMapSection.propTypes = {
  providers: PropTypes.array,
  activeRequests: PropTypes.array,
  lastProvider: PropTypes.string,
  errorProvider: PropTypes.string,
};
