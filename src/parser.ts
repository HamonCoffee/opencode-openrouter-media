import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import {
  SUPPORTED_EXT_LIST,
  estimatedBytes,
  extFromMime,
  extFromString,
  isSupportedExt,
  type AttachedMedia,
} from "./media.js"

const EXT_NAMES = SUPPORTED_EXT_LIST.map((e) => e.slice(1)).join("|")
// Lookahead instead of `\b`: `\b` is ASCII-only, so an extension glued to
// a Cyrillic word (`.mp4пожалуйста`) wrongly counted as a boundary, while
// a closing quote after the extension must still match (not a letter).
export const EXT_RE = new RegExp(`\\.(${EXT_NAMES})(?![\\p{L}\\p{N}_])`, "giu")
const EXT_AT_END_RE = new RegExp(`\\.(${EXT_NAMES})(?:[?#].*)?$`, "i")

// NOTE: ':' is intentionally NOT a boundary — it would cut Windows
// drive letters ("C:\...") during the leftward scan. Sentence colons
// are handled by suffix-trimming candidates instead.
const BOUNDARY = new Set([
  '"', "'", "`", "«", "»", "“", "”", "‘", "’", "\n", "\r", ",", ";", "!", "?", "(", ")", "[", "]", "{", "}", "<", ">",
])

export function cleanCandidate(raw: string): string {
  return raw
    .trim()
    .replace(/^@/, "")
    .replace(/^["'`«“”‘’]+|["'`»“”‘’.,!?;:]+$/g, "")
    .trim()
}

export function resolveMedia(raw: string, bases: string[]): string | null {
  const clean = cleanCandidate(raw)
  if (!clean) return null
  const candidates = path.isAbsolute(clean) ? [clean] : bases.map((b) => path.resolve(b, clean))
  for (const p of candidates) {
    try {
      if (fs.statSync(p).isFile()) return p
    } catch {
      // try next candidate
    }
  }
  return null
}

/**
 * Extract raw filename/path candidates from free-form text (no filesystem
 * checks). Quoted segments first, then extension-anchored scans extended
 * leftwards over spaces/Cyrillic; callers resolve candidates against disk.
 * E.g. "Посмотри Запись 2026-12-16 062945.mp4" yields that full segment and
 * progressively shorter suffixes, so resolution can drop prose words.
 */
export function extractTextCandidates(text: string): string[] {
  const candidates: string[] = []

  // Quoted segments first: Explorer's "Copy as path" wraps Windows paths
  // in double quotes (`"C:\...\clip.mp4"`); also accept '...', `...`,
  // «...» and curly quotes, with or without spaces inside the path.
  const quoted = /"([^"\r\n]+)"|'([^'\r\n]+)'|«([^»]+)»|`([^`\r\n]+)`|“([^”\r\n]+)”|‘([^’\r\n]+)’/g
  let q: RegExpExecArray | null
  while ((q = quoted.exec(text)) !== null) {
    const segment = cleanCandidate(q[1] || q[2] || q[3] || q[4] || q[5] || q[6] || "")
    if (segment && EXT_AT_END_RE.test(segment)) candidates.push(segment)
  }

  EXT_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = EXT_RE.exec(text)) !== null) {
    const end = m.index + m[0].length
    let start = m.index
    while (start > 0 && !BOUNDARY.has(text[start - 1] as string)) start--
    const segment = text.slice(start, end)
    const words = segment.split(/\s+/).filter(Boolean)
    for (let i = 0; i < words.length; i++) {
      candidates.push(words.slice(i).join(" "))
    }
  }

  return candidates
}

/** Resolve every candidate in `text` to an existing file (deduped). */
export function findMediaFiles(text: string, bases: string[]): string[] {
  const found = new Set<string>()
  for (const candidate of extractTextCandidates(text)) {
    const resolved = resolveMedia(candidate, bases)
    if (resolved) found.add(resolved)
  }
  return [...found]
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

/** Convert a prompt attachment uri (file://, plain path) to a fs path. */
export function uriToPath(uri: string, bases: string[]): string | null {
  // Unquote first: a locator copied as `"C:\...\clip.mp4"` (or a quoted
  // `file://` uri) must not be resolved as a relative path under a base.
  const trimmed = cleanCandidate(uri)
  if (!trimmed || /^data:/i.test(trimmed)) return null
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) && !/^file:\/\//i.test(trimmed)) {
    return null // remote http(s) uri — not a local file we can read
  }
  let p = trimmed
  if (/^file:/i.test(p)) {
    try {
      p = fileURLToPath(p)
    } catch {
      p = safeDecode(p.replace(/^file:\/+/, "").replace(/^\/([a-zA-Z]:)/, "$1"))
    }
  } else {
    p = safeDecode(p)
  }
  if (path.isAbsolute(p)) return p
  return path.resolve(bases[0] as string, p)
}

export function parseDataUri(uri: string): { mime: string; b64: string } | null {
  const m = uri.match(/^data:([^;,]*);base64,([\s\S]*)$/i)
  if (!m) return null
  return { mime: (m[1] as string).toLowerCase(), b64: m[2] as string }
}

/**
 * Classify one pre-resolution prompt attachment
 * (PromptInput.FileAttachment: `{ uri, source?, name?, description?, mention? }`).
 * Returns the media ref to remember (if any) and whether the item is a
 * supported media file at all (so the caller can strip it from prompt.files).
 */
export function extractAttachedMedia(
  item: any,
  bases: string[],
  maxBytes: number,
): { ref: AttachedMedia | null; isMedia: boolean } {
  // Locators (`uri` / `source.uri`) come before the display `name`: a name
  // is usually just a basename, which resolves against the wrong base
  // directory when the attached file lives elsewhere — and must never
  // shadow the real file:// uri that points at it.
  const strings: string[] = [
    item?.uri,
    item?.source?.uri,
    item?.name,
    item?.mention?.text,
    item?.description,
  ].filter((v): v is string => typeof v === "string" && v.length > 0)

  // Inline data: URI attachment.
  for (const s of strings) {
    if (!/^data:/i.test(s.trim())) continue
    const parsed = parseDataUri(s.trim())
    if (!parsed) continue
    const ext = extFromMime(parsed.mime) ?? strings.map(extFromString).find(Boolean) ?? null
    if (!ext || !isSupportedExt(ext)) continue
    const name = (typeof item?.name === "string" && item.name) || `attachment${ext}`
    if (estimatedBytes(parsed.b64) > maxBytes) {
      console.error(`[opencode-openrouter-media] @media skip too large (inline): ${name}`)
      return { ref: null, isMedia: true }
    }
    return { ref: { dataB64: parsed.b64, name, ext }, isMedia: true }
  }

  // Filesystem attachment. Try every candidate string (locators first); a
  // candidate only wins when it resolves to a real file (checked against
  // ALL bases, not just bases[0]). A path that does not exist here must
  // not shadow a later candidate that does — e.g. `name` is a basename
  // resolved under the project root while `uri` is the real file:// path
  // somewhere else. The first plausible-but-missing path is remembered
  // only as a fail-open fallback (the http hook then fails per file).
  let fallback: AttachedMedia | null = null
  for (const s of strings) {
    if (/^data:/i.test(s.trim())) continue // handled by the inline loop above
    const ext = extFromString(cleanCandidate(s)) ?? extFromMime(item?.mime)
    if (!ext || !isSupportedExt(ext)) continue

    const candidates: string[] = []
    const resolved = resolveMedia(s, bases)
    if (resolved) candidates.push(resolved)
    const byUri = uriToPath(s, bases)
    if (byUri && !candidates.includes(byUri)) candidates.push(byUri)

    for (const p of candidates) {
      let stat: fs.Stats
      try {
        stat = fs.statSync(p)
      } catch {
        continue
      }
      if (!stat.isFile()) continue
      if (stat.size > maxBytes) {
        console.error(
          `[opencode-openrouter-media] @media skip too large (${(stat.size / 1024 / 1024).toFixed(1)} MB): ${path.basename(p)}`,
        )
        return { ref: null, isMedia: true }
      }
      return {
        ref: { path: p, name: path.basename(p), ext: extFromString(p) ?? ext },
        isMedia: true,
      }
    }

    if (!fallback && candidates[0]) {
      fallback = {
        path: candidates[0],
        name: path.basename(candidates[0]),
        ext: extFromString(candidates[0]) ?? ext,
      }
    }
  }

  return fallback ? { ref: fallback, isMedia: true } : { ref: null, isMedia: false }
}
