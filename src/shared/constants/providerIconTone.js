const DARK_MARKS = new Set(["agnes", "anthropic-m", "atria", "chutes", "commandcode", "elevenlabs", "featherless", "forge", "novita", "ollama", "ollama-local", "sambanova", "tavily", "venice", "vercel", "vercel-ai-gateway", "windsurf", "xquik"]);
const LIGHT_MARKS = new Set(["fish-audio", "topaz"]);

export function providerIconToneClass(src) {
  const m = typeof src === "string" ? src.match(/\/providers\/([^/.]+)\.(png|svg)$/i) : null;
  if (!m) return "";
  const id = m[1].toLowerCase();
  if (DARK_MARKS.has(id)) return "logo-mark-dark";
  if (LIGHT_MARKS.has(id)) return "logo-mark-light";
  return "";
}
