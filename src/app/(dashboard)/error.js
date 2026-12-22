"use client";

import { useEffect } from "react";
import { Button, EmptyState } from "@/shared/components/ui";

export default function DashboardError({ error }) {
  useEffect(() => {
    console.error("Page failed to render:", error);
  }, [error]);

  return (
    <div role="alert">
      <EmptyState
        icon="refresh"
        title="This page could not be loaded"
        description="The router may have been updated while this tab was open. Reload to get the current version."
        action={<Button icon="refresh" onClick={() => window.location.reload()}>Reload page</Button>}
      />
    </div>
  );
}
