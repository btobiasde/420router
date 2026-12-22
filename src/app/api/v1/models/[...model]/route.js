import { getApiKeyBySecret } from "@/lib/localDb";
import { buildModelsList } from "../route.js";
import { getKeyAccessContext, filterModelsListForKey } from "@/sse/services/keyAccess.js";

// URL slug → service kind(s). `web` covers both webSearch and webFetch.
const KIND_SLUG_MAP = {
  "image": ["image"],
  "tts": ["tts"],
  "stt": ["stt"],
  "embedding": ["embedding"],
  "image-to-text": ["imageToText"],
  "web": ["webSearch", "webFetch"],
};

const ALL_KINDS = ["llm", "image", "tts", "stt", "embedding", "imageToText", "webSearch", "webFetch"];

async function resolveApiKeyRecord(request) {
  const auth = request?.headers?.get("authorization") || request?.headers?.get("Authorization") || "";
  const token = auth.replace(/^Bearer\s+/i, "").trim() || request?.headers?.get("x-api-key") || "";
  if (!token) return null;
  try {
    return await getApiKeyBySecret(token);
  } catch {
    return null;
  }
}

export async function OPTIONS() {
  return new Response(null, {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "*",
    },
  });
}

function json(data, options = {}) {
  return Response.json(data, {
    ...options,
    headers: {
      "Access-Control-Allow-Origin": "*",
      ...options.headers,
    },
  });
}

/**
 * GET /v1/models/{kind}        - list by capability (image, tts, stt, embedding, image-to-text, web)
 * GET /v1/models/{id}          - OpenAI retrieve, including dotted ids (gpt-5.6-sol)
 * GET /v1/models/{alias}/{id}  - prefixed retrieve (cc/claude-sonnet-5)
 */
export async function GET(request, { params }) {
  try {
    const { model } = await params;
    const path = Array.isArray(model) ? model : [model];
    const identifier = path.filter(Boolean).join("/");
    const kindFilter = path.length === 1 ? KIND_SLUG_MAP[identifier] : null;
    const keyAccess = await getKeyAccessContext(request);
    const keyRecord = await resolveApiKeyRecord(request);

    if (kindFilter) {
      const data = await filterModelsListForKey(keyAccess, await buildModelsList(kindFilter, { keyRecord }));
      return json({ object: "list", data });
    }

    const catalog = await filterModelsListForKey(keyAccess, await buildModelsList(ALL_KINDS, { keyRecord }));
    const found = catalog.find((m) => {
      if (!m?.id) return false;
      if (m.id === identifier) return true;
      if (m.id.endsWith(`/${identifier}`)) return true;
      const bare = m.id.includes("/") ? m.id.slice(m.id.indexOf("/") + 1) : m.id;
      return bare === identifier;
    });
    if (found) return json(found);

    // A restricted key must not learn about models outside its allow-list.
    if (keyAccess) {
      return json(
        {
          error: {
            message: `The model '${identifier}' does not exist or you do not have access to it.`,
            type: "invalid_request_error",
            code: "model_not_found",
          },
        },
        { status: 404 },
      );
    }

    // Stub so Cursor / Claude Code accept dotted custom ids instead of 404.
    return json({
      id: identifier,
      object: "model",
      owned_by: "9router",
      created: 0,
    });
  } catch (error) {
    console.log("Error fetching model:", error);
    return json(
      { error: { message: error.message, type: "server_error" } },
      { status: 500 },
    );
  }
}
