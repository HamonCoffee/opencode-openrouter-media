# Contributing

Thanks for your interest in `opencode-openrouter-media`! Contributions —
bug reports, features, docs and tests — are welcome.

## Getting started

Requirements: Node.js ≥ 22 (or Bun), OpenCode V2, and optionally `ffmpeg`
on your `PATH` (only needed for the large-file compression path and its
tests).

```bash
git clone https://github.com/HamonCoffee/opencode-openrouter-media.git
cd opencode-openrouter-media
npm install
```

## Checks

Run all of these before opening a PR — they must be green:

```bash
npm run typecheck   # tsc --noEmit, strict mode (incl. noUncheckedIndexedAccess)
npm run build       # emits dist/ (gitignored; never commit it)
npm test            # build + node:test unit tests in test/
```

For a live smoke test, point a scratch project's `opencode.jsonc` at this
checkout and run a headless prompt from that directory:

```jsonc
{
  "plugins": [{ "package": "file:///path/to/opencode-openrouter-media" }]
}
```

```bash
opencode run --archived --model "openrouter/meta/muse-ember-1.1:free" \
  --file ./clip.mp4 "Describe the attached video; do not use tools."
```

## Code style

- TypeScript strict mode; no `any` leakage into public surfaces without a
  comment explaining why (parts of OpenCode's request JSON are untyped by
  design — keep casts local).
- Small, single-purpose modules under `src/`:
  `media` (constants/types), `parser` (text + attachment parsing),
  `catalog` (OpenRouter discovery/cache), `ffmpeg` (compression),
  `delivery` (single-turn tracking), `inject` (body transform),
  `index` (plugin wiring/hooks only).
- ESM only; relative imports use `.js` extensions (NodeNext resolution).
- Fail-open is a feature: hooks must never crash a user turn. Wrap risky
  work in try/catch, log with the `[opencode-openrouter-media]` prefix,
  and let the original prompt/request pass through.
- Add or update unit tests in `test/media.test.mjs` for parser, injection,
  dedupe, delivery-tracking or catalog changes. Tests must not require
  network access or a real `ffmpeg` binary.
- Keep the README's English and Russian sections in sync when behaviour
  or options change.

## Pull requests

- One logical change per PR; describe what changed and how you verified
  it (commands run, smoke-test prompts).
- Don't commit `dist/`, `node_modules/`, media fixtures, or secrets.
- By contributing you agree your work is released under the MIT license.

---

## Кратко на русском

```bash
git clone https://github.com/HamonCoffee/opencode-openrouter-media.git
cd opencode-openrouter-media
npm install
npm run typecheck && npm run build && npm test
```

- Стиль: строгий TypeScript, ESM, маленькие модули в `src/`, относительные
  импорты с `.js`, fail-open в хуках (ошибка плагина никогда не должна
  ломать ход пользователя), логи с префиксом `[opencode-openrouter-media]`.
- Тесты: юнит-тесты в `test/media.test.mjs` без сети и без обязательного
  ffmpeg; новые тесты — для парсера, инъекции, дедупликации и доставки.
- PR: одно логическое изменение, описание проверки, без `dist/`,
  `node_modules/`, медиафикстур и секретов в коммите.
