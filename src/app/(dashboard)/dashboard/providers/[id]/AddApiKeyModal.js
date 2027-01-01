"use client";

import { useState } from "react";
import PropTypes from "prop-types";
import { Button, Badge, Input, Modal, Select, SegmentedControl } from "@/shared/components/ui";
import { AI_PROVIDERS } from "@/shared/constants/providers";
import { planBulkAdd } from "@/shared/utils/bulkAdd";
import { parseMaxAgents } from "../utils";

const BULK_PLACEHOLDER = `name1|sk-key1\nname2|sk-key2\nsk-key-only-auto-named`;

export default function AddApiKeyModal({ isOpen, provider, providerName, isCompatible, isAnthropic, authType, authHint, website, proxyPools, error, existingNames, onSave, onBulkDone, onClose, restricted = false }) {
  const NONE_PROXY_POOL_VALUE = "__none__";
  const isOllamaLocal = provider === "ollama-local";
  const isCookie = authType === "cookie";
  const isXaiApiKey = provider === "xai" && !isCookie;
  const credentialLabel = isCookie ? "Cookie Value" : provider === "qoder" || provider === "qoder-cn" ? "Personal Access Token (PAT)" : "API Key";
  const credentialPlaceholder = isCookie
    ? (provider === "grok-web" ? "sso=xxxxx... or just the raw value" : "eyJhbGciOi...")
    : (isXaiApiKey ? "xai-..." : provider === "qoder" || provider === "qoder-cn" ? "pt-..." : "");

  const isAzure = provider === "azure";
  const isCloudflareAi = provider === "cloudflare-ai";
  // Capability, not identity: gating this on `provider === "bedrock"` left bedrock-xai with no
  // way to enter a profile at all, which is the same mistake as hardcoding the API-key exemption.
  const usesAwsCredentialForm =
    AI_PROVIDERS?.[provider]?.credentialForm === "aws";
  // Registry-declared: names the providerSpecificData field that stands in for an API key, so
  // a provider whose credential lives outside the key field can be saved without one.
  const apiKeyOptionalWith = AI_PROVIDERS?.[provider]?.apiKeyOptionalWith || null;
  const providerRegions = AI_PROVIDERS?.[provider]?.regions || null;
  const defaultRegion = AI_PROVIDERS?.[provider]?.defaultRegion || providerRegions?.[0]?.id || "";

  const [formData, setFormData] = useState({
    name: "",
    apiKey: "",
    defaultModel: "",
    priority: 1,
    proxyPoolId: NONE_PROXY_POOL_VALUE,
    ollamaHostUrl: "",
    maxAgents: "",
  });
  const [azureData, setAzureData] = useState({
    azureEndpoint: "",
    apiVersion: "2024-10-01-preview",
    deployment: "",
    organization: "",
  });
  const [cloudflareData, setCloudflareData] = useState({ accountId: "" });
  const [bedrockData, setBedrockData] = useState({
    profile: "",
    region: "",
    accessKeyId: "",
    sessionToken: "",
  });
  const [region, setRegion] = useState(defaultRegion);
  const [validating, setValidating] = useState(false);
  const [validationResult, setValidationResult] = useState(null);
  const [saving, setSaving] = useState(false);
  const [cliDetecting, setCliDetecting] = useState(false);
  const [cliDetectError, setCliDetectError] = useState(null);

  const handleCommandCodeAutoImport = async () => {
    setCliDetecting(true);
    setCliDetectError(null);
    try {
      const res = await fetch("/api/oauth/commandcode/auto-import");
      const data = await res.json();
      if (data.found && data.apiKey) {
        setFormData((prev) => ({
          ...prev,
          name: prev.name || data.userName || data.keyName || "CommandCode CLI",
          apiKey: data.apiKey,
        }));
      } else {
        setCliDetectError(data.error || "Could not find Command Code credentials");
      }
    } catch {
      setCliDetectError("Failed to auto-import from Command Code CLI");
    } finally {
      setCliDetecting(false);
    }
  };
  const bulkPlaceholder = isCloudflareAi
    ? `name1|sk-key1|acc123456\nname2|sk-key2|def789012\nsk-key-only-auto-named`
    : provider === "qoder" || provider === "qoder-cn"
      ? `name1|pt-xxxxx\nname2|pt-yyyyy\npt-only-auto-named`
      : BULK_PLACEHOLDER;

  const [mode, setMode] = useState("single"); // "single" | "bulk"
  const [bulkText, setBulkText] = useState("");
  const [bulkResult, setBulkResult] = useState(null); // { success, failed }

  const agentsParsed = parseMaxAgents(formData.maxAgents);
  const agentsError = agentsParsed.valid ? "" : "Enter a whole number above 0.";

  const buildProviderSpecificData = () => {
    let base;
    if (isOllamaLocal && formData.ollamaHostUrl.trim()) {
      base = { baseUrl: formData.ollamaHostUrl.trim() };
    } else if (isAzure) {
      base = {
        azureEndpoint: azureData.azureEndpoint,
        apiVersion: azureData.apiVersion,
        deployment: azureData.deployment,
        organization: azureData.organization,
      };
    } else if (isCloudflareAi) {
      base = { accountId: cloudflareData.accountId };
    } else if (usesAwsCredentialForm) {
      // Only send what the user filled in: an empty `profile` would otherwise select profile
      // mode and shadow static keys, since detectCredentialMode prefers a profile.
      const data = {};
      if (bedrockData.profile.trim()) data.profile = bedrockData.profile.trim();
      if (bedrockData.region.trim()) data.region = bedrockData.region.trim();
      if (bedrockData.accessKeyId.trim()) data.accessKeyId = bedrockData.accessKeyId.trim();
      if (bedrockData.sessionToken.trim()) data.sessionToken = bedrockData.sessionToken.trim();
      base = data;
    } else if (providerRegions && region) {
      base = { region };
    } else {
      base = {};
    }
    const merged = {
      ...base,
      ...(agentsParsed.valid && agentsParsed.value !== null ? { maxAgents: agentsParsed.value } : {}),
    };
    return Object.keys(merged).length ? merged : undefined;
  };

  // One place decides whether the credential requirement is met. The button's disabled state and
  // handleSubmit's early return both read it; encoding the rule twice is what let Save look
  // clickable while silently doing nothing for profile-only Bedrock connections.
  const apiKeySatisfied = () => {
    const psd = buildProviderSpecificData();
    if (apiKeyOptionalWith && psd?.[apiKeyOptionalWith]) return true;
    // AWS static keys are a pair: a secret alone saves a connection that can never sign.
    if (usesAwsCredentialForm) return !!formData.apiKey && !!psd?.accessKeyId;
    return !!formData.apiKey;
  };

  const handleValidate = async () => {
    setValidating(true);
    try {
      const res = await fetch("/api/providers/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, apiKey: formData.apiKey, providerSpecificData: buildProviderSpecificData() }),
      });
      const data = await res.json();
      setValidationResult(data.valid ? "success" : "failed");
    } catch {
      setValidationResult("failed");
    } finally {
      setValidating(false);
    }
  };

  const handleSubmit = async () => {
    if (!provider) return;
    if (!isOllamaLocal && !apiKeySatisfied()) return;
    if (!agentsParsed.valid) return;
    if (!isOllamaLocal) {
      // Non-ollama providers require a name
      if (!formData.name) return;
    }

    const compatibleModel = isCompatible
      ? (formData.defaultModel.trim() || (isAnthropic ? "claude-sonnet-4-5" : "gpt-4o-mini"))
      : undefined;

    setSaving(true);
    try {
      let isValid = false;
      try {
        setValidating(true);
        setValidationResult(null);
        const res = await fetch("/api/providers/validate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ provider, apiKey: formData.apiKey, providerSpecificData: buildProviderSpecificData() }),
        });
        const data = await res.json();
        isValid = !!data.valid;
        setValidationResult(isValid ? "success" : "failed");
      } catch {
        setValidationResult("failed");
      } finally {
        setValidating(false);
      }

      await onSave({
        name: formData.name || (isOllamaLocal ? "Ollama Local" : ""),
        apiKey: formData.apiKey,
        defaultModel: compatibleModel,
        priority: formData.priority,
        proxyPoolId: formData.proxyPoolId === NONE_PROXY_POOL_VALUE ? null : formData.proxyPoolId,
        testStatus: isValid ? "active" : "unknown",
        providerSpecificData: buildProviderSpecificData()
      });
    } finally {
      setSaving(false);
    }
  };

  const handleBulkSubmit = async () => {
    const lines = bulkText.split("\n");
    if (!lines.length) return;
    // Plan collision-free names against existing connections so a generated
    // "Key N" never matches a saved name (which the backend would upsert /
    // overwrite instead of inserting). See bulkAdd.js for the full rationale.
    const plan = planBulkAdd(lines, existingNames, { isCloudflareAi });
    if (!plan.length) return;
    setSaving(true);
    setBulkResult(null);
    let success = 0;
    let failed = 0;
    for (const entry of plan) {
      try {
        // Validate each key before saving so bulk-added connections get a
        // real status (active/unknown) like single adds, instead of a
        // hardcoded "unknown" that never flips until a manual test.
        let isValid = false;
        try {
          const vres = await fetch("/api/providers/validate", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ provider, apiKey: entry.apiKey }),
          });
          const vdata = await vres.json().catch(() => ({}));
          isValid = !!vdata.valid;
        } catch {
          isValid = false;
        }
        const bulkSpecificData = {
          ...(entry.providerSpecificData || {}),
          ...(agentsParsed.value !== null ? { maxAgents: agentsParsed.value } : {}),
        };
        const res = await fetch("/api/providers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            provider,
            apiKey: entry.apiKey,
            name: entry.name,
            priority: 1,
            testStatus: isValid ? "active" : "unknown",
            ...(Object.keys(bulkSpecificData).length ? { providerSpecificData: bulkSpecificData } : {}),
          }),
        });
        if (res.ok) success++;
        else failed++;
      } catch {
        failed++;
      }
    }
    setSaving(false);
    setBulkResult({ success, failed });
    if (success > 0 && onBulkDone) onBulkDone();
  };

  if (!provider) return null;

  return (
    <Modal isOpen={isOpen} title={`Add ${providerName || provider} ${credentialLabel}`} onClose={onClose}>
      <div className="flex flex-col gap-4">
        {/* Mode switcher. Hidden for AWS credentials: bulk lines carry only a key, so a
            Bedrock entry would be saved with no access key id or profile and never work. */}
        {!usesAwsCredentialForm && (
          <SegmentedControl
            size="sm"
            value={mode}
            onChange={(value) => { setMode(value); setBulkResult(null); }}
            options={[
              { value: "single", label: "Single" },
              { value: "bulk", label: "Bulk Add" },
            ]}
          />
        )}

        {mode === "bulk" && (
          <div className="flex flex-col gap-3">
            <p className="text-[12px] text-muted">
              {isCloudflareAi
                ? <>One key per line. Format: <code className="font-mono text-w-70">name|apiKey|accountId</code> or just <code className="font-mono text-w-70">apiKey</code> (auto-named by index).</>
                : provider === "qoder" || provider === "qoder-cn"
                  ? <>One PAT per line. Format: <code className="font-mono text-w-70">name|pt-...</code> or just <code className="font-mono text-w-70">pt-...</code> (auto-named by index).</>
                  : <>One key per line. Format: <code className="font-mono text-w-70">name|apiKey</code> or just <code className="font-mono text-w-70">apiKey</code> (auto-named by index).</>
              }
            </p>
            <textarea
              className="min-h-[140px] w-full resize-y border border-w-10 bg-well p-2.5 font-mono text-[12px] text-foreground placeholder:text-faint hover:border-w-16 focus:border-w-40 focus:outline-none"
              placeholder={bulkPlaceholder}
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
            />
            <Input
              id="add-api-key-max-agents"
              label="Agents at once"
              type="number"
              min="1"
              step="1"
              inputMode="numeric"
              placeholder="No limit"
              value={formData.maxAgents}
              onChange={(e) => setFormData({ ...formData, maxAgents: e.target.value })}
              error={agentsError}
              hint={agentsError ? undefined : "How many requests your plan runs at the same time. Auto Spread fills these places first."}
            />
            {bulkResult && (
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="highlight" size="sm" dot>{bulkResult.success} added</Badge>
                {bulkResult.failed > 0 && <Badge variant="warning" size="sm" dot>{bulkResult.failed} failed</Badge>}
              </div>
            )}
            <div className="flex gap-2">
              <Button onClick={handleBulkSubmit} fullWidth disabled={saving || !bulkText.trim() || !agentsParsed.valid}>
                {saving ? "Adding..." : "Add All Keys"}
              </Button>
              <Button onClick={onClose} variant="ghost" fullWidth>Cancel</Button>
            </div>
          </div>
        )}

        {mode === "single" && (<>
        <Input
          label="Name"
          value={formData.name}
          onChange={(e) => setFormData({ ...formData, name: e.target.value })}
          placeholder={isOllamaLocal ? "Ollama Local" : "Production Key"}
        />
        {isOllamaLocal && (
          <div className="flex gap-2">
            <Input
              label="Ollama Host URL"
              value={formData.ollamaHostUrl}
              onChange={(e) => setFormData({ ...formData, ollamaHostUrl: e.target.value })}
              placeholder="http://localhost:11434"
              className="flex-1"
            />
            <div className="pt-6">
              <Button onClick={handleValidate} disabled={validating || saving} variant="secondary">
                {validating ? "Checking..." : "Check"}
              </Button>
            </div>
          </div>
        )}
        {provider === "commandcode" && !restricted && (
          <div className="flex items-center justify-between gap-3 border border-w-10 bg-well p-3">
            <div>
              <div className="text-[12px] font-medium text-foreground">Command Code CLI detected?</div>
              <div className="text-[12px] text-muted">Import API key directly from ~/.commandcode/auth.json</div>
              {cliDetectError && <div className="mt-1 text-[12px] text-danger">{cliDetectError}</div>}
            </div>
            <Button
              size="sm"
              variant="secondary"
              onClick={handleCommandCodeAutoImport}
              disabled={cliDetecting || saving}
            >
              {cliDetecting ? "Importing..." : "Import from CLI"}
            </Button>
          </div>
        )}
        {!isOllamaLocal && (
          <div className="flex gap-2">
            <Input
              label={credentialLabel}
              type={isCookie ? "text" : "password"}
              value={formData.apiKey}
              onChange={(e) => setFormData({ ...formData, apiKey: e.target.value })}
              placeholder={credentialPlaceholder}
              className="flex-1"
            />
            <div className="pt-6">
              <Button onClick={handleValidate} disabled={!apiKeySatisfied() || validating || saving} variant="secondary">
                {validating ? "Checking..." : "Check"}
              </Button>
            </div>
          </div>
        )}
        {isXaiApiKey && (
          <p className="text-[12px] text-muted">
            Use a direct xAI API key from console.x.ai. This is separate from Grok Build OAuth.
          </p>
        )}
        {isCookie && authHint && (
          <p className="text-[12px] text-muted">
            {authHint}
            {website && (
              <>
                {" "}
                <a href={website} target="_blank" rel="noopener noreferrer" className="text-foreground underline hover:text-w-70">
                  Open {website.replace(/^https?:\/\//, "")}
                </a>
              </>
            )}
          </p>
        )}
            <Input
              id="add-api-key-max-agents"
              label="Agents at once"
              type="number"
              min="1"
              step="1"
              inputMode="numeric"
              placeholder="No limit"
              value={formData.maxAgents}
              onChange={(e) => setFormData({ ...formData, maxAgents: e.target.value })}
              error={agentsError}
              hint={agentsError ? undefined : "How many requests your plan runs at the same time. Auto Spread fills these places first."}
            />
        {providerRegions && (
          <Select
            label="Region"
            value={region}
            onChange={(e) => setRegion(e.target.value)}
            options={providerRegions.map((r) => ({ value: r.id, label: r.label }))}
          />
        )}
        {isCompatible && (
          <Input
            label="Default Model"
            value={formData.defaultModel}
            onChange={(e) => setFormData({ ...formData, defaultModel: e.target.value })}
            placeholder={isAnthropic ? "claude-sonnet-4-5" : "gpt-4o-mini"}
            hint={isAnthropic
              ? "Optional. Empty uses claude-sonnet-4-5."
              : "Optional. Empty uses gpt-4o-mini."}
          />
        )}
        {isOllamaLocal && (
          <p className="text-[12px] text-muted">
            Leave blank to use <code className="font-mono text-w-70">http://localhost:11434</code>. For remote Ollama, enter the full host URL (e.g. <code className="font-mono text-w-70">http://192.168.1.10:11434</code>).
          </p>
        )}
        {validationResult && (
          <Badge variant={validationResult === "success" ? "highlight" : "danger"} dot>
            {validationResult === "success" ? "Valid" : "Invalid"}
          </Badge>
        )}
        {error && (
          <p className="text-[12px] text-danger break-words">{error}</p>
        )}
        {isCompatible && (
          <p className="text-[12px] text-muted">
            Enter the model ID exactly as your compatible endpoint expects it. This model will be saved as the connection default.
          </p>
        )}
        {isCloudflareAi && (
          <div className="border border-w-10 bg-well p-3">
            <h3 className="mb-3 font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">Cloudflare Workers AI</h3>
            <Input
              label="Account ID"
              value={cloudflareData.accountId}
              onChange={(e) => setCloudflareData({ ...cloudflareData, accountId: e.target.value })}
              placeholder="abc123def456..."
            />
            <p className="mt-2 text-[12px] text-muted">
              Find your Account ID in the right sidebar of <a href="https://dash.cloudflare.com" target="_blank" rel="noopener noreferrer" className="text-foreground underline hover:text-w-70">dash.cloudflare.com</a>
            </p>
          </div>
        )}
        {usesAwsCredentialForm && (
          <div className="border border-w-10 bg-well p-3">
            <h3 className="mb-3 font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">AWS Bedrock Credentials</h3>
            <div className="flex flex-col gap-3">
              {!restricted && (
                <Input
                  label="AWS Profile (SSO - recommended)"
                  value={bedrockData.profile}
                  onChange={(e) => setBedrockData({ ...bedrockData, profile: e.target.value })}
                  placeholder="my-sso-profile"
                />
              )}
              <Input
                label="Region"
                value={bedrockData.region}
                onChange={(e) => setBedrockData({ ...bedrockData, region: e.target.value })}
                placeholder="us-east-1"
              />
            </div>
            {!restricted && <p className="mt-2 text-[12px] text-muted">
              Set a profile from <code className="font-mono text-w-70">~/.aws/config</code> and leave the API key empty, then run
              {" "}<code className="font-mono text-w-70">aws sso login --profile {bedrockData.profile || "my-sso-profile"}</code>.
              Credentials refresh automatically.
            </p>}
            <div className="mt-4 flex flex-col gap-3">
              <Input
                label="Access Key ID (only for static keys)"
                value={bedrockData.accessKeyId}
                onChange={(e) => setBedrockData({ ...bedrockData, accessKeyId: e.target.value })}
                placeholder="AKIA..."
              />
              <Input
                label="Session Token (only for temporary ASIA… keys)"
                type="password"
                value={bedrockData.sessionToken}
                onChange={(e) => setBedrockData({ ...bedrockData, sessionToken: e.target.value })}
                placeholder="FwoGZXIvYXdz..."
              />
            </div>
            <p className="mt-2 text-[12px] text-muted">
              For static keys instead: put the AWS <strong>secret</strong> access key in the API Key
              field above and the access key id here. A profile, if set, takes precedence.
            </p>
          </div>
        )}
        {isAzure && (
          <div className="border border-w-10 bg-well p-3">
            <h3 className="mb-3 font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">Azure OpenAI Configuration</h3>
            <div className="flex flex-col gap-3">
              <Input
                label="Azure Endpoint"
                value={azureData.azureEndpoint}
                onChange={(e) => setAzureData({ ...azureData, azureEndpoint: e.target.value })}
                placeholder="https://your-resource.openai.azure.com"
              />
              <Input
                label="Deployment Name"
                value={azureData.deployment}
                onChange={(e) => setAzureData({ ...azureData, deployment: e.target.value })}
                placeholder="gpt-4"
              />
              <Input
                label="API Version"
                value={azureData.apiVersion}
                onChange={(e) => setAzureData({ ...azureData, apiVersion: e.target.value })}
                placeholder="2024-10-01-preview"
              />
              <Input
                label="Organization"
                value={azureData.organization}
                onChange={(e) => setAzureData({ ...azureData, organization: e.target.value })}
                placeholder="Organization ID"
              />
            </div>
          </div>
        )}

        {!restricted && <>
        <Input
          label="Priority"
          type="number"
          value={formData.priority}
          onChange={(e) => setFormData({ ...formData, priority: Number.parseInt(e.target.value) || 1 })}
        />

        <Select
          label="Proxy Pool"
          value={formData.proxyPoolId}
          onChange={(e) => setFormData({ ...formData, proxyPoolId: e.target.value })}
          options={[
            { value: NONE_PROXY_POOL_VALUE, label: "None (direct)" },
            ...(proxyPools || []).map((pool) => ({ value: pool.id, label: pool.name })),
          ]}
          placeholder="None (direct)"
          hint="Optional. Leave this on None and save the key. A proxy pool is not required."
        />
        </>}

        <div className="flex gap-2">
          <Button onClick={handleSubmit} fullWidth disabled={saving || !agentsParsed.valid || (!isOllamaLocal && (!formData.name || !apiKeySatisfied())) || (isAzure && (!azureData.azureEndpoint || !azureData.deployment || !azureData.organization)) || (isCloudflareAi && !cloudflareData.accountId)}>
            {saving ? "Saving..." : "Save"}
          </Button>
          <Button onClick={onClose} variant="ghost" fullWidth>
            Cancel
          </Button>
        </div>
        </>)}
      </div>
    </Modal>
  );
}

AddApiKeyModal.propTypes = {
  isOpen: PropTypes.bool.isRequired,
  provider: PropTypes.string,
  providerName: PropTypes.string,
  isCompatible: PropTypes.bool,
  isAnthropic: PropTypes.bool,
  authType: PropTypes.string,
  authHint: PropTypes.string,
  website: PropTypes.string,
  proxyPools: PropTypes.arrayOf(PropTypes.shape({
    id: PropTypes.string,
    name: PropTypes.string,
  })),
  error: PropTypes.string,
  existingNames: PropTypes.arrayOf(PropTypes.string),
  onSave: PropTypes.func.isRequired,
  onBulkDone: PropTypes.func,
  onClose: PropTypes.func.isRequired,
  restricted: PropTypes.bool,
};
