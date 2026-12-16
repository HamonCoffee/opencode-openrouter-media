import fs from "node:fs"
import path from "node:path"
import { compressMediaFile } from "./ffmpeg.js"
import {
  extFromMime,
  extFromString,
  isSupportedExt,
  partFromBase64,
  type AttachedMedia,
} from "./media.js"
import { cleanCandidate, findMediaFiles, parseDataUri, resolveMedia, uriToPath } from "./parser.js"

export interface InjectOptions {
  maxBytes: number
  /** When true (default), oversized files are compressed via ffmpeg. */
  enableFfmpeg?: boolean
  compressFn?: (input: string, maxBytes: number) => Promise<string | null>
}

async function partFromPath(filePath: string, opts: InjectOptions): Promise<any | null> {
  const ext = path.extname(filePath).toLowerCase()
  if (!isSupportedExt(ext)) return null

  const stat = fs.statSync(filePath)
  if (stat.size > opts.maxBytes) {
    if (opts.enableFfmpeg === false) {
      console.error(
        `[opencode-openrouter-media] skip too large (${(stat.size / 1024 / 1024).toFixed(1)} MB > ${(opts.maxBytes / 1024 / 1024).toFixed(1)} MB, ffmpeg disabled): ${path.basename(filePath)}`,
      )
      return null
    }
    const compress = opts.compressFn ?? compressMediaFile
    const compressed = await compress(filePath, opts.maxBytes)
    if (!compressed) return null
    const cext = path.extname(compressed).toLowerCase()
    const b64 = fs.readFileSync(compressed).toString("base64")
    return partFromBase64(b64, cext, path.basename(compressed))
  }

  const b64 = fs.readFileSync(filePath).toString("base64")
  return partFromBase64(b64, ext, path.basename(filePath))
}

async function partFromRef(ref: AttachedMedia, opts: InjectOptions): Promise<any | null> {
  if (ref.dataB64) {
    return partFromBase64(ref.dataB64, ref.ext, ref.name)
  }
  if (ref.path) return partFromPath(ref.path, opts)
  return null
}

/** Supported-media extension carried by a raw outgoing file part, if any. */
export function rawPartMediaExt(part: any): string | null {
  if (!part || typeof part !== "object") return null
  if (part.type !== "file" && part.type !== "image_url") return null
  const f = part.file && typeof part.file === "object" ? part.file : part
  const dataStrs: string[] = [f.file_data, f.data, f.url, part.url].filter(
    (v): v is string => typeof v === "string",
  )
  for (const d of dataStrs) {
    const parsed = parseDataUri(d)
    if (parsed) {
      const ext = extFromMime(parsed.mime)
      if (ext && isSupportedExt(ext)) return ext
    }
  }
  const ext =
    extFromString(f.filename) ??
    extFromString(f.name) ??
    extFromString(part.filename) ??
    extFromMime(f.mime_type) ??
    extFromMime(f.mime)
  return ext && isSupportedExt(ext) ? ext : null
}

/**
 * Recover a readable media source from a raw outgoing media part that is
 * about to be stripped, when possible. This is the safety net for cases
 * where the prompt hook did not capture the attachment (e.g. OpenCode
 * resolved a bare path in the text into a file part after prompt
 * admission): without it the part would simply be deleted and the video
 * or audio would never reach the model. Inline data: URIs are reused
 * verbatim; filename/path-shaped values are resolved against `bases`.
 */
export function rawPartMediaRef(part: any, bases: string[]): AttachedMedia | null {
  const ext = rawPartMediaExt(part)
  if (!ext) return null
  const f = part.file && typeof part.file === "object" ? part.file : part
  const nameCandidates: string[] = [f.filename, f.name, part.filename, part.name]
    .filter((v): v is string => typeof v === "string" && v.length > 0)
    // Unquote: a filename carried as `"C:\...\clip.mp4"` (Copy as path)
    // must resolve as that path, not as a quoted relative name.
    .map((n) => cleanCandidate(n))
    .filter(Boolean)
  const name =
    nameCandidates.find((n) => extFromString(n)) ?? nameCandidates[0] ?? `attachment${ext}`

  const dataStrs: string[] = [f.file_data, f.data, f.url, part.url].filter(
    (v): v is string => typeof v === "string",
  )
  for (const d of dataStrs) {
    const parsed = parseDataUri(d)
    if (!parsed) continue
    const dataExt = extFromMime(parsed.mime)
    if (dataExt && isSupportedExt(dataExt)) return { dataB64: parsed.b64, name, ext: dataExt }
  }

  // Locators (url/file_data) before display names: a filename is usually
  // just a basename and must not shadow the part's real file:// url.
  const pathCandidates = [...dataStrs, ...nameCandidates]
  for (const rawCandidate of pathCandidates) {
    const candidate = cleanCandidate(rawCandidate)
    if (!candidate || /^data:/i.test(candidate) || /^https?:\/\//i.test(candidate)) continue
    let resolved: string | null = null
    if (/^file:/i.test(candidate)) {
      const p = uriToPath(candidate, bases)
      resolved = p && fs.existsSync(p) ? p : null
    } else {
      resolved = resolveMedia(candidate, bases)
    }
    if (resolved) {
      return {
        path: resolved,
        name: path.basename(resolved),
        ext: path.extname(resolved).toLowerCase() || ext,
      }
    }
  }
  return null
}

/** Exact-content dedupe: is this precise media part already present? */
export function hasExactPart(parts: any[], candidate: any): boolean {
  if (candidate?.type === "video_url") {
    const url = candidate.video_url?.url
    return parts.some((p: any) => p?.type === "video_url" && p.video_url?.url === url)
  }
  if (candidate?.type === "input_audio") {
    const data = candidate.input_audio?.data
    return parts.some((p: any) => p?.type === "input_audio" && p.input_audio?.data === data)
  }
  return false
}

/**
 * Inject media into the LAST user message of an outgoing chat-completions
 * body: `@`-attached refs first, then plain-text filename mentions.
 * Raw file parts for supported media are stripped so OpenCode's own
 * serialization (frames/blobs) is replaced by the native blocks.
 * Oversized files go through ffmpeg compression when enabled.
 * Returns true if the body changed. Fail-open per file.
 */
export async function injectMedia(
  body: any,
  bases: string[],
  attached: AttachedMedia[] = [],
  opts?: InjectOptions,
): Promise<boolean> {
  const options: InjectOptions = opts ?? { maxBytes: 20 * 1024 * 1024 }
  if (!Array.isArray(body?.messages)) return false

  let lastUser: any = null
  for (let i = body.messages.length - 1; i >= 0; i--) {
    if (body.messages[i]?.role === "user") {
      lastUser = body.messages[i]
      break
    }
  }
  if (!lastUser) return false

  let parts: any[]
  if (Array.isArray(lastUser.content)) {
    parts = [...lastUser.content]
  } else if (typeof lastUser.content === "string") {
    parts = [{ type: "text", text: lastUser.content }]
  } else {
    return false
  }

  let changed = false

  // Harvest recoverable sources from raw media parts BEFORE stripping:
  // if the prompt hook missed an attachment, its filename/data in the
  // outgoing part is the last place the media can still be recovered.
  const harvested: AttachedMedia[] = []
  for (const p of parts) {
    if (!rawPartMediaExt(p)) continue
    const ref = rawPartMediaRef(p, bases)
    if (ref) harvested.push(ref)
  }

  // Strip raw media file parts (OpenCode's blob/frame serialization).
  const filtered = parts.filter((p: any) => !rawPartMediaExt(p))
  if (filtered.length !== parts.length) changed = true
  parts = filtered

  const text = parts
    .filter((p: any) => p?.type === "text")
    .map((p: any) => p.text || "")
    .join("\n")

  const sources: AttachedMedia[] = []
  const seenPaths = new Set<string>()
  const seenData = new Set<string>()
  const addSource = (ref: AttachedMedia) => {
    const pathKey = ref.path ? path.resolve(ref.path) : null
    if (pathKey && seenPaths.has(pathKey)) return
    if (ref.dataB64 && seenData.has(ref.dataB64)) return
    if (pathKey) seenPaths.add(pathKey)
    if (ref.path) seenPaths.add(ref.path)
    if (ref.dataB64) seenData.add(ref.dataB64)
    sources.push(ref)
  }
  for (const ref of attached) addSource(ref)
  for (const ref of harvested) {
    // A harvested ref for a part the prompt hook already captured is the
    // same logical attachment (same filename/ext): the attached ref is
    // authoritative, and hasExactPart below still guards identical bytes.
    const alreadyCaptured = attached.some(
      (a) => a.ext === ref.ext && a.name.toLowerCase() === ref.name.toLowerCase(),
    )
    if (!alreadyCaptured) addSource(ref)
  }
  if (text) {
    for (const filePath of findMediaFiles(text, bases)) {
      addSource({
        path: filePath,
        name: path.basename(filePath),
        ext: path.extname(filePath).toLowerCase(),
      })
    }
  }
  if (!sources.length) {
    if (changed) lastUser.content = parts
    return changed
  }

  for (const source of sources) {
    try {
      const part = await partFromRef(source, options)
      if (part && !hasExactPart(parts, part)) {
        parts.push(part)
        changed = true
      }
    } catch (e) {
      console.error(`[opencode-openrouter-media] failed to read ${source.name}:`, e)
    }
  }

  if (changed) lastUser.content = parts
  return changed
}
