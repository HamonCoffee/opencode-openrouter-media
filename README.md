# opencode-openrouter-media

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![OpenCode V2](https://img.shields.io/badge/OpenCode-V2-blue)](https://opencode.ai)
[![Node.js >=22](https://img.shields.io/badge/Node.js-%3E%3D22-green)](https://nodejs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-%5E5.9-3178c6)](https://www.typescriptlang.org)

[English](#english) | [Русский](#русский)

Native video and audio input for OpenCode V2 with OpenRouter models — attach
media with `@` or mention its filename, and the model perceives the video
(with its soundtrack) and audio natively, in-process, with no proxy process
to babysit.

## English

### Why this plugin

OpenCode can attach images to a conversation, but video files are usually
reduced to a handful of extracted frames (and audio files are dropped or
rejected) because the provider protocols have no native file-part path for
them. Models that advertise video/audio input on OpenRouter — Muse Ember,
Qwen, Gemini, MiniMax, GLM, Kimi and 120+ others — therefore never actually
*see* your video or *hear* your audio.

This plugin closes that gap at the exact point where it matters: it
intercepts the outgoing native HTTP request inside OpenCode itself
(`http.request` hook, scoped to the `openrouter` provider), strips
OpenCode's own blob/frame serialization for media attachments, and injects
native `video_url` / `input_audio` content parts that OpenRouter forwards
to the model. The coding model perceives motion, sequence and sound
directly — no frame sampling, no intermediary retelling, no extra process.

### Features

- **Auto-discovery of 120+ multimodal OpenRouter models** — no hard-coded
  model list. On startup the plugin fetches the public OpenRouter catalog,
  finds every model whose `architecture.input_modalities` includes
  `"video"` and/or `"audio"`, and advertises those inputs through
  OpenCode's model transform (`capabilities.input`), so `@` attachments
  work for any of them without editing your config per model.
- **24 h catalog cache** (`%TEMP%\opencode\` on Windows,
  `~/.cache/opencode/` on Linux/macOS), refreshed in the background.
  Fail-open: network errors fall back to the stale cache, then to leaving
  model capabilities untouched.
- **Both input styles:** the standard `@` autocomplete in the TUI
  (intercepted in the `prompt` hook before OpenCode resolves the file
  into frames/blobs) and plain-text filename mentions in your message
  (quoted paths, absolute Windows paths, spaces and Cyrillic supported).
- **Single-Turn Delivery:** in multi-step agent loops (tool calls
  continuing the same user prompt) the heavy base64 media block is
  injected only on the first primary request. After the first successful
  (2xx) response the content is marked delivered and later steps do not
  resend it — saving tokens, money and context. Trade-off: later steps
  rely on the model's own earlier output instead of re-reading the media.
- **Automatic compression of large files** via `ffmpeg` when available:
  video is transcoded to 720p/CRF 28 MP4 (falling back to 480p/CRF 35),
  audio to 64 kbps MP3, cached in the temp directory. Without `ffmpeg`,
  oversized media is skipped with a clear log notice — the request itself
  never crashes.
- **Fail-open everywhere:** any error leaves the original prompt/request
  untouched. Exact-duplicate media parts are never injected twice.

### Installation

Install **from GitHub** (recommended for now — the npm package is not
published yet):

```bash
git clone https://github.com/HamonCoffee/opencode-openrouter-media.git
cd opencode-openrouter-media
npm install
npm run build
```

Then add the plugin **once** to your global OpenCode config —
`~/.config/opencode/opencode.jsonc` on Linux/macOS,
`%USERPROFILE%\.config\opencode\opencode.jsonc` on Windows — pointing at
your local clone:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    { "package": "file:///path/to/opencode-openrouter-media", "options": { "maxBytes": 20971520 } }
  ]
}
```

Then reload/restart OpenCode and select any OpenRouter model that accepts
video or audio input via `/models` (the plugin advertises those inputs
automatically).

**npm (coming soon):** once published, a one-liner will be enough:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    { "package": "opencode-openrouter-media", "options": { "maxBytes": 20971520 } }
  ]
}
```

### Usage

Attach with `@` as usual:

```text
@demo.mp4 describe what happens and transcribe any speech
```

Or mention the file by name in plain text (no `@` needed):

```text
Посмотри Запись 2026-12-16 062945.mp4 и опиши, что ты видишь и слышишь
```

Relative names resolve against the current project folder; absolute paths
work from anywhere. Filenames must be exact (case-insensitive on Windows);
partial names are not matched.

### Supported formats and codecs

| Kind  | Container extensions |
|-------|----------------------|
| Video | `.mp4` `.mov` `.webm` `.mkv` `.avi` `.mpeg` `.mpg` |
| Audio | `.mp3` `.wav` `.ogg` `.m4a` `.flac` `.aac` |

Containers can carry **AV1, H.264, HEVC, VP9** and other codecs. Whether a
given codec/container combination is decoded depends on the upstream
provider OpenRouter routes the model to.

### Configuration options

Pass options via the object form in `opencode.jsonc`:

| Option       | Type    | Default              | Description |
|--------------|---------|----------------------|-------------|
| `maxBytes`   | number  | `20971520` (20 MB)   | Files larger than this are compressed with ffmpeg (if available) or skipped. |
| `cacheTtlMs` | number  | `86400000` (24 h)    | How long the cached OpenRouter catalog is reused before a background refresh. `0` forces a refresh on every startup. |
| `cacheDir`   | string  | platform default     | Directory holding `openrouter-media-models.json`. |
| `ffmpeg`     | boolean | `true`               | Set `false` to disable ffmpeg compression of oversized files entirely. |
| `debug`      | boolean | `false`              | Extra diagnostic logging (catalog refreshes, suppressed duplicate injections, per-request decisions). |

### Costs, tokens, and the $1 OpenRouter requirement

> **Important:** even for `:free` models, OpenRouter currently requires
> the workspace balance **and** your API key's daily limit to be at least
> **$1.00** before serving a video request. Otherwise it returns
> `This request requires at least $1.00 in balance for video`. No money is
> charged for free-model inference itself; the dollar is an anti-abuse
> gate. Audio can hit the same gate on some providers.

Media is sent base64-encoded inside the JSON request (≈ +33 % bytes), and
video/audio token pricing depends on the underlying provider (see
OpenRouter's model pages). The plugin keeps costs down with
Single-Turn Delivery (media is uploaded once per user prompt, not per
tool step) and with the 20 MB default cap plus optional ffmpeg
compression. After analysing a heavy video, consider `/new` or compaction
so later turns don't carry its context.

### Privacy

The plugin only reads media files that you attach via `@` or name in your
prompt, only for sessions whose selected model is on the OpenRouter
provider, and sends them to OpenRouter as part of your normal model
request. Logs mention file names and sizes — never contents or
credentials.

### Development

See [CONTRIBUTING.md](CONTRIBUTING.md). Quickstart:

```bash
npm install
npm run typecheck
npm run build
npm test
```

### The vibe-coding origin story

Confession time: this plugin was **100% vibe-coded** — written entirely
inside OpenCode itself by **Meta: Muse Ember 1.1**
(`meta/muse-ember-1.1:free` via OpenRouter), prompted by a gloriously lazy
but extremely optimization-minded developer whose one burning desire was
to throw video files straight into free multimodal neural nets inside
OpenCode, so he could vibe code even harder, even faster, and with zero
kludges in between. 😎😎😎

Yes, that means the model literally wrote a plugin so that it could watch
videos **itself** — meta-recursion, but make it useful: after the first
successful test, the agent could finally *see* the screen recording it had
just been asked to fix, hear its audio track, and stop guessing from
frame thumbnails like a tourist reading a postcard.

### Contributors & Credits

- **[`@HamonCoffee`](https://github.com/HamonCoffee)** — author and human
  supervisor of the vibe-coding session (supplied the laziness, the video
  files, and most of the requirements).
- **[OpenCode](https://github.com/anomalyco/opencode)** — the agentic
  harness in which all of this was built, tested, iterated and shipped.
- **Meta: Muse Ember 1.1** (`meta/muse-ember-1.1:free` via OpenRouter) —
  the AI model that wrote this plugin for itself: hook interception and
  all, so it could watch videos and lay out code with its own eyes.

## Русский

### Зачем нужен этот плагин

OpenCode умеет прикреплять картинки, но видеофайлы обычно сводятся к
нескольким вырезанным кадрам (а аудиофайлы отбрасываются или отклоняются),
потому что в протоколах провайдеров нет нативного пути для media file-part.
Модели, которые на OpenRouter заявляют вход видео/аудио — Muse Ember,
Qwen, Gemini, MiniMax, GLM, Kimi и ещё 120+ моделей, — поэтому на практике
ваше видео не *видят*, а звук не *слышат*.

Плагин закрывает этот разрыв ровно в нужной точке: он перехватывает
исходящий нативный HTTP-запрос внутри самого OpenCode (хук `http.request`
для провайдера `openrouter`), убирает собственную сериализацию вложений
OpenCode (кадры/блобы) и подмешивает нативные блоки `video_url` /
`input_audio`, которые OpenRouter передаёт модели. Модель воспринимает
движение, последовательность и звук напрямую — без нарезки кадров,
без пересказа посредника и без отдельного процесса.

### Ключевые фичи

- **Автоопределение 120+ мультимодальных моделей OpenRouter** — никакого
  хардкода. При старте плагин запрашивает публичный каталог OpenRouter,
  находит все модели, у которых в `architecture.input_modalities` есть
  `"video"` и/или `"audio"`, и через model transform OpenCode
  (`capabilities.input`) проставляет им эти входы, чтобы `@`-вложения
  работали для любой из них без ручной правки конфига под каждую модель.
- **Кэш каталога на 24 часа** (`%TEMP%\opencode\` в Windows,
  `~/.cache/opencode/` в Linux/macOS) с фоновым обновлением и fail-open
  фолбэком: при сетевых ошибках используется устаревший кэш, а если и его
  нет — capabilities просто остаются как есть.
- **Оба способа ввода:** стандартное автодополнение `@` в TUI
  (перехватывается в хуке `prompt` до того, как OpenCode разберёт файл на
  кадры/блобы) и упоминание имени файла обычным текстом (поддерживаются
  кавычки, абсолютные Windows-пути, пробелы и кириллица).
- **Single-Turn Delivery (доставка за один ход):** в многошаговых
  агентных циклах (tool calls в рамках одного запроса пользователя)
  тяжёлый base64-блок медиа вшивается только в первый primary-запрос.
  После первого успешного (2xx) ответа контент помечается доставленным,
  и последующие шаги не переотправляют его — экономия денег и контекста.
  Компромисс: поздние шаги опираются на собственный вывод модели, а не
  перечитывают медиа заново.
- **Автосжатие больших файлов через `ffmpeg`** (если установлен): видео
  перекодируется в MP4 720p/CRF 28 (фолбэк 480p/CRF 35), аудио — в MP3
  64 кбит/с, результат кэшируется во временной папке. Без `ffmpeg`
  слишком большой файл пропускается с понятной записью в логе — запрос
  при этом не падает.
- **Fail-open везде:** любая ошибка оставляет оригинальный запрос
  нетронутым; точные дубли медиа-блоков не отправляются повторно.

### Установка

Устанавливайте **с GitHub** (рекомендуемый способ на сейчас — npm-пакет
пока не опубликован):

```bash
git clone https://github.com/HamonCoffee/opencode-openrouter-media.git
cd opencode-openrouter-media
npm install
npm run build
```

Затем добавьте плагин **один раз** в глобальный конфиг OpenCode —
`~/.config/opencode/opencode.jsonc` в Linux/macOS,
`%USERPROFILE%\.config\opencode\opencode.jsonc` в Windows, — указав путь
к вашему локальному клону:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    { "package": "file:///path/to/opencode-openrouter-media", "options": { "maxBytes": 20971520 } }
  ]
}
```

Затем перезагрузите/перезапустите OpenCode и выберите через `/models`
любую модель OpenRouter, принимающую видео или аудио (плагин сам
проставит ей эти входы).

**npm (скоро):** после публикации хватит одной строки:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    { "package": "opencode-openrouter-media", "options": { "maxBytes": 20971520 } }
  ]
}
```

### Использование

Прикрепляйте через `@` как обычно:

```text
@demo.mp4 опиши, что происходит, и расшифруй речь
```

Или упоминайте файл по имени обычным текстом (без `@`):

```text
Посмотри Запись 2026-12-16 062945.mp4 и опиши, что ты видишь и слышишь
```

Относительные имена разрешаются от текущей папки проекта; абсолютные пути
работают из любого места. Имя файла нужно точное (регистр в Windows не
важен); частичные имена не сопоставляются.

### Поддерживаемые форматы и кодеки

| Тип   | Расширения контейнеров |
|-------|------------------------|
| Видео | `.mp4` `.mov` `.webm` `.mkv` `.avi` `.mpeg` `.mpg` |
| Аудио | `.mp3` `.wav` `.ogg` `.m4a` `.flac` `.aac` |

Внутри контейнеров могут быть кодеки **AV1, H.264, HEVC, VP9** и другие.
Поддерживает ли конкретную пару кодек/контейнер — зависит от провайдера,
на которого OpenRouter маршрутизирует модель.

### Опции конфигурации

Опции передаются объектной формой в `opencode.jsonc`:

| Опция        | Тип     | По умолчанию         | Описание |
|--------------|---------|----------------------|----------|
| `maxBytes`   | number  | `20971520` (20 МБ)   | Файлы больше этого размера сжимаются через ffmpeg (если доступен) или пропускаются. |
| `cacheTtlMs` | number  | `86400000` (24 ч)    | Сколько живёт кэш каталога OpenRouter до фонового обновления. `0` — обновлять при каждом старте. |
| `cacheDir`   | string  | платформенный        | Папка с файлом `openrouter-media-models.json`. |
| `ffmpeg`     | boolean | `true`               | `false` полностью отключает сжатие больших файлов через ffmpeg. |
| `debug`      | boolean | `false`              | Дополнительная диагностика (обновления каталога, подавленные дубли инъекций, решения по запросам). |

### Расходы, токены и требование $1 у OpenRouter

> **Важно:** даже для `:free`-моделей OpenRouter сейчас требует, чтобы на
> балансе воркспейса **и** в дневном лимите вашего API-ключа было не меньше
> **$1.00**, — иначе вернётся ошибка
> `This request requires at least $1.00 in balance for video`. Деньги за
> инференс `:free`-моделей при этом не списываются; доллар — это
> анти-абузный гейт. Для аудио тот же гейт встречается у некоторых
> провайдеров.

Медиа отправляется в base64 внутри JSON (≈ +33 % к размеру), а стоимость
видео/аудио-токенов зависит от нижележащего провайдера (см. страницы
моделей на OpenRouter). Плагин экономит за счёт Single-Turn Delivery
(медиа загружается один раз на запрос пользователя, а не на каждый
tool-шаг), лимита 20 МБ по умолчанию и опционального сжатия через ffmpeg.
После анализа тяжёлого видео имеет смысл начать новую сессию (`/new`)
или сделать компакцию, чтобы не тащить его контекст дальше.

### Конфиденциальность

Плагин читает только те медиафайлы, которые вы прикрепляете через `@`
или называете в запросе, только для сессий с моделью провайдера OpenRouter,
и отправляет их в OpenRouter в составе обычного запроса к модели. В логи
попадают имена файлов и размеры — никогда содержимое и ключи.

### Разработка

См. [CONTRIBUTING.md](CONTRIBUTING.md). Быстрый старт:

```bash
npm install
npm run typecheck
npm run build
npm test
```

### История создания: чистый вайбкодинг

Честное признание: этот проект был создан **полностью вайбкодом**
(100% vibe-coded) — целиком внутри самого **OpenCode**, моделью
**Meta: Muse Ember 1.1** (`meta/muse-ember-1.1:free` через OpenRouter).
Всё началось с ленивого, но очень крутого и заточенного на оптимизацию
разработчика, который хотел одного: кидать видеофайлы напрямую бесплатным
мультимодальным нейронкам прямо в OpenCode, чтобы вайбкодить ещё мощнее
и быстрее — и вообще без лишних костылей 😎😎😎

Да, это значит, что модель буквально написала себе плагин, чтобы смотреть
видео **самой**: мета-рекурсия, но с пользой. После первого успешного
теста агент наконец-то мог *видеть* скринкаст, который его просили
починить, слышать его звуковую дорожку и перестать гадать по кадрам-миниатюрам,
как турист по открыткам.

### Участники и благодарности (Contributors & Credits)

- **[`@HamonCoffee`](https://github.com/HamonCoffee)** — автор и человек-супервизор
  вайбкодинговой сессии (поставил лень, видеофайлы и большую часть требований).
- **[OpenCode](https://github.com/anomalyco/opencode)** — агентный харнесс,
  в котором всё это собиралось, тестировалось, итерировалось и выпускалось.
- **Meta: Muse Ember 1.1** (`meta/muse-ember-1.1:free` через OpenRouter) —
  ИИ-модель, которая сама себе написала этот плагин для просмотра видео
  и вёрстки: с перехватом хуков и всем остальным, чтобы смотреть видео
  своими глазами.
