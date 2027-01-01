"use client";

import { Button, Card, Input, Toggle } from "@/shared/components/ui";

export default function NetworkSection({
  settings,
  loading,
  proxyForm,
  setProxyForm,
  proxyStatus,
  proxyLoading,
  proxyTestLoading,
  updateOutboundProxy,
  testOutboundProxy,
  updateOutboundProxyEnabled,
}) {
  const enabled = settings.outboundProxyEnabled === true;
  return (
    <Card id="network" className="flex h-full scroll-mt-24 flex-col">
      <div className="mb-4 flex items-center gap-3">
        <div className="shrink-0 bg-w-5 p-2 text-icon">
          <span className="material-symbols-outlined text-[20px]">wifi</span>
        </div>
        <h3 className="text-[13px] font-medium tracking-tight">Network</h3>
      </div>

      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium text-foreground">Outbound Proxy</p>
            <p className="text-xs text-w-70">Use a proxy for OAuth and provider requests.</p>
          </div>
          <Toggle
            aria-label="Outbound Proxy"
            checked={enabled}
            onChange={() => updateOutboundProxyEnabled(!enabled)}
            disabled={loading || proxyLoading}
          />
        </div>

        {enabled && (
          <form onSubmit={updateOutboundProxy} className="flex flex-col gap-4 border-t border-w-10 pt-3">
            <Input
              label="Proxy URL"
              placeholder="http://127.0.0.1:7897"
              value={proxyForm.outboundProxyUrl}
              onChange={(e) => setProxyForm((prev) => ({ ...prev, outboundProxyUrl: e.target.value }))}
              hint="Leave empty to use the proxy from the environment, if any."
              disabled={loading || proxyLoading}
            />
            <Input
              label="No Proxy"
              placeholder="localhost,127.0.0.1"
              value={proxyForm.outboundNoProxy}
              onChange={(e) => setProxyForm((prev) => ({ ...prev, outboundNoProxy: e.target.value }))}
              hint="Comma-separated hosts that skip the proxy."
              disabled={loading || proxyLoading}
            />
            <div className="flex flex-col gap-2 border-t border-w-10 pt-3 sm:flex-row sm:items-center">
              <Button
                type="button"
                variant="secondary"
                loading={proxyTestLoading}
                disabled={loading || proxyLoading}
                onClick={testOutboundProxy}
                className="w-full sm:w-auto"
              >
                Test proxy URL
              </Button>
              <Button type="submit" variant="primary" loading={proxyLoading} disabled={loading} className="w-full sm:w-auto">
                Apply
              </Button>
            </div>
          </form>
        )}

        {proxyStatus.message && (
          <p className={`border-t border-w-10 pt-3 text-xs ${proxyStatus.type === "error" ? "text-danger" : "text-highlight"}`}>
            {proxyStatus.message}
          </p>
        )}
      </div>
    </Card>
  );
}
