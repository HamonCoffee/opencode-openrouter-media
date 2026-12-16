import { Plugin } from "@opencode/plugin"
import {
  defaultCacheDir,
  loadMediaModels,
  readCache,
  type MediaModelMap,
} from "./catalog.js"
import { DeliveryTracker, messageSignature } from "./delivery.js"
import { injectMedia } from "./inject.js"
import type { AttachedMedia } from "./media.js"
import { extractAttachedMedia } from "./parser.js"

const DEFAULT_MAX_BYTES = 20 * 1024 * 1024
const LOG = "[opencode-openrouter-media]"

interface PluginSettings {
  maxBytes: number
  cacheDir: string
  cacheTtlMs: number
  enableFfmpeg: boolean
  debug: boolean
}

function parseSettings(options: unknown): PluginSettings {
  const o = (options ?? {}) as Record<string, unknown>
  const rawMax = o.maxBytes
  const maxBytes =
    typeof rawMax === "number" && Number.isFinite(rawMax) && rawMax > 0
      ? Math.floor(rawMax)
      : typeof rawMax === "string" && Number(rawMax) > 0
        ? Math.floor(Number(rawMax))
        : DEFAULT_MAX_BYTES
  const cacheDir = typeof o.cacheDir === "string" && o.cacheDir ? o.cacheDir : defaultCacheDir()
  const rawTtl = o.cacheTtlMs
  const cacheTtlMs =
    typeof rawTtl === "number" && Number.isFinite(rawTtl) && rawTtl >= 0
      ? Math.floor(rawTtl)
      : typeof rawTtl === "string" && Number(rawTtl) >= 0
        ? Math.floor(Number(rawTtl))
        : 24 * 60 * 60 * 1000
  const enableFfmpeg = o.ffmpeg !== false
  const debug = o.debug === true
  return { maxBytes, cacheDir, cacheTtlMs, enableFfmpeg, debug }
}

/** Best-effort providerID from a session record (any known shape). */
function providerIDOf(info: any): string | undefined {
  const candidates = [info?.model?.providerID, info?.data?.model?.providerID, info?.model?.provider]
  for (const c of candidates) {
    if (typeof c === "string" && c) return c
  }
  return undefined
}

/** One-line, capped rendering for debug logs (never dump base64 bodies). */
function short(value: unknown, max = 180): string {
  if (typeof value !== "string") return String(value ?? "")
  const redacted = value.replace(/data:[^;,]*;base64,[A-Za-z0-9+/=]+/g, "data:<base64>")
  return redacted.length > max ? `${redacted.slice(0, max)}…` : redacted
}

function describePart(part: any): string {
  if (!part || typeof part !== "object") return String(part)
  const f = part.file && typeof part.file === "object" ? part.file : part
  const bits = [String(part.type ?? "?")]
  const name = f.filename ?? f.name ?? part.filename
  if (typeof name === "string") bits.push(`name=${short(name, 80)}`)
  const mime = f.mime_type ?? f.mime
  if (typeof mime === "string") bits.push(`mime=${mime}`)
  const data = [f.file_data, f.data, f.url, part.url].find((v) => typeof v === "string")
  if (typeof data === "string") bits.push(`data=${short(data, 80)}`)
  return bits.join(" ")
}

function lastUserSummary(json: any): string {
  if (!Array.isArray(json?.messages)) return "no-messages"
  for (let i = json.messages.length - 1; i >= 0; i--) {
    const msg = json.messages[i]
    if (msg?.role !== "user") continue
    if (typeof msg.content === "string") return `text=${short(msg.content, 240)}`
    if (Array.isArray(msg.content)) return msg.content.map(describePart).join(" | ")
    return `content=${String(msg.content)}`
  }
  return "no-user-message"
}

function mapsEqual(a: MediaModelMap, b: MediaModelMap): boolean {
  if (a.size !== b.size) return false
  for (const [k, v] of a) {
    const bv = b.get(k)
    if (!bv || bv.length !== v.length || bv.some((x, i) => x !== v[i])) return false
  }
  return true
}

export default Plugin.define({
  id: "opencode-openrouter-media",
  async setup(ctx) {
    const settings = parseSettings(ctx.options)
    const bases = [String(ctx.location.directory || process.cwd()), process.cwd()]
    const dbg = (...args: unknown[]) => {
      if (settings.debug) console.error(`${LOG} [debug]`, ...args)
    }
    console.error(`${LOG} loaded (base: ${bases[0]}, maxBytes: ${settings.maxBytes})`)

    // --- Auto-detected OpenRouter media models -------------------------------
    // Synchronous cache read first so the transform below can replay with
    // data immediately; a background refresh follows (24h TTL, fail-open).
    const state: { mediaModels: MediaModelMap } = {
      mediaModels: readCache(settings.cacheDir)?.models ?? new Map(),
    }

    await ctx.model.transform((editor) => {
      try {
        for (const model of editor.list("openrouter") as any[]) {
          const mods =
            state.mediaModels.get(String(model.id)) ?? state.mediaModels.get(String(model.modelID))
          if (!mods?.length) continue
          const input = new Set<string>(Array.isArray(model.capabilities?.input) ? model.capabilities.input : [])
          for (const m of mods) input.add(m)
          model.capabilities.input = [...input]
        }
      } catch (e) {
        console.error(`${LOG} model transform failed (continuing without it):`, e)
      }
    })

    dbg(`catalog cache models=${state.mediaModels.size} ttlMs=${settings.cacheTtlMs}`)
    void loadMediaModels({ cacheDir: settings.cacheDir, ttlMs: settings.cacheTtlMs })
      .then(async (res) => {
        dbg(`catalog load source=${res.source} models=${res.models.size}`)
        if (res.models.size > 0 && !mapsEqual(res.models, state.mediaModels)) {
          state.mediaModels = res.models
          console.error(
            `${LOG} catalog refreshed (${res.source}): ${res.models.size} media-capable OpenRouter models`,
          )
          await ctx.model.reload().catch(() => {})
        }
      })
      .catch(() => {})

    // --- @-attachments: strip before resolution, remember per session -------
    const pendingBySession = new Map<string, AttachedMedia[]>()
    const tracker = new DeliveryTracker()

    await ctx.session.hook("prompt", async (event) => {
      const sessionID = String(event.sessionID)
      try {
        tracker.promptAdmitted(sessionID, String(event.messageID))
        const files: any[] = Array.isArray(event.prompt.files) ? [...event.prompt.files] : []

        // Only strip for the openrouter provider when the session's model
        // is already known; unknown/new sessions keep the project default.
        let providerID: string | undefined
        try {
          const info: any = await (ctx.session.get as any)({ sessionID: event.sessionID })
          providerID = providerIDOf(info)
        } catch {
          providerID = undefined
        }
        dbg(
          `prompt hook session=${sessionID} providerID=${providerID ?? "<unknown>"} ` +
            `files=${files.length} [${files.map(describePart).join(" | ")}] ` +
            `text=${short(String(event.prompt.text ?? ""), 240)}`,
        )
        for (const item of files) {
          dbg(
            ` prompt file: name=${short(item?.name, 80)} uri=${short(item?.uri, 160)} ` +
              `source.uri=${short(item?.source?.uri, 160)} mention.text=${short(item?.mention?.text, 160)}`,
          )
        }
        if (providerID && providerID !== "openrouter") {
          dbg(`prompt hook: skipping capture, provider is not openrouter`)
          pendingBySession.set(sessionID, [])
          return
        }

        const refs: AttachedMedia[] = []
        const removeIdx = new Set<number>()
        files.forEach((item: any, idx: number) => {
          const { ref, isMedia } = extractAttachedMedia(item, bases, settings.maxBytes)
          if (isMedia) {
            removeIdx.add(idx)
            if (ref) refs.push(ref)
          }
        })

        dbg(
          `prompt hook captured refs=${refs.length} [${refs.map((r) => r.path ?? r.name).join(", ")}]`,
        )
        pendingBySession.set(sessionID, refs)
        while (pendingBySession.size > 50) {
          const oldest = pendingBySession.keys().next().value as string | undefined
          if (!oldest) break
          pendingBySession.delete(oldest)
        }

        if (removeIdx.size > 0) {
          event.prompt.files = files.filter((_: any, i: number) => !removeIdx.has(i))
          event.metadata = {
            ...(event.metadata || {}),
            mediaInject: { files: refs.map((r) => r.name) },
          }
          console.error(
            `${LOG} @media captured (${refs.length}): ${refs.map((r) => r.name).join(", ")}`,
          )
        }
      } catch (e) {
        // Fail open: leave the prompt exactly as submitted.
        console.error(`${LOG} prompt hook error (passing prompt through):`, e)
      }
    })

    // --- Outgoing injection (single-turn per user prompt) ---------------------
    await ctx.session.hook(
      "http.request",
      async (event) => {
        try {
          const req = event.request
          const attachedEarly = pendingBySession.get(String(event.sessionID)) || []
          dbg(
            `http.request kind=${String(event.kind)} method=${String(req?.method)} ` +
              `url=${short(String(req?.url ?? ""), 240)} ` +
              `model=${String((event as any).model?.providerID ?? "?")}/${String((event as any).model?.id ?? "?")} ` +
              `session=${String(event.sessionID)} attached=${attachedEarly.length}`,
          )
          if (event.kind !== "primary") {
            dbg(`http.request: skip, kind is not primary`)
            return
          }
          if (!req || req.method !== "POST") {
            dbg(`http.request: skip, not a POST request`)
            return
          }
          if (!req.url.includes("/chat/completions")) {
            dbg(`http.request: skip, url does not contain /chat/completions`)
            return
          }

          const raw = await req.clone().text()
          if (!raw) {
            dbg(`http.request: skip, empty body`)
            return
          }

          let json: any
          try {
            json = JSON.parse(raw)
          } catch {
            dbg(`http.request: skip, body is not JSON`)
            return
          }
          dbg(`http.request body bytes=${raw.length} lastUser: ${lastUserSummary(json)}`)

          const sessionID = String(event.sessionID)
          const attached = pendingBySession.get(sessionID) || []
          const signature = messageSignature(json, attached)

          // Already delivered successfully this turn: don't resend the
          // heavy base64 media block on tool-continuation steps.
          if (!tracker.shouldInject(sessionID, signature)) {
            dbg(`suppressed duplicate media injection for session ${sessionID}`)
            return
          }

          const changed = await injectMedia(json, bases, attached, {
            maxBytes: settings.maxBytes,
            enableFfmpeg: settings.enableFfmpeg,
          })
          if (!changed) {
            dbg(`no media injected for session ${sessionID} (attached=${attached.length})`)
            return
          }

          tracker.noteInjected(sessionID, signature)
          dbg(`http.request: media injected, rewriting request body`)
          const headers = new Headers(req.headers)
          // The rewritten body has a different length; a stale content-length
          // copied from the original request would truncate it upstream.
          headers.delete("content-length")
          event.request = new Request(req.url, {
            method: req.method,
            headers,
            body: JSON.stringify(json),
          })
        } catch (e) {
          // Fail open: the original request goes out unchanged.
          console.error(`${LOG} http.request hook error (passing request through):`, e)
        }
      },
      { providerID: "openrouter" },
    )

    await ctx.session.hook(
      "http.response",
      (event) => {
        try {
          const status = event.response?.status
          dbg(`http.response kind=${String(event.kind)} status=${String(status)} session=${String(event.sessionID)}`)
          if (event.kind !== "primary") return
          if (typeof status === "number" && status >= 200 && status < 300) {
            tracker.markDelivered(String(event.sessionID))
          }
        } catch {
          // never break a response over bookkeeping
        }
      },
      { providerID: "openrouter" },
    )
  },
})
