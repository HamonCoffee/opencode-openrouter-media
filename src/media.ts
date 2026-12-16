export const VIDEO_EXT = new Set([".mp4", ".mov", ".webm", ".mkv", ".avi", ".mpeg", ".mpg"])
export const AUDIO_EXT = new Set([".mp3", ".wav", ".ogg", ".m4a", ".flac", ".aac"])
export const SUPPORTED_EXT = new Set([...VIDEO_EXT, ...AUDIO_EXT])

export const MIME: Record<string, string> = {
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".mkv": "video/x-matroska",
  ".avi": "video/x-msvideo",
  ".mpeg": "video/mpeg",
  ".mpg": "video/mpeg",
  ".mp3": "mp3",
  ".wav": "wav",
  ".ogg": "ogg",
  ".m4a": "m4a",
  ".flac": "flac",
  ".aac": "aac",
}

export const EXT_FROM_MIME: Record<string, string> = {
  "video/mp4": ".mp4",
  "video/quicktime": ".mov",
  "video/webm": ".webm",
  "video/x-matroska": ".mkv",
  "video/x-msvideo": ".avi",
  "video/mpeg": ".mpeg",
  "audio/mpeg": ".mp3",
  "audio/mp3": ".mp3",
  "audio/wav": ".wav",
  "audio/x-wav": ".wav",
  "audio/wave": ".wav",
  "audio/ogg": ".ogg",
  "audio/mp4": ".m4a",
  "audio/m4a": ".m4a",
  "audio/x-m4a": ".m4a",
  "audio/flac": ".flac",
  "audio/x-flac": ".flac",
  "audio/aac": ".aac",
  "audio/x-aac": ".aac",
}

/** Extensions ordered longest-first for regex alternation (mpeg before mpg). */
export const SUPPORTED_EXT_LIST = [
  ".mpeg",
  ".mp4",
  ".mov",
  ".webm",
  ".mkv",
  ".avi",
  ".mpg",
  ".mp3",
  ".wav",
  ".ogg",
  ".m4a",
  ".flac",
  ".aac",
]

export interface AttachedMedia {
  /** Absolute filesystem path, when the attachment came from a file. */
  path?: string
  /** Inline base64 payload, when the attachment arrived as a data: URI. */
  dataB64?: string
  mime?: string
  name: string
  ext: string
}

export function isSupportedExt(ext: string): boolean {
  return SUPPORTED_EXT.has(ext)
}

export function isVideoExt(ext: string): boolean {
  return VIDEO_EXT.has(ext)
}

export function isAudioExt(ext: string): boolean {
  return AUDIO_EXT.has(ext)
}

const EXT_AT_END_RE = /\.(mp4|mov|webm|mkv|avi|mpeg|mpg|mp3|wav|ogg|m4a|flac|aac)(?:[?#].*)?$/i

export function extFromString(value: unknown): string | null {
  if (typeof value !== "string") return null
  // Tolerate wrapping quotes (Windows Explorer "Copy as path":
  // `"C:\...\clip.mp4"`) and trailing sentence punctuation — the `$`
  // anchor in EXT_AT_END_RE would otherwise miss a quoted extension.
  const cleaned = value
    .trim()
    .replace(/^["'`“”‘’«]+/, "")
    .replace(/["'`“”‘’».,!?;:]+$/, "")
    .trim()
  const m = cleaned.match(EXT_AT_END_RE)
  return m ? `.${(m[1] as string).toLowerCase()}` : null
}

export function extFromMime(value: unknown): string | null {
  if (typeof value !== "string") return null
  const mime = value.trim().toLowerCase().split(";")[0] as string
  return EXT_FROM_MIME[mime] ?? null
}

export function estimatedBytes(b64: string): number {
  const padding = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0
  return Math.floor((b64.length * 3) / 4) - padding
}

/** Build a native OpenRouter content part from base64 data. */
export function partFromBase64(b64: string, ext: string, name: string): any | null {
  if (VIDEO_EXT.has(ext)) {
    console.error(`[opencode-openrouter-media] +video: ${name}`)
    return { type: "video_url", video_url: { url: `data:${MIME[ext]};base64,${b64}` } }
  }
  if (AUDIO_EXT.has(ext)) {
    console.error(`[opencode-openrouter-media] +audio: ${name}`)
    return { type: "input_audio", input_audio: { data: b64, format: MIME[ext] } }
  }
  return null
}
