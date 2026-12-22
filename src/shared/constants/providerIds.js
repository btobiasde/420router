// Provider ids and UI aliases as plain data, no registry import.
// Header and Sidebar only need these to label routes and pick icons; the full
// provider objects (display, transport, models) stay behind providers.js.
// providerIds.data.js is generated from open-sse/providers/registry:
//   node scripts/build-provider-ids.mjs
export { PROVIDER_IDS, ID_TO_ALIAS, ALIAS_TO_ID } from "./providerIds.data.js";

export const MEDIA_KINDS = [
  { id: "embedding", label: "Embedding", icon: "data_array" },
  { id: "image", label: "Text to image", icon: "brush" },
  { id: "imageToText", label: "Image to text", icon: "image_search" },
  { id: "tts", label: "Text to speech", icon: "record_voice_over" },
  { id: "stt", label: "Speech to text", icon: "mic" },
  { id: "webSearch", label: "Web Search", icon: "travel_explore" },
  { id: "webFetch", label: "Web Fetch", icon: "language" },
  { id: "video", label: "Video", icon: "movie" },
  { id: "music", label: "Music", icon: "music_note" },
  { id: "systemone", label: "System One", icon: "psychology", isNew: true },
];
