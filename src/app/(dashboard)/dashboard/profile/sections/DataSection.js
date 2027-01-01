"use client";

import { Button, Card, Toggle } from "@/shared/components/ui";

export default function DataSection({
  loading,
  observabilityEnabled,
  observabilityBusy,
  updateObservabilityEnabled,
  dbLoading,
  dbStatus,
  importFileRef,
  onDownloadBackup,
  onImportBackup,
}) {
  return (
    <>
      <Card id="observability" className="flex h-full scroll-mt-24 flex-col">
        <div className="mb-4 flex items-center gap-3">
          <div className="shrink-0 bg-w-5 p-2 text-icon">
            <span className="material-symbols-outlined text-[20px]">monitoring</span>
          </div>
          <h3 className="text-[13px] font-medium tracking-tight">Observability</h3>
        </div>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium text-foreground">Enable Observability</p>
            <p className="text-xs text-w-70">Record request details for inspection in the logs view</p>
          </div>
          <Toggle
            aria-label="Enable Observability"
            checked={observabilityEnabled}
            onChange={updateObservabilityEnabled}
            disabled={loading || observabilityBusy}
          />
        </div>
      </Card>

      <Card id="database-backup" className="flex h-full scroll-mt-24 flex-col">
        <div className="mb-4 flex items-center gap-3">
          <div className="shrink-0 bg-w-5 p-2 text-icon">
            <span className="material-symbols-outlined text-[20px]">database</span>
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-[13px] font-medium tracking-tight">Database backup</h3>
            <p className="text-xs text-w-70">Export or restore the full database as JSON</p>
          </div>
        </div>
        <div className="flex flex-col gap-3">
          <div className="mt-auto flex flex-col gap-2 sm:flex-row">
            <Button
              variant="secondary"
              icon="download"
              onClick={onDownloadBackup}
              loading={dbLoading}
              disabled={loading}
              className="w-full sm:w-auto"
            >
              Download Backup
            </Button>
            <Button
              variant="outline"
              icon="upload"
              onClick={() => importFileRef.current?.click()}
              loading={dbLoading}
              disabled={loading}
              className="w-full sm:w-auto"
            >
              Import Backup
            </Button>
            <input
              ref={importFileRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={onImportBackup}
            />
          </div>
          {dbStatus.message && (
            <p className={`text-xs ${dbStatus.type === "error" ? "text-danger" : "text-highlight"}`}>{dbStatus.message}</p>
          )}
        </div>
      </Card>
    </>
  );
}
