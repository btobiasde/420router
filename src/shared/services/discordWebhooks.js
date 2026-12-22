// Delivery to one or several Discord webhooks. A webhook URL is a secret: it
// never appears in an error or a log line.
const WEBHOOK_TIMEOUT_MS = 8000;
const DEFAULT_RETRY_MS = 1000;
const MAX_RETRY_MS = 60 * 1000;

function webhookError(message) {
  const error = new Error(message);
  error.status = 502;
  return error;
}

async function send(url, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WEBHOOK_TIMEOUT_MS);
  try {
    return await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      redirect: "manual",
      signal: controller.signal,
    });
  } catch (error) {
    throw webhookError(error?.name === "AbortError" ? "Discord webhook timed out" : "Discord webhook request failed");
  } finally {
    clearTimeout(timer);
  }
}

async function retryDelayMs(response) {
  const data = await response.json?.().catch(() => null);
  const seconds = Number(data?.retry_after ?? response.headers?.get?.("retry-after"));
  return Number.isFinite(seconds) && seconds >= 0 ? Math.min(seconds * 1000, MAX_RETRY_MS) : DEFAULT_RETRY_MS;
}

export async function postDiscordWebhook(url, body) {
  let response = await send(url, body);
  if (response.status === 429) {
    const delay = await retryDelayMs(response);
    await new Promise((resolve) => setTimeout(resolve, delay));
    response = await send(url, body);
  }
  if (!response.status || response.status < 200 || response.status >= 300) {
    throw webhookError(`Discord webhook returned ${response.status || "a redirect"}`);
  }
}

// Every webhook on its own: one failing or slow target does not hold the others.
export function deliverToWebhooks(webhooks, payloads) {
  return Promise.all(webhooks.map(async ({ id, name, url }) => {
    try {
      for (const payload of payloads) await postDiscordWebhook(url, payload);
      return { id, name, ok: true, message: "Test message sent" };
    } catch (error) {
      return { id, name, ok: false, message: error.message };
    }
  }));
}

export async function sendAlerts(webhooks, payloads, tag) {
  const results = await deliverToWebhooks(webhooks, payloads);
  for (const result of results) {
    if (!result.ok) console.warn(`[${tag}] webhook "${result.name}" failed: ${result.message}`);
  }
}
