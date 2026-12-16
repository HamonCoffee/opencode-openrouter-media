import crypto from "node:crypto"
import type { AttachedMedia } from "./media.js"

const MAX_SESSIONS = 50

interface Entry {
  /** Prompt message id key, or content-hash key when no prompt hook ran. */
  key: string
  /** Hash of the last injected user-message content. */
  signature: string | null
  delivered: boolean
}

/**
 * Tracks, per session, whether media for the current user prompt has
 * already been delivered upstream. Multi-step agent loops resend the
 * whole history on every step; this tracker makes sure the (heavy)
 * base64 media block is injected only on the first primary request of
 * a turn and marked delivered once a 2xx response comes back, so tool
 * continuation steps don't burn context/budget resending it.
 */
export class DeliveryTracker {
  private entries = new Map<string, Entry>()

  /** A new user prompt was admitted: reset delivery for this session. */
  promptAdmitted(sessionID: string, messageID?: string): void {
    this.entries.set(sessionID, {
      key: messageID ? `prompt:${messageID}` : "prompt:unknown",
      signature: null,
      delivered: false,
    })
    this.prune()
  }

  /** True when this exact content still needs its (single) injection. */
  shouldInject(sessionID: string, signature: string): boolean {
    const entry = this.entries.get(sessionID)
    if (entry && entry.delivered && entry.signature === signature) return false
    return true
  }

  /** Remember that `signature` was injected for this session. */
  noteInjected(sessionID: string, signature: string): void {
    const entry = this.entries.get(sessionID)
    if (entry) {
      entry.signature = signature
    } else {
      this.entries.set(sessionID, { key: `hash:${signature}`, signature, delivered: false })
      this.prune()
    }
  }

  /** A primary response succeeded: don't inject this content again. */
  markDelivered(sessionID: string): void {
    const entry = this.entries.get(sessionID)
    if (entry && entry.signature) entry.delivered = true
  }

  isDelivered(sessionID: string, signature: string): boolean {
    const entry = this.entries.get(sessionID)
    return Boolean(entry && entry.delivered && entry.signature === signature)
  }

  private prune(): void {
    while (this.entries.size > MAX_SESSIONS) {
      const oldest = this.entries.keys().next().value as string | undefined
      if (!oldest) break
      this.entries.delete(oldest)
    }
  }
}

function lastUserText(body: any): string {
  if (!Array.isArray(body?.messages)) return ""
  for (let i = body.messages.length - 1; i >= 0; i--) {
    const msg = body.messages[i]
    if (msg?.role !== "user") continue
    if (typeof msg.content === "string") return msg.content
    if (Array.isArray(msg.content)) {
      return msg.content
        .filter((p: any) => p?.type === "text")
        .map((p: any) => p.text || "")
        .join("\n")
    }
    return ""
  }
  return ""
}

/**
 * Stable signature of the last user message's textual content plus the
 * attached-media identity. Identical across tool-continuation steps of
 * the same turn; changes when the user sends a new prompt.
 */
export function messageSignature(body: any, attached: AttachedMedia[] = []): string {
  const parts = [lastUserText(body)]
  for (const ref of attached) {
    parts.push(
      ref.path
        ? `path:${ref.path}`
        : `data:${ref.name}:${ref.dataB64 ? ref.dataB64.length : 0}:${(ref.dataB64 || "").slice(0, 48)}`,
    )
  }
  return crypto.createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 32)
}
