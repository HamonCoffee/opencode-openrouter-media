import fs from "node:fs"
import os from "node:os"
import path from "node:path"

export const DEFAULT_CATALOG_URL = "https://openrouter.ai/api/v1/models"
export const CATALOG_TTL_MS = 24 * 60 * 60 * 1000
export const CACHE_FILENAME = "openrouter-media-models.json"

/** modelID -> subset of ["video", "audio"] it accepts as input. */
export type MediaModelMap = Map<string, string[]>

interface CacheFile {
  fetchedAt: number
  models: Record<string, string[]>
}

export function defaultCacheDir(): string {
  if (process.platform === "win32") {
    return path.join(os.tmpdir(), "opencode")
  }
  return path.join(os.homedir(), ".cache", "opencode")
}

export function cacheFilePath(cacheDir: string): string {
  return path.join(cacheDir, CACHE_FILENAME)
}

/**
 * Extract media-capable models from an OpenRouter /models response.
 * Pure function (unit-testable): keeps only models whose
 * architecture.input_modalities include "video" and/or "audio".
 */
export function parseMediaModels(json: unknown): MediaModelMap {
  const out: MediaModelMap = new Map()
  const data = (json as any)?.data
  if (!Array.isArray(data)) return out
  for (const entry of data) {
    const id = entry?.id
    const mods = entry?.architecture?.input_modalities
    if (typeof id !== "string" || !Array.isArray(mods)) continue
    const lower = mods.filter((m): m is string => typeof m === "string").map((m) => m.toLowerCase())
    const media: string[] = []
    if (lower.includes("video")) media.push("video")
    if (lower.includes("audio")) media.push("audio")
    if (media.length > 0) out.set(id, media)
  }
  return out
}

export function readCache(cacheDir: string): { fetchedAt: number; models: MediaModelMap } | null {
  try {
    const raw = fs.readFileSync(cacheFilePath(cacheDir), "utf8")
    const parsed = JSON.parse(raw) as CacheFile
    if (typeof parsed?.fetchedAt !== "number" || typeof parsed?.models !== "object" || !parsed.models) {
      return null
    }
    const models: MediaModelMap = new Map()
    for (const [id, mods] of Object.entries(parsed.models)) {
      if (Array.isArray(mods)) {
        models.set(id, mods.filter((m): m is string => typeof m === "string"))
      }
    }
    return { fetchedAt: parsed.fetchedAt, models }
  } catch {
    return null
  }
}

export function writeCache(cacheDir: string, models: MediaModelMap, now = Date.now()): void {
  try {
    fs.mkdirSync(cacheDir, { recursive: true })
    const payload: CacheFile = { fetchedAt: now, models: Object.fromEntries(models) }
    fs.writeFileSync(cacheFilePath(cacheDir), JSON.stringify(payload), "utf8")
  } catch (e) {
    console.error("[opencode-openrouter-media] catalog cache write failed:", e)
  }
}

export async function fetchMediaModels(
  url: string = DEFAULT_CATALOG_URL,
  fetchFn: typeof fetch = fetch,
): Promise<MediaModelMap> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 10_000)
  try {
    const res = await fetchFn(url, {
      headers: { accept: "application/json" },
      signal: controller.signal,
    })
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`)
    return parseMediaModels(await res.json())
  } finally {
    clearTimeout(timer)
  }
}

export interface LoadResult {
  models: MediaModelMap
  source: "cache" | "network" | "stale-cache" | "empty"
}

/**
 * Load media models with a 24h disk cache. Fail-open: on any network
 * error, fall back to a stale cache, and finally to an empty map
 * (callers then leave model capabilities untouched).
 */
export async function loadMediaModels(opts: {
  cacheDir: string
  ttlMs?: number
  url?: string
  fetchFn?: typeof fetch
  now?: number
}): Promise<LoadResult> {
  const ttl = opts.ttlMs ?? CATALOG_TTL_MS
  const now = opts.now ?? Date.now()
  const cached = readCache(opts.cacheDir)
  if (cached && now - cached.fetchedAt < ttl) {
    return { models: cached.models, source: "cache" }
  }
  try {
    const models = await fetchMediaModels(opts.url, opts.fetchFn)
    if (models.size > 0) writeCache(opts.cacheDir, models, now)
    return { models, source: "network" }
  } catch (e) {
    console.error("[opencode-openrouter-media] catalog fetch failed, trying stale cache:", e)
    if (cached) return { models: cached.models, source: "stale-cache" }
    return { models: new Map(), source: "empty" }
  }
}
