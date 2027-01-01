"use client";

import { Button, Card, Input, Toggle } from "@/shared/components/ui";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";
import { cn } from "@/shared/utils/cn";
import { DiscordIdChips } from "../settingsSections";

const MIN_PASSWORD_LENGTH = 8;

const SSO_FIELD_LABELS = {
  entryPoint: "Single Sign-On Service URL",
  issuer: "SP Entity ID / Audience",
  cert: "IdP X.509 Certificate",
  issuerUrl: "Issuer URL",
  clientId: "Client ID",
  clientSecret: "Client Secret",
  scopes: "Scopes",
  loginLabel: "Login Button Label",
};

const AUTH_MODES = [
  { value: "password", desc: "Use only the dashboard password." },
  { value: "sso", desc: "Require SSO for dashboard access." },
  { value: "both", desc: "Allow password or SSO login." },
];

function StatusLine({ status }) {
  if (!status?.message) return null;
  return <p className={`text-xs ${status.type === "error" ? "text-danger" : "text-highlight"}`}>{status.message}</p>;
}

function SsoTestButton({ type, loading, onClick }) {
  return (
    <Button type="button" variant="outline" loading={loading} onClick={onClick} className="w-full sm:w-auto">
      {type === "saml" ? "Test SAML settings" : "Test OIDC settings"}
    </Button>
  );
}

function SsoSaveButton({ type, loading, onClick }) {
  return (
    <Button type="button" variant="primary" loading={loading} onClick={onClick} className="w-full sm:w-auto">
      {type === "saml" ? "Save SAML settings" : "Save OIDC settings"}
    </Button>
  );
}

function SsoActions({ type, saving, testing, onSave, onTest }) {
  return (
    <div className="flex flex-col gap-2 border-t border-w-10 pt-3 sm:flex-row">
      <SsoSaveButton type={type} loading={saving} onClick={onSave} />
      <SsoTestButton type={type} loading={testing} onClick={onTest} />
    </div>
  );
}

function PasswordCard({ settings, passwords, setPasswords, passStatus, passLoading, onSubmit }) {
  const newTooShort = passwords.new.length > 0 && passwords.new.length < MIN_PASSWORD_LENGTH;
  const mismatch = passwords.confirm.length > 0 && passwords.new !== passwords.confirm;
  return (
    <Card id="password" className="flex h-full scroll-mt-24 flex-col">
      <div className="mb-4 flex items-center gap-3">
        <div className="shrink-0 bg-w-5 p-2 text-icon">
          <span className="material-symbols-outlined text-[20px]">shield</span>
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-[13px] font-medium tracking-tight">Password</h3>
          <p className="text-xs text-w-70">{settings.hasPassword ? "Change the dashboard password" : "Set the dashboard password"}</p>
        </div>
      </div>
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        {settings.hasPassword && (
          <Input
            label="Current password"
            type="password"
            autoComplete="current-password"
            placeholder="Enter current password"
            value={passwords.current}
            onChange={(e) => setPasswords({ ...passwords, current: e.target.value })}
            required
          />
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input
            label="New password"
            type="password"
            autoComplete="new-password"
            placeholder="Enter new password"
            value={passwords.new}
            onChange={(e) => setPasswords({ ...passwords, new: e.target.value })}
            error={newTooShort ? "Use at least 8 characters" : ""}
            required
          />
          <Input
            label="Confirm new password"
            type="password"
            autoComplete="new-password"
            placeholder="Confirm new password"
            value={passwords.confirm}
            onChange={(e) => setPasswords({ ...passwords, confirm: e.target.value })}
            error={mismatch ? "Passwords do not match" : ""}
            required
          />
        </div>
        <p className="text-[12px] text-muted">Use at least 8 characters. The dashboard always requires a password to sign in.</p>
        <StatusLine status={passStatus} />
        <div className="mt-auto pt-2">
          <Button type="submit" variant="primary" loading={passLoading} disabled={newTooShort || mismatch} className="w-full sm:w-auto">
            {settings.hasPassword ? "Update Password" : "Set Password"}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function DiscordCard({
  discordConfig,
  setDiscordConfig,
  discordConfigLoading,
  discordConfigStatus,
  discordConfigTestStatus,
  discordConfigTestLoading,
  saveDiscordConfig,
  testDiscordConfig,
  adminIdDraft,
  setAdminIdDraft,
  addAdminId,
  removeAdminId,
  discordRedirectUri,
  discordLogin,
  unlinkDiscord,
}) {
  const env = discordConfig.env || {};
  const { copied, copy } = useCopyToClipboard();
  return (
    <Card id="discord-login" className="flex h-full scroll-mt-24 flex-col">
      <div className="mb-4 flex items-center gap-3">
        <div className="shrink-0 bg-w-5 p-2 text-icon">
          <span className="material-symbols-outlined text-[20px]">forum</span>
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-[13px] font-medium tracking-tight">Discord</h3>
          <p className="text-xs text-w-70">{discordConfig.configured ? "Discord login configured" : "Discord login not configured"}</p>
        </div>
        <Toggle
          aria-label="Discord login"
          checked={discordConfig.enabled}
          onChange={(enabled) => saveDiscordConfig({ discordEnabled: enabled })}
          disabled={discordConfigLoading}
        />
      </div>

      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <Input
            label="Client ID"
            value={discordConfig.clientId}
            onChange={(e) => setDiscordConfig((prev) => ({ ...prev, clientId: e.target.value }))}
            placeholder="Discord application client ID"
            disabled={discordConfigLoading || env.clientId}
          />
          {env.clientId && <p className="text-[11px] text-w-70">Set by environment</p>}
        </div>

        <div className="flex flex-col gap-1">
          <Input
            label="Client Secret"
            type="password"
            value={discordConfig.clientSecret}
            onChange={(e) => setDiscordConfig((prev) => ({ ...prev, clientSecret: e.target.value }))}
            placeholder={discordConfig.configured ? "Replace stored secret" : "Discord application client secret"}
            disabled={discordConfigLoading || env.clientSecret}
          />
          {env.clientSecret ? (
            <p className="text-[11px] text-w-70">Set by environment</p>
          ) : discordConfig.configured ? (
            <p className="text-[11px] text-w-70">A secret is stored. Leave empty to keep it, type to replace it.</p>
          ) : null}
        </div>

        <div className="flex flex-col gap-1">
          <span className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">Admin Discord IDs</span>
          <div className="flex gap-2">
            <Input
              value={adminIdDraft}
              onChange={(e) => setAdminIdDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addAdminId();
                }
              }}
              placeholder="17-20 digits"
              aria-label="Admin Discord ID"
              disabled={discordConfigLoading || env.adminIds}
              className="min-w-0 flex-1"
            />
            <Button
              type="button"
              variant="secondary"
              icon="add"
              onClick={addAdminId}
              disabled={discordConfigLoading || env.adminIds || !adminIdDraft.trim()}
              className="shrink-0"
            >
              Add
            </Button>
          </div>
          <DiscordIdChips ids={discordConfig.adminIds} onRemove={removeAdminId} />
          {env.adminIds && <p className="text-[11px] text-w-70">Set by environment</p>}
        </div>

        <div className="flex flex-col gap-1">
          <span className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">Redirect URI</span>
          <div className="flex items-center gap-2 border border-w-10 bg-w-2 p-2.5">
            <code className="min-w-0 flex-1 break-all font-mono text-[12px] text-foreground">{discordRedirectUri}</code>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              icon={copied ? "check" : "content_copy"}
              onClick={() => copy(discordRedirectUri)}
            >
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
        </div>

        <div className="mt-auto flex flex-col gap-2 pt-3 sm:flex-row sm:items-center">
          <Button
            type="button"
            variant="primary"
            loading={discordConfigLoading}
            onClick={() => saveDiscordConfig()}
            className="w-full sm:w-auto"
          >
            Save
          </Button>
          <Button
            type="button"
            variant="outline"
            loading={discordConfigTestLoading}
            onClick={testDiscordConfig}
            disabled={discordConfigLoading}
            className="w-full sm:w-auto"
          >
            Test configuration
          </Button>
        </div>
        <StatusLine status={discordConfigStatus} />
        <StatusLine status={discordConfigTestStatus} />

        <div className="flex flex-col gap-2 border-t border-w-10 pt-4">
          <p className="text-[13px] font-medium text-foreground">Link your Discord</p>
          <p className="text-xs text-w-70">
            {discordLogin.loadingStatus
              ? "Checking Discord link status..."
              : discordLogin.available
                ? discordLogin.linked
                  ? "Your Discord account is linked."
                  : "Link your Discord account to sign in with Discord."
                : "Discord login is not configured."}
          </p>
          {discordLogin.available && !discordLogin.loadingStatus ? (
            discordLogin.linked ? (
              <div className="flex flex-col justify-between gap-2 border border-w-10 bg-w-2 p-3 sm:flex-row sm:items-center">
                <p className="break-all font-mono text-xs text-w-70">{discordLogin.discordId}</p>
                <Button
                  type="button"
                  variant="outline"
                  loading={discordLogin.loading}
                  onClick={unlinkDiscord}
                  className="w-full text-danger sm:w-auto"
                >
                  Unlink
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                variant="secondary"
                icon="link"
                onClick={() => {
                  window.location.href = "/api/auth/discord/link";
                }}
                className="w-full sm:w-auto"
              >
                Link Discord
              </Button>
            )
          ) : null}
          <StatusLine status={discordLogin.status} />
        </div>
      </div>
    </Card>
  );
}

function SsoCard({
  settings,
  expanded,
  setExpanded,
  ssoTypeTab,
  setSsoTypeTab,
  oidcForm,
  updateOidcForm,
  oidcClientSecret,
  setOidcClientSecret,
  oidcStatus,
  oidcLoading,
  oidcTestLoading,
  oidcTestStatus,
  saveOidcSettings,
  testOidcConnection,
  oidcRedirectUri,
  samlForm,
  updateSamlForm,
  handleIdpMetadataUpload,
  handleCertFileUpload,
  saveSamlSettings,
  testSamlConnection,
  samlStatus,
  samlLoading,
  samlTestLoading,
  samlTestStatus,
  showSamlGuide,
  setShowSamlGuide,
  idpMetadataFileRef,
  certFileRef,
  origin,
  controlsDisabled,
}) {
  const isSaml = ssoTypeTab === "saml";
  const protocolName = isSaml ? "SAML 2.0" : "OIDC";
  const acsUrl = `${origin}/api/auth/saml/acs`;
  const metadataUrl = `${origin}/api/auth/saml/metadata`;
  const issuerValue = samlForm.samlIssuer || "urn:9router:sp";
  const activeProtocol = settings.ssoType === "saml" ? "SAML 2.0" : "OIDC";
  const modeLabel =
    settings.authMode === "sso" || settings.authMode === "oidc" || settings.authMode === "saml"
      ? `${activeProtocol} SSO active`
      : settings.authMode === "both"
        ? `Password + ${activeProtocol} active`
        : "Optional SSO via Okta, Entra ID, Keycloak, or OIDC";
  const currentMode = oidcForm.authMode;
  const modeActive = (value) =>
    value === "password"
      ? currentMode === "password"
      : value === "sso"
        ? currentMode === "sso" || currentMode === "saml" || currentMode === "oidc"
        : currentMode === "both";

  const { copied, copy } = useCopyToClipboard();

  return (
    <Card id="sso" className="scroll-mt-24">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        disabled={controlsDisabled}
        aria-expanded={expanded}
        className="flex w-full items-center gap-3 text-left focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70"
      >
        <div className="shrink-0 bg-w-5 p-2 text-icon">
          <span className="material-symbols-outlined text-[20px]">lock_open</span>
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-[13px] font-medium tracking-tight">Single Sign-On (SSO)</h3>
          <p className="text-xs text-w-70">{modeLabel}</p>
        </div>
        <span className="material-symbols-outlined shrink-0 text-w-70" aria-hidden="true">
          {expanded ? "expand_less" : "expand_more"}
        </span>
      </button>
      {expanded && (
        <div className="mt-4 flex flex-col gap-4">
          <p className="text-xs text-w-70">Use SAML 2.0 or OIDC to sign in to the dashboard.</p>

          <div className="flex flex-col gap-2">
            <span className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">SSO Protocol</span>
            <div className="flex border border-w-10 bg-w-5 p-1">
              {["saml", "oidc"].map((type) => (
                <button
                  key={type}
                  type="button"
                  aria-pressed={ssoTypeTab === type}
                  onClick={() => setSsoTypeTab(type)}
                  className={cn(
                    "flex-1 px-3 py-1.5 text-center text-[13px] font-medium transition-[background-color,border-color,color,opacity] duration-150 ease-terminal focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70",
                    ssoTypeTab === type ? "bg-w-10 text-foreground" : "text-w-70 hover:text-foreground"
                  )}
                >
                  {type === "saml" ? "SAML 2.0" : "OIDC"}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <span className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">Auth Mode</span>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {AUTH_MODES.map((option) => {
                const active = modeActive(option.value);
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => updateOidcForm("authMode", option.value)}
                    className={cn(
                      "border p-3 text-left transition-[background-color,border-color,color,opacity] duration-150 ease-terminal focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70",
                      active ? "border-w-40 bg-w-5" : "border-w-10 bg-transparent hover:bg-w-2"
                    )}
                    disabled={controlsDisabled || oidcLoading || samlLoading}
                  >
                    <p className="text-[13px] font-medium text-foreground">
                      {option.value === "password" ? "Password only" : option.value === "sso" ? `${protocolName} only` : "Both"}
                    </p>
                    <p className="mt-1 text-xs text-w-70">{option.desc}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {isSaml ? (
            <div className="flex flex-col gap-4 border-t border-w-10 pt-3">
              <div className="border border-w-10 bg-w-2">
                <button
                  type="button"
                  aria-expanded={showSamlGuide}
                  onClick={() => setShowSamlGuide((prev) => !prev)}
                  className="flex w-full items-center justify-between gap-2 p-3 text-left transition-[background-color,border-color,color] duration-150 ease-terminal hover:bg-w-2 focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-w-70"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="material-symbols-outlined text-[16px] text-icon" aria-hidden="true">menu_book</span>
                    <div className="min-w-0">
                      <p className="text-[13px] font-medium text-foreground">IdP Setup Guidelines</p>
                      <p className="text-[11px] text-w-70">Steps for AWS IAM Identity Center, Okta, Entra ID, Keycloak, and Authentik</p>
                    </div>
                  </div>
                  <span className="material-symbols-outlined shrink-0 text-[16px] text-w-70" aria-hidden="true">
                    {showSamlGuide ? "expand_less" : "expand_more"}
                  </span>
                </button>

                {showSamlGuide && (
                  <div className="flex flex-col gap-3 border-t border-w-10 p-3 text-xs text-foreground">
                    <div className="border border-w-10 bg-w-2 p-2.5 text-xs text-w-90">
                      <p className="mb-1 flex items-center gap-1.5 font-medium">
                        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">key</span>
                        Required service provider values
                      </p>
                      <ul className="list-disc space-y-1 pl-4 font-mono text-[11px]">
                        <li>
                          <b>ACS URL:</b> <code className="break-all bg-w-5 px-1 py-0.5">{acsUrl}</code>
                        </li>
                        <li>
                          <b>SP Entity ID / Audience URI:</b> <code className="break-all bg-w-5 px-1 py-0.5">{issuerValue}</code>
                        </li>
                        <li>
                          <b>NameID Format:</b> <code className="bg-w-5 px-1 py-0.5">EmailAddress</code> or <code className="bg-w-5 px-1 py-0.5">Unspecified</code>
                        </li>
                      </ul>
                    </div>

                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      <div className="flex flex-col gap-1.5 border border-w-10 bg-w-2 p-3">
                        <p className="flex items-center gap-1.5 font-medium text-foreground">
                          <span className="material-symbols-outlined text-[16px] text-icon" aria-hidden="true">cloud</span> AWS IAM Identity Center
                        </p>
                        <ol className="list-decimal space-y-1 pl-4 text-w-70">
                          <li>Applications, Add application, Add custom SAML 2.0 application.</li>
                          <li>Set the ACS URL to <code className="font-mono text-foreground">{acsUrl}</code>.</li>
                          <li>Set the SAML audience to <code className="font-mono text-foreground">{issuerValue}</code>.</li>
                          <li>Map the Subject email attribute to <code className="font-mono text-foreground">{"${user:email}"}</code>.</li>
                          <li>Download the IAM Identity Center SAML metadata XML and import it below.</li>
                        </ol>
                      </div>

                      <div className="flex flex-col gap-1.5 border border-w-10 bg-w-2 p-3">
                        <p className="flex items-center gap-1.5 font-medium text-foreground">
                          <span className="material-symbols-outlined text-[16px] text-icon" aria-hidden="true">diamond</span> Microsoft Entra ID (Azure AD)
                        </p>
                        <ol className="list-decimal space-y-1 pl-4 text-w-70">
                          <li>Enterprise Applications, New application, Create your own application.</li>
                          <li>Select Single sign-on, then SAML.</li>
                          <li>Identifier (Entity ID): <code className="font-mono text-foreground">{issuerValue}</code></li>
                          <li>Reply URL (ACS): <code className="font-mono text-foreground">{acsUrl}</code></li>
                          <li>Download the Federation Metadata XML or copy the X.509 certificate.</li>
                        </ol>
                      </div>

                      <div className="flex flex-col gap-1.5 border border-w-10 bg-w-2 p-3">
                        <p className="flex items-center gap-1.5 font-medium text-foreground">
                          <span className="material-symbols-outlined text-[16px] text-icon" aria-hidden="true">verified_user</span> Okta / Auth0
                        </p>
                        <ol className="list-decimal space-y-1 pl-4 text-w-70">
                          <li>Applications, Create App Integration, SAML 2.0.</li>
                          <li>Single Sign-On URL: <code className="font-mono text-foreground">{acsUrl}</code></li>
                          <li>Audience URI (SP Entity ID): <code className="font-mono text-foreground">{issuerValue}</code></li>
                          <li>Name ID format: EmailAddress.</li>
                          <li>Download the IdP metadata XML or copy the X.509 certificate.</li>
                        </ol>
                      </div>

                      <div className="flex flex-col gap-1.5 border border-w-10 bg-w-2 p-3">
                        <p className="flex items-center gap-1.5 font-medium text-foreground">
                          <span className="material-symbols-outlined text-[16px] text-icon" aria-hidden="true">shield</span> Keycloak / Authentik
                        </p>
                        <ol className="list-decimal space-y-1 pl-4 text-w-70">
                          <li>Clients, Create client, SAML.</li>
                          <li>Client ID: <code className="font-mono text-foreground">{issuerValue}</code></li>
                          <li>Master SAML Processing URL: <code className="font-mono text-foreground">{acsUrl}</code></li>
                          <li>Export the SAML descriptor XML or copy the IdP certificate PEM.</li>
                        </ol>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex flex-col justify-between gap-3 border border-dashed border-w-10 bg-w-2 p-3 sm:flex-row sm:items-center">
                <div className="min-w-0">
                  <p className="text-[13px] font-medium text-foreground">1-Click IdP Metadata XML Import</p>
                  <p className="text-xs text-w-70">Fill SSO URL, issuer, and certificate from a metadata XML file</p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  icon="upload_file"
                  onClick={() => idpMetadataFileRef.current?.click()}
                  className="w-full sm:w-auto"
                >
                  Upload Metadata XML
                </Button>
                <input
                  ref={idpMetadataFileRef}
                  type="file"
                  accept=".xml,application/xml,text/xml"
                  className="hidden"
                  onChange={handleIdpMetadataUpload}
                />
              </div>

              <div className="grid grid-cols-1 gap-4">
                <Input
                  label={SSO_FIELD_LABELS.entryPoint}
                  placeholder="https://idp.example.com/app/saml/sso/..."
                  value={samlForm.samlEntryPoint}
                  onChange={(e) => updateSamlForm("samlEntryPoint", e.target.value)}
                  disabled={controlsDisabled || samlLoading}
                />
                <Input
                  label={SSO_FIELD_LABELS.issuer}
                  placeholder="urn:9router:sp"
                  value={samlForm.samlIssuer}
                  onChange={(e) => updateSamlForm("samlIssuer", e.target.value)}
                  disabled={controlsDisabled || samlLoading}
                />
                <div className="flex flex-col gap-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor="saml-cert" className="font-mono text-[11px] font-medium uppercase tracking-[0.02em] text-label">
                      {SSO_FIELD_LABELS.cert}
                    </label>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      icon="file_upload"
                      onClick={() => certFileRef.current?.click()}
                    >
                      Upload Certificate
                    </Button>
                    <input
                      ref={certFileRef}
                      type="file"
                      accept=".crt,.pem,.cer,text/plain"
                      className="hidden"
                      onChange={handleCertFileUpload}
                    />
                  </div>
                  <textarea
                    id="saml-cert"
                    rows={4}
                    placeholder="-----BEGIN CERTIFICATE-----&#10;MIIC...&#10;-----END CERTIFICATE-----"
                    value={samlForm.samlCert}
                    onChange={(e) => updateSamlForm("samlCert", e.target.value)}
                    className="w-full border border-w-10 bg-well p-2.5 font-mono text-[12px] text-foreground placeholder:text-faint transition-[background-color,border-color,color,opacity] duration-150 ease-terminal hover:border-w-16 focus:border-w-40 focus:outline-none focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70 disabled:opacity-50"
                    disabled={controlsDisabled || samlLoading}
                  />
                  <p className="text-xs text-w-70">Paste a Base64 certificate or PEM block.</p>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <Input
                    label={SSO_FIELD_LABELS.loginLabel}
                    placeholder="Sign in with SAML SSO"
                    value={samlForm.samlLoginLabel}
                    onChange={(e) => updateSamlForm("samlLoginLabel", e.target.value)}
                    disabled={controlsDisabled || samlLoading}
                  />
                  <Input
                    label="Email Claim Attribute"
                    placeholder="email"
                    value={samlForm.samlAttributeEmail}
                    onChange={(e) => updateSamlForm("samlAttributeEmail", e.target.value)}
                    disabled={controlsDisabled || samlLoading}
                  />
                  <Input
                    label="Display Name Claim"
                    placeholder="name"
                    value={samlForm.samlAttributeName}
                    onChange={(e) => updateSamlForm("samlAttributeName", e.target.value)}
                    disabled={controlsDisabled || samlLoading}
                  />
                </div>
              </div>

              <div className="flex flex-col gap-3 border border-w-10 bg-w-2 p-3 text-xs text-w-70">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium text-foreground">ACS Callback URL</p>
                    <code className="block break-all font-mono text-xs">{acsUrl}</code>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    icon={copied === "acs" ? "check" : "content_copy"}
                    onClick={() => copy(acsUrl, "acs")}
                    className="w-full sm:w-auto"
                  >
                    {copied === "acs" ? "Copied" : "Copy"}
                  </Button>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-w-10 pt-3">
                  <div className="min-w-0">
                    <p className="font-medium text-foreground">SP XML Metadata</p>
                    <code className="block break-all font-mono text-xs">{metadataUrl}</code>
                  </div>
                  <a
                    href={metadataUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    download="420router-sp-metadata.xml"
                    className="inline-flex h-7 items-center gap-1.5 border border-w-10 px-2.5 text-[13px] font-medium text-w-90 transition-[background-color,border-color,color] duration-150 ease-terminal hover:border-w-16 hover:bg-w-5 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-w-70"
                  >
                    <span className="material-symbols-outlined text-[16px]" aria-hidden="true">download</span>
                    Download XML
                  </a>
                </div>
              </div>

              <SsoActions
                type="saml"
                saving={samlLoading}
                testing={samlTestLoading}
                onSave={() => saveSamlSettings(oidcForm.authMode)}
                onTest={testSamlConnection}
              />
              <StatusLine status={samlTestStatus} />
              <StatusLine status={samlStatus} />
            </div>
          ) : (
            <div className="flex flex-col gap-4 border-t border-w-10 pt-3">
              <div className="grid grid-cols-1 gap-4">
                <Input
                  label={SSO_FIELD_LABELS.issuerUrl}
                  placeholder="https://auth.example.com/application/o/420router/"
                  value={oidcForm.oidcIssuerUrl}
                  onChange={(e) => updateOidcForm("oidcIssuerUrl", e.target.value)}
                  disabled={controlsDisabled || oidcLoading}
                />
                <Input
                  label={SSO_FIELD_LABELS.clientId}
                  placeholder="420router-dashboard"
                  value={oidcForm.oidcClientId}
                  onChange={(e) => updateOidcForm("oidcClientId", e.target.value)}
                  disabled={controlsDisabled || oidcLoading}
                />
                <Input
                  label={SSO_FIELD_LABELS.clientSecret}
                  type="password"
                  placeholder="Leave blank to keep existing secret"
                  value={oidcClientSecret}
                  onChange={(e) => setOidcClientSecret(e.target.value)}
                  hint="The secret cannot be shown again after saving."
                  disabled={controlsDisabled || oidcLoading}
                />
                <Input
                  label={SSO_FIELD_LABELS.scopes}
                  placeholder="openid profile email"
                  value={oidcForm.oidcScopes}
                  onChange={(e) => updateOidcForm("oidcScopes", e.target.value)}
                  disabled={controlsDisabled || oidcLoading}
                />
                <Input
                  label={SSO_FIELD_LABELS.loginLabel}
                  placeholder="Sign in with OIDC"
                  value={oidcForm.oidcLoginLabel}
                  onChange={(e) => updateOidcForm("oidcLoginLabel", e.target.value)}
                  disabled={controlsDisabled || oidcLoading}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border border-w-10 bg-w-2 p-3 text-xs text-w-70">
                <div className="min-w-0">
                  <p className="mb-1 font-medium text-foreground">Redirect URI</p>
                  <code className="block break-all font-mono">{oidcRedirectUri}</code>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  icon={copied === "oidc" ? "check" : "content_copy"}
                  onClick={() => copy(oidcRedirectUri, "oidc")}
                  className="w-full sm:w-auto"
                >
                  {copied === "oidc" ? "Copied" : "Copy"}
                </Button>
              </div>

              <SsoActions
                type="oidc"
                saving={oidcLoading}
                testing={oidcTestLoading}
                onSave={() => saveOidcSettings()}
                onTest={testOidcConnection}
              />
              <StatusLine status={oidcTestStatus} />
              <StatusLine status={oidcStatus} />
            </div>
          )}

          {settings.authMode === "oidc" || settings.authMode === "saml" || settings.authMode === "sso" ? (
            <p className="text-xs text-warning">
              SSO login ({activeProtocol}) is active. Password login is disabled until you switch back.
            </p>
          ) : null}

          {settings.authMode === "both" && (
            <p className="text-xs text-warning">Password and SSO login ({activeProtocol}) are both active.</p>
          )}
        </div>
      )}
    </Card>
  );
}

export default function SecuritySection({
  settings,
  loading,
  passwords,
  setPasswords,
  passStatus,
  passLoading,
  handlePasswordChange,
  discordConfig,
  setDiscordConfig,
  discordConfigLoading,
  discordConfigStatus,
  discordConfigTestStatus,
  discordConfigTestLoading,
  saveDiscordConfig,
  testDiscordConfig,
  adminIdDraft,
  setAdminIdDraft,
  addAdminId,
  removeAdminId,
  discordRedirectUri,
  discordLogin,
  unlinkDiscord,
  ...ssoProps
}) {
  return (
    <>
      <PasswordCard
        settings={settings}
        passwords={passwords}
        setPasswords={setPasswords}
        passStatus={passStatus}
        passLoading={passLoading}
        onSubmit={handlePasswordChange}
      />
      <DiscordCard
        discordConfig={discordConfig}
        setDiscordConfig={setDiscordConfig}
        discordConfigLoading={discordConfigLoading}
        discordConfigStatus={discordConfigStatus}
        discordConfigTestStatus={discordConfigTestStatus}
        discordConfigTestLoading={discordConfigTestLoading}
        saveDiscordConfig={saveDiscordConfig}
        testDiscordConfig={testDiscordConfig}
        adminIdDraft={adminIdDraft}
        setAdminIdDraft={setAdminIdDraft}
        addAdminId={addAdminId}
        removeAdminId={removeAdminId}
        discordRedirectUri={discordRedirectUri}
        discordLogin={discordLogin}
        unlinkDiscord={unlinkDiscord}
      />
      <SsoCard settings={settings} controlsDisabled={loading} {...ssoProps} />
    </>
  );
}
