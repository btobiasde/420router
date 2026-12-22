import { createProviderConnection } from "../../../models/index.js";
import { KiroService } from "./kiro.js";

function formatSocialProvider(provider) {
  return provider.charAt(0).toUpperCase() + provider.slice(1);
}

function buildExpiresAt(expiresIn) {
  const ttlSeconds = Number.isFinite(Number(expiresIn)) ? Number(expiresIn) : 3600;
  return new Date(Date.now() + ttlSeconds * 1000).toISOString();
}

export async function saveKiroOAuthConnection({
  accessToken,
  refreshToken,
  expiresIn,
  profileArn,
  authMethod,
  providerLabel,
  extraProviderData = {},
}) {
  const kiroService = new KiroService();
  const email = kiroService.extractEmailFromJWT(accessToken);

  const connection = await createProviderConnection({
    provider: "kiro",
    authType: "oauth",
    accessToken,
    refreshToken,
    expiresAt: buildExpiresAt(expiresIn),
    email: email || null,
    providerSpecificData: {
      profileArn,
      authMethod,
      provider: providerLabel,
      ...extraProviderData,
    },
    testStatus: "active",
  });

  return {
    id: connection.id,
    provider: connection.provider,
    email: connection.email,
  };
}

export async function exchangeAndSaveKiroSocialConnection({
  code,
  codeVerifier,
  provider = "google",
}) {
  if (!code || !codeVerifier) {
    throw new Error("Missing required social exchange fields");
  }
  if (!["google", "github"].includes(provider)) {
    throw new Error("Invalid provider");
  }

  const kiroService = new KiroService();
  const tokenData = await kiroService.exchangeSocialCode(code, codeVerifier);

  const connection = await saveKiroOAuthConnection({
    accessToken: tokenData.accessToken,
    refreshToken: tokenData.refreshToken,
    expiresIn: tokenData.expiresIn,
    profileArn: tokenData.profileArn,
    authMethod: provider,
    providerLabel: formatSocialProvider(provider),
  });

  return {
    connection,
    tokenData,
  };
}

// IDC (organization) tokens carry clientId/clientSecret/region and refresh via
// the regional AWS OIDC endpoint; social/builder-id tokens use the standard path.
export async function validateAndSaveKiroImportedToken(refreshToken, options = {}) {
  const { clientId, clientSecret, region, profileArn } = options || {};
  const isIdc = !!(clientId && clientSecret);
  const kiroService = new KiroService();
  const idcData = isIdc ? { clientId, clientSecret, region: region || "us-east-1" } : null;
  const tokenData = await kiroService.refreshToken(
    refreshToken,
    isIdc ? { ...idcData, authMethod: "idc" } : {}
  );

  const connection = await saveKiroOAuthConnection({
    accessToken: tokenData.accessToken,
    refreshToken: tokenData.refreshToken || refreshToken,
    expiresIn: tokenData.expiresIn,
    profileArn: profileArn || tokenData.profileArn || null,
    authMethod: isIdc ? "idc" : "imported",
    providerLabel: isIdc ? "Enterprise" : "Imported",
    extraProviderData: idcData || {},
  });

  return {
    connection,
    tokenData,
  };
}
