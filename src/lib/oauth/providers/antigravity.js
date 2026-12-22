import { ANTIGRAVITY_CONFIG, getOAuthClientMetadata } from "../constants/oauth.js";

function managedOnboardTier(data) {
  const tiers = Array.isArray(data?.allowedTiers) ? data.allowedTiers : [];
  const usable = tiers.filter((tier) =>
    tier && typeof tier.id === "string" && tier.id.trim() && tier.userDefinedCloudaicompanionProject !== true
  );
  const chosen = usable.find((tier) => tier.isDefault) || usable[0];
  return chosen ? chosen.id.trim() : "";
}

const antigravity = {
  config: ANTIGRAVITY_CONFIG,
  flowType: "authorization_code",
  buildAuthUrl: (config, redirectUri, state) => {
    const params = new URLSearchParams({
      client_id: config.clientId,
      response_type: "code",
      redirect_uri: redirectUri,
      scope: config.scopes.join(" "),
      state: state,
      access_type: "offline",
      prompt: "consent",
    });
    return `${config.authorizeUrl}?${params.toString()}`;
  },
  exchangeToken: async (config, code, redirectUri) => {
    const response = await fetch(config.tokenUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: config.clientId,
        client_secret: config.clientSecret,
        code: code,
        redirect_uri: redirectUri,
      }),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Token exchange failed: ${error}`);
    }

    return await response.json();
  },
  postExchange: async (tokens) => {
    const loadHeaders = {
      "Authorization": `Bearer ${tokens.access_token}`,
      "Content-Type": "application/json",
      "User-Agent": ANTIGRAVITY_CONFIG.loadCodeAssistUserAgent,
    };
    const metadata = getOAuthClientMetadata();

    const userInfoRes = await fetch(`${ANTIGRAVITY_CONFIG.userInfoUrl}?alt=json`, {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    const userInfo = userInfoRes.ok ? await userInfoRes.json() : {};

    let projectId = "";
    let tierId = "";
    try {
      const loadRes = await fetch(ANTIGRAVITY_CONFIG.loadCodeAssistEndpoint, {
        method: "POST",
        headers: loadHeaders,
        body: JSON.stringify({ metadata }),
      });
      const raw = await loadRes.text();
      if (!loadRes.ok) {
        if (loadRes.status === 403 && raw.includes("validation_url")) {
          throw new Error(raw.slice(0, 800));
        }
        console.log("Failed to load code assist:", loadRes.status);
      } else {
        const data = JSON.parse(raw);
        const project = data.cloudaicompanionProject;
        projectId = typeof project === "string" ? project.trim() : (typeof project?.id === "string" ? project.id.trim() : "");
        tierId = managedOnboardTier(data);
      }
    } catch (e) {
      if (String(e?.message || "").includes("validation_url")) throw e;
      console.log("Failed to load code assist:", e);
    }

    // A missing project has to be created before the connection is saved.
    // Tiers that require a user GCP project are skipped.
    if (!projectId && tierId) {
      for (let i = 0; i < 5 && !projectId; i++) {
        try {
          const onboardRes = await fetch(ANTIGRAVITY_CONFIG.onboardUserEndpoint, {
            method: "POST",
            headers: loadHeaders,
            body: JSON.stringify({ tierId, metadata }),
          });
          if (onboardRes.ok) {
            const result = await onboardRes.json();
            if (result.done === true) {
              const created = result.response?.cloudaicompanionProject;
              projectId = typeof created === "string" ? created.trim() : (typeof created?.id === "string" ? created.id.trim() : "");
              break;
            }
          }
        } catch {
          break;
        }
        await new Promise(resolve => setTimeout(resolve, 2000));
      }
    }

    return { userInfo, projectId };
  },
  mapTokens: (tokens, extra) => ({
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    expiresIn: tokens.expires_in,
    scope: tokens.scope,
    email: extra?.userInfo?.email,
    projectId: extra?.projectId,
  }),
};

export default antigravity;
