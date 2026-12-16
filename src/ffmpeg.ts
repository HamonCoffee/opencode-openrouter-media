import { execFile } from "node:child_process"
import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { AUDIO_EXT, VIDEO_EXT } from "./media.js"

export interface CompressAttempt {
  scale: number
  crf: number
}

export const VIDEO_ATTEMPTS: CompressAttempt[] = [
  { scale: 720, crf: 28 },
  { scale: 480, crf: 35 },
]

let ffmpegAvailablePromise: Promise<boolean> | null = null

export function hasFfmpeg(): Promise<boolean> {
  if (!ffmpegAvailablePromise) {
    ffmpegAvailablePromise = new Promise((resolve) => {
      execFile("ffmpeg", ["-version"], { timeout: 5000, windowsHide: true }, (err) => {
        resolve(!err)
      })
    })
  }
  return ffmpegAvailablePromise
}

export function ffmpegVideoArgs(input: string, output: string, attempt: CompressAttempt): string[] {
  return [
    "-y",
    "-i",
    input,
    "-vf",
    `scale=-2:${attempt.scale}`,
    "-c:v",
    "libx264",
    "-crf",
    String(attempt.crf),
    "-preset",
    "veryfast",
    "-c:a",
    "aac",
    "-b:a",
    "96k",
    "-movflags",
    "+faststart",
    output,
  ]
}

export function ffmpegAudioArgs(input: string, output: string): string[] {
  return ["-y", "-i", input, "-vn", "-c:a", "libmp3lame", "-b:a", "64k", output]
}

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile("ffmpeg", args, { timeout: 180_000, windowsHide: true }, (err) => {
      if (err) reject(err)
      else resolve()
    })
  })
}

function outputPathFor(input: string, suffix: string, outExt: string): string {
  const stat = fs.statSync(input)
  const hash = crypto
    .createHash("sha256")
    .update(`${input}|${stat.size}|${stat.mtimeMs}|${suffix}`)
    .digest("hex")
    .slice(0, 16)
  const base = path.basename(input, path.extname(input)).replace(/[^\w.-]+/g, "_") || "media"
  const dir = path.join(os.tmpdir(), "opencode", "media-inject")
  return path.join(dir, `${base}-${hash}.${outExt}`)
}

function fits(pathToFile: string, maxBytes: number): boolean {
  try {
    const stat = fs.statSync(pathToFile)
    return stat.isFile() && stat.size <= maxBytes && stat.size > 0
  } catch {
    return false
  }
}

/**
 * Compress an oversized media file with ffmpeg so it fits `maxBytes`.
 * Video: scale to 720p/CRF28 first, falling back to 480p/CRF35.
 * Audio: transcode to 64kbps MP3. Results are cached in the temp dir
 * keyed by input path+size+mtime, so repeats don't re-encode.
 * Returns the compressed path, or null (fail-open: caller skips media).
 */
export async function compressMediaFile(
  input: string,
  maxBytes: number,
): Promise<string | null> {
  const ext = path.extname(input).toLowerCase()
  const isVideo = VIDEO_EXT.has(ext)
  const isAudio = AUDIO_EXT.has(ext)
  if (!isVideo && !isAudio) return null

  if (!(await hasFfmpeg())) {
    console.error(
      `[opencode-openrouter-media] file too large (${path.basename(input)}) and ffmpeg is not installed; ` +
        `install ffmpeg (https://ffmpeg.org/download.html) for automatic compression, or attach a smaller file. Skipping media.`,
    )
    return null
  }

  try {
    fs.mkdirSync(path.join(os.tmpdir(), "opencode", "media-inject"), { recursive: true })
  } catch {
    // surfaced by the ffmpeg run below if the dir is unusable
  }

  const attempts: Array<{ suffix: string; outExt: string; args: (out: string) => string[] }> = isVideo
    ? VIDEO_ATTEMPTS.map((a) => ({
        suffix: `v${a.scale}-crf${a.crf}`,
        outExt: "mp4",
        args: (out: string) => ffmpegVideoArgs(input, out, a),
      }))
    : [{ suffix: "a-mp3-64k", outExt: "mp3", args: (out: string) => ffmpegAudioArgs(input, out) }]

  for (const attempt of attempts) {
    const out = outputPathFor(input, attempt.suffix, attempt.outExt)
    try {
      if (fits(out, maxBytes)) {
        console.error(`[opencode-openrouter-media] reusing compressed media: ${path.basename(out)}`)
        return out
      }
      await runFfmpeg(attempt.args(out))
      if (fits(out, maxBytes)) {
        console.error(`[opencode-openrouter-media] compressed ${path.basename(input)} -> ${path.basename(out)}`)
        return out
      }
      console.error(
        `[opencode-openrouter-media] compressed ${path.basename(out)} still exceeds limit (${attempt.suffix}); trying next profile`,
      )
    } catch (e) {
      console.error(`[opencode-openrouter-media] ffmpeg compression failed for ${path.basename(input)}:`, e)
      return null
    }
  }

  console.error(
    `[opencode-openrouter-media] could not compress ${path.basename(input)} under the size limit; skipping media.`,
  )
  return null
}
