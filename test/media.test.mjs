import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"

import { parseMediaModels, readCache, writeCache } from "../dist/catalog.js"
import { DeliveryTracker, messageSignature } from "../dist/delivery.js"
import { VIDEO_ATTEMPTS, ffmpegVideoArgs } from "../dist/ffmpeg.js"
import { hasExactPart, injectMedia, rawPartMediaExt, rawPartMediaRef } from "../dist/inject.js"
import { extractAttachedMedia, extractTextCandidates, findMediaFiles } from "../dist/parser.js"

const MAX = 20 * 1024 * 1024

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "media-inject-test-"))
}

function writeFile(dir, name, content = "fake-media-bytes") {
  const p = path.join(dir, name)
  fs.writeFileSync(p, content)
  return p
}

test("extractTextCandidates suffix-trims prose before a Cyrillic filename with spaces", () => {
  const cands = extractTextCandidates("Посмотри Запись 2026-12-16 062945.mp4 и опиши")
  assert.ok(cands.includes("Запись 2026-12-16 062945.mp4"))
  assert.ok(cands.some((c) => c.startsWith("Посмотри Запись")))
})

test("findMediaFiles resolves quoted, relative and absolute paths", () => {
  const dir = tmpDir()
  const f = writeFile(dir, "Мой клип 01.webm")
  assert.deepEqual(findMediaFiles(`глянь "Мой клип 01.webm"`, [dir]), [f])
  assert.deepEqual(findMediaFiles(`глянь ${f}`, [dir]), [f])
  assert.deepEqual(findMediaFiles("тут нет медиа", [dir]), [])
})

test("extractTextCandidates finds quoted Windows paths (Copy as path)", () => {
  // Explorer's "Copy as path" wraps the path in double quotes; the opening
  // quote sits right before the drive letter and the closing quote right
  // after the extension — both boundary conditions must not lose the path.
  const win = String.raw`C:\Users\HamonCoffee\Videos\clip.mp4`
  assert.ok(
    extractTextCandidates(
      String.raw`посмотри это видео "C:\Users\HamonCoffee\Videos\clip.mp4" пожалуйста по братски`,
    ).includes(win),
  )
  assert.ok(extractTextCandidates(`посмотри '${win}' пожалуйста`).includes(win))
  assert.ok(extractTextCandidates("посмотри `" + win + "` пожалуйста").includes(win))
  const rec = String.raw`F:\opencode-projects\hamon-mcp-idk\Запись 2026-12-16 062945.mp4`
  assert.ok(extractTextCandidates(`"${rec}"`).includes(rec))
  // Relative quoted paths keep their backslashes / dot-slash intact.
  assert.ok(extractTextCandidates(String.raw`глянь "dir\my video.mp4"`).includes(String.raw`dir\my video.mp4`))
  assert.ok(extractTextCandidates(String.raw`глянь "./clip.mp4"`).includes("./clip.mp4"))
})

test("findMediaFiles resolves quoted absolute and relative Windows-style paths", () => {
  const dir = tmpDir()
  const clip = writeFile(dir, "clip.mp4")
  const rec = writeFile(dir, "Запись 2026-12-16 062945.mp4")
  fs.mkdirSync(path.join(dir, "sub"))
  const sub = writeFile(path.join(dir, "sub"), "my video.mp4")
  // Double-quoted, no spaces inside, embedded in Russian prose.
  assert.deepEqual(findMediaFiles(`посмотри это видео "${clip}" пожалуйста по братски`, [dir]), [clip])
  // Double-quoted, spaces + Cyrillic in the filename.
  assert.deepEqual(findMediaFiles(`"${rec}"`, [dir]), [rec])
  // Single-quoted and backtick-quoted.
  assert.deepEqual(findMediaFiles(`глянь '${clip}'`, [dir]), [clip])
  assert.deepEqual(findMediaFiles("глянь `" + clip + "`", [dir]), [clip])
  // Relative quoted paths resolve against the base directory.
  assert.deepEqual(findMediaFiles(String.raw`глянь "sub\my video.mp4"`, [dir]), [sub])
  assert.deepEqual(findMediaFiles(String.raw`глянь "./clip.mp4"`, [dir]), [clip])
})

test("quoted attachment uri / filename survives ext detection (Copy as path regression)", () => {
  // Regression: extFromString('"C:\\...\\clip.mp4"') was null (trailing
  // quote broke the end anchor), so a quoted uri was rejected by the
  // prompt hook and a quoted filename could not be harvested from a raw
  // file part without a mime type — while the unquoted path worked.
  const dir = tmpDir()
  const f = writeFile(dir, "clip.mp4")
  const quoted = extractAttachedMedia({ uri: `"${f}"` }, [dir], MAX)
  assert.equal(quoted.isMedia, true)
  assert.equal(quoted.ref?.path, f)

  const part = { type: "file", file: { filename: `"${f}"` } }
  assert.deepEqual(rawPartMediaRef(part, [dir]), { path: f, name: "clip.mp4", ext: ".mp4" })
})

test("injectMedia injects a double-quoted Windows path mention", async () => {
  const dir = tmpDir()
  const f = writeFile(dir, "clip.mp4")
  const body = {
    messages: [
      { role: "user", content: `посмотри это видео "${f}" пожалуйста по братски` },
    ],
  }
  assert.equal(await injectMedia(body, [dir], [], { maxBytes: MAX }), true)
  assert.equal(body.messages[0].content.filter((p) => p.type === "video_url").length, 1)
})

test("extractAttachedMedia handles data URIs and file URIs, rejects text files", () => {
  const dir = tmpDir()
  const wav = Buffer.from("RIFFfake").toString("base64")
  const inline = extractAttachedMedia(
    { uri: `data:audio/wav;base64,${wav}`, name: "beep.wav" },
    [dir],
    MAX,
  )
  assert.equal(inline.isMedia, true)
  assert.equal(inline.ref?.ext, ".wav")
  assert.equal(inline.ref?.dataB64, wav)

  const mp4 = writeFile(dir, "a b.mp4")
  const fileUri = "file://" + mp4.split(path.sep).join("/").replace(" ", "%20")
  const fromFile = extractAttachedMedia({ uri: fileUri, name: "a b.mp4" }, [dir], MAX)
  assert.equal(fromFile.isMedia, true)
  assert.equal(fromFile.ref?.path, mp4)

  const txt = extractAttachedMedia({ uri: "file:///tmp/notes.txt", name: "notes.txt" }, [dir], MAX)
  assert.equal(txt.isMedia, false)
})

test("extractAttachedMedia prefers the file uri over a basename name", () => {
  // Regression: `name` is a basename resolved against bases[0]; when the
  // attached file lives elsewhere, that used to shadow the real file://
  // uri and produce a bogus ref (C:\...\wrong-base\clip.mp4), so the http
  // hook found nothing to read and the model never received the video.
  const wrongBase = tmpDir()
  const rightDir = tmpDir()
  const f = writeFile(rightDir, "Запись 2026-12-16 062945.mp4")
  const uri =
    "file://" +
    f.split(path.sep).join("/").replace(/[^/]+$/, encodeURIComponent(path.basename(f)))
  const byUri = extractAttachedMedia(
    { uri, name: "Запись 2026-12-16 062945.mp4" },
    [wrongBase, rightDir],
    MAX,
  )
  assert.equal(byUri.isMedia, true)
  assert.equal(byUri.ref?.path, f)

  // A same-named file under bases[0] must not shadow the uri either.
  writeFile(wrongBase, "Запись 2026-12-16 062945.mp4", "decoy")
  const stillByUri = extractAttachedMedia(
    { uri, name: "Запись 2026-12-16 062945.mp4" },
    [wrongBase, rightDir],
    MAX,
  )
  assert.equal(stillByUri.ref?.path, f)

  // Bare basename (no uri) resolves against every base, not only bases[0].
  const byName = extractAttachedMedia({ name: path.basename(f) }, [tmpDir(), rightDir], MAX)
  assert.equal(byName.ref?.path, f)

  // Fail-open: a missing file still reports media with the uri path as ref.
  const missing = extractAttachedMedia(
    { uri: "file:///definitely/missing/clip.mp4", name: "clip.mp4" },
    [wrongBase],
    MAX,
  )
  assert.equal(missing.isMedia, true)
  assert.match(missing.ref?.path ?? "", /clip\.mp4$/)
})

test("injectMedia adds video_url for a text mention and dedupes on re-run", async () => {
  const dir = tmpDir()
  writeFile(dir, "Запись 2026-12-16 062945.mp4")
  const body = {
    messages: [{ role: "user", content: "Посмотри Запись 2026-12-16 062945.mp4 и опиши" }],
  }
  assert.equal(await injectMedia(body, [dir], [], { maxBytes: MAX }), true)
  const parts = body.messages[0].content
  assert.ok(Array.isArray(parts))
  assert.equal(parts.filter((p) => p.type === "video_url").length, 1)
  assert.match(parts[1].video_url.url, /^data:video\/mp4;base64,/)

  // Second pass over the already-injected body must not duplicate the part.
  assert.equal(await injectMedia(body, [dir], [], { maxBytes: MAX }), false)
  assert.equal(body.messages[0].content.filter((p) => p.type === "video_url").length, 1)
})

test("injectMedia strips raw file parts and injects from an @-attached ref", async () => {
  const dir = tmpDir()
  const f = writeFile(dir, "clip.mpeg", "mpeg-bytes")
  const body = {
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: "опиши вложение" },
          {
            type: "file",
            file: { filename: "clip.mpeg", file_data: "data:video/mpeg;base64,AAAA" },
          },
        ],
      },
    ],
  }
  assert.equal(
    await injectMedia(body, [dir], [{ path: f, name: "clip.mpeg", ext: ".mpeg" }], {
      maxBytes: MAX,
    }),
    true,
  )
  const parts = body.messages[0].content
  assert.equal(parts.some((p) => p.type === "file"), false)
  assert.equal(parts.filter((p) => p.type === "video_url").length, 1)
})

test("injectMedia supports .aac audio and skips oversized files fail-open", async () => {
  const dir = tmpDir()
  writeFile(dir, "song.aac", "aac-bytes")
  const body = { messages: [{ role: "user", content: "слушай song.aac" }] }
  assert.equal(await injectMedia(body, [dir], [], { maxBytes: MAX }), true)
  const audio = body.messages[0].content.find((p) => p.type === "input_audio")
  assert.equal(audio.input_audio.format, "aac")

  writeFile(dir, "huge.mp4", Buffer.alloc(1024))
  const big = { messages: [{ role: "user", content: "смотри huge.mp4" }] }
  const changed = await injectMedia(big, [dir], [], { maxBytes: 10, enableFfmpeg: false })
  assert.equal(changed, false)
  assert.equal(JSON.stringify(big).includes("video_url"), false)
})

test("injectMedia recovers video from a bare file part when no @-ref was captured", async () => {
  // Regression: if OpenCode resolves a bare path (or an @-mention) into an
  // outgoing file part AFTER the prompt hook ran, the http hook used to
  // strip that part and inject nothing. The filename in the part must be
  // enough to recover the file from disk and inject a native video_url.
  const dir = tmpDir()
  const f = writeFile(dir, "Запись 2026-12-16 062945.mp4", "mp4-bytes")
  const body = {
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: "привет, посмотри" },
          {
            type: "file",
            file: { filename: "Запись 2026-12-16 062945.mp4", mime_type: "video/mp4" },
          },
        ],
      },
    ],
  }
  assert.equal(await injectMedia(body, [dir], [], { maxBytes: MAX }), true)
  const parts = body.messages[0].content
  assert.equal(parts.some((p) => p.type === "file"), false)
  assert.equal(parts.filter((p) => p.type === "video_url").length, 1)
  assert.equal(rawPartMediaRef(body.messages[0].content[0], [dir]), null) // text part: no ref

  const part = {
    type: "file",
    file: { filename: "Запись 2026-12-16 062945.mp4", mime_type: "video/mp4" },
  }
  assert.deepEqual(rawPartMediaRef(part, [dir]), {
    path: f,
    name: "Запись 2026-12-16 062945.mp4",
    ext: ".mp4",
  })

  // Inline data: URIs are harvested verbatim, without needing a file on disk.
  const b64 = Buffer.from("inline-video").toString("base64")
  const inlineBody = {
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: "смотри" },
          {
            type: "file",
            file: { filename: "nowhere.mp4", file_data: `data:video/mp4;base64,${b64}` },
          },
        ],
      },
    ],
  }
  assert.equal(await injectMedia(inlineBody, [dir], [], { maxBytes: MAX }), true)
  const inlineParts = inlineBody.messages[0].content
  assert.equal(inlineParts.filter((p) => p.type === "video_url").length, 1)
  assert.match(inlineParts[1].video_url.url, /^data:video\/mp4;base64,/)
})

test("rawPartMediaExt and hasExactPart helpers", () => {
  assert.equal(
    rawPartMediaExt({ type: "file", file: { filename: "x.mp4", file_data: "data:video/mp4;base64,AA" } }),
    ".mp4",
  )
  assert.equal(rawPartMediaExt({ type: "file", file: { filename: "doc.pdf" } }), null)
  assert.equal(rawPartMediaExt({ type: "text", text: "hi" }), null)
  const part = { type: "video_url", video_url: { url: "data:video/mp4;base64,AA" } }
  assert.equal(hasExactPart([part], part), true)
  assert.equal(hasExactPart([], part), false)
})

test("parseMediaModels keeps only video/audio-capable models", () => {
  const map = parseMediaModels({
    data: [
      { id: "a/video-model", architecture: { input_modalities: ["text", "image", "video"] } },
      { id: "b/audio-model", architecture: { input_modalities: ["text", "audio"] } },
      { id: "c/text-only", architecture: { input_modalities: ["text"] } },
      { id: "d/no-arch" },
    ],
  })
  assert.deepEqual([...map.keys()].sort(), ["a/video-model", "b/audio-model"])
  assert.deepEqual(map.get("a/video-model"), ["video"])
  assert.deepEqual(map.get("b/audio-model"), ["audio"])
})

test("catalog cache round-trips through disk", () => {
  const dir = tmpDir()
  const models = new Map([["x/y:free", ["video", "audio"]]])
  writeCache(dir, models, 1234)
  const read = readCache(dir)
  assert.equal(read.fetchedAt, 1234)
  assert.deepEqual(read.models.get("x/y:free"), ["video", "audio"])
})

test("DeliveryTracker injects once per prompt, then suppresses until next prompt", () => {
  const tracker = new DeliveryTracker()
  const sig = "abc123"
  tracker.promptAdmitted("ses1", "msg1")
  assert.equal(tracker.shouldInject("ses1", sig), true)
  tracker.noteInjected("ses1", sig)
  assert.equal(tracker.shouldInject("ses1", sig), true) // not delivered yet (retry-safe)
  tracker.markDelivered("ses1")
  assert.equal(tracker.shouldInject("ses1", sig), false) // tool steps: no resend
  assert.equal(tracker.isDelivered("ses1", sig), true)
  tracker.promptAdmitted("ses1", "msg2") // next user turn
  assert.equal(tracker.shouldInject("ses1", sig), true)
})

test("messageSignature is stable for same content, differs for attachments", () => {
  const body = { messages: [{ role: "user", content: "hello" }] }
  const a = messageSignature(body, [])
  const b = messageSignature(JSON.parse(JSON.stringify(body)), [])
  assert.equal(a, b)
  const c = messageSignature(body, [{ path: "C:\\v\\a.mp4", name: "a.mp4", ext: ".mp4" }])
  assert.notEqual(a, c)
})

test("ffmpeg video profile targets 720p CRF28 by default", () => {
  assert.deepEqual(VIDEO_ATTEMPTS[0], { scale: 720, crf: 28 })
  const args = ffmpegVideoArgs("in.mkv", "out.mp4", VIDEO_ATTEMPTS[0])
  assert.ok(args.includes("scale=-2:720"))
  assert.ok(args.includes("28"))
  assert.ok(args.includes("libx264"))
})
