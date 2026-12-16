# opencode-openrouter-media

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://github.com/HamonCoffee/opencode-openrouter-media/blob/main/LICENSE)
[![npm](https://img.shields.io/npm/v/opencode-openrouter-media)](https://www.npmjs.com/package/opencode-openrouter-media)
[![OpenCode V2](https://img.shields.io/badge/OpenCode-V2-blue)](https://opencode.ai)
[![Node.js >=22](https://img.shields.io/badge/Node.js-%3E%3D22-green)](https://nodejs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-%5E5.9-3178c6)](https://www.typescriptlang.org)

[English](#english) | [Русский](#русский)

> **English — in short.** OpenCode V2 can't send video or audio to OpenRouter
> out of the box: an attachment is rejected, or a video is stripped down to a
> few silent frames — so even a video-capable model never hears your
> soundtrack and never listens to the audio in full. This lightweight, native
> plugin for OpenCode V2 transparently intercepts media you attach as
> `@clip.mp4` / `@audio.mp3` (or simply mention by filename in your message)
> and turns it into native OpenRouter `video_url` / `input_audio` blocks —
> the model really watches the video *with sound* and hears the whole
> recording.
>
> **Why it's safe to install:** zero external runtime dependencies, no proxy
> server to run or babysit, and the source is small, open, and readable in
> minutes. It runs locally inside OpenCode and sends your media only to
> OpenRouter, inside your normal request (your standard `/connect`
> connection). It's also fail-open: if anything goes wrong, OpenCode sends
> your original prompt unchanged — your chat doesn't break because of this
> plugin.

> **Коротко по-русски:** OpenCode V2 из коробки не умеет отправлять видео и
> аудио в OpenRouter: вложение либо отклоняется, либо видео сводится к
> нескольким беззвучным кадрам — и даже модель с поддержкой видео не слышит
> звуковую дорожку и не слушает аудио целиком. Этот лёгкий нативный плагин
> для OpenCode V2 прозрачно перехватывает медиафайлы, прикреплённые через
> `@clip.mp4` / `@audio.mp3` (или просто упомянутые по имени в тексте
> сообщения), и превращает их в нативные мультимодальные блоки OpenRouter
> `video_url` / `input_audio` — модель реально смотрит видео со звуком и
> слушает запись целиком.
>
> **Почему его не страшно поставить:** ноль внешних runtime-зависимостей,
> никакого прокси-сервера, который нужно держать запущенным, а код полностью
> открыт, компактен и читается за несколько минут. Плагин работает локально
> внутри процесса OpenCode, и медиа уходит только напрямую в ваш OpenRouter —
> в составе обычного запроса по стандартному подключению (`/connect`). И он
> работает в режиме *fail-open*: если что-то пойдёт не так, OpenCode отправит
> ваш исходный запрос без изменений — обычный чат из-за плагина не сломается.

---

## English

### What it is and why you need it

OpenCode handles image attachments well, but video and audio have no native
path through to the provider — so videos are reduced to a handful of
extracted frames and audio is dropped or rejected. Models that *do*
understand video and audio on OpenRouter (Muse Ember, Qwen, Gemini, MiniMax,
GLM, Kimi and 120+ more) therefore never actually see motion, sequence or
sound from your file.

This plugin closes that gap inside OpenCode itself: it intercepts the
outgoing request to OpenRouter, drops OpenCode's frame/blob serialization
for media attachments, and injects native `video_url` / `input_audio`
content parts instead. No frame sampling, no retelling by a middleman, and
no separate process to keep running — the coding model perceives motion,
sequence and sound directly.

Just attach a file in chat, exactly as you would a screenshot:

```text
@demo.mp4 Describe what happens in this video, and transcribe any speech.
```

Plain-text mentions work too — no `@` needed:

```text
Look at my screen recording.mp4 and describe what you see and hear.
```

Relative names resolve against the current project folder; absolute paths
work from anywhere. Filenames must be exact (case-insensitive on Windows);
partial names are not matched.

### Install in one step

Add the plugin **once** to your global OpenCode config —
`~/.config/opencode/opencode.jsonc` on Linux/macOS,
`%USERPROFILE%\.config\opencode\opencode.jsonc` on Windows:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    { "package": "opencode-openrouter-media" }
  ]
}
```

Restart OpenCode, pick any video- or audio-capable OpenRouter model with
`/models`, and attach media as usual. That's it — no per-project config and
no server to start. (Requires OpenCode V2 and Node.js >= 22.)

**Prefer running from GitHub sources?** For development or offline use:

```bash
git clone https://github.com/HamonCoffee/opencode-openrouter-media.git
cd opencode-openrouter-media
npm install
npm run build
```

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    { "package": "file:///path/to/opencode-openrouter-media" }
  ]
}
```

### Why it's convenient and safe

- **120+ models, auto-detected — nothing to maintain.** On startup the
  plugin reads the public OpenRouter catalog (cached for 24 h, refreshed in
  the background) and advertises video/audio inputs for every model that
  declares them. New models start working without you editing any config —
  there is no hard-coded model list to keep up to date.
- **Two ways to attach.** The familiar `@` picker in the TUI, or simply
  mention the file by name in your message — quoted paths, absolute Windows
  paths, spaces and Cyrillic filenames are all supported.
- **Single-Turn Delivery saves money.** In multi-step agent loops (tool
  calls continuing the same prompt) the heavy base64 media block is sent
  only on the first request. After the first successful response, later
  steps don't resend it — saving tokens, money and context. (Trade-off:
  later steps rely on the model's own earlier output instead of re-reading
  the media.)
- **Large files compress themselves — optionally.** If `ffmpeg` is on your
  `PATH`, oversized video is transcoded to 720p MP4 (480p fallback) and
  audio to 64 kbps MP3, cached for reuse. Without `ffmpeg` — or with
  `"ffmpeg": false` — an oversized file is simply skipped with a clear log
  line; the request itself never crashes.
- **Fail-open, always.** Any error leaves your original prompt/request
  untouched, and exact-duplicate media parts are never injected twice. The
  plugin reads only files you attach or name, only for OpenRouter sessions,
  and logs file names and sizes — never contents or credentials.

### Supported formats and configuration

| Kind  | Extensions                                              |
|-------|---------------------------------------------------------|
| Video | `.mp4` `.mov` `.webm` `.mkv` `.avi` `.mpeg` `.mpg`     |
| Audio | `.mp3` `.wav` `.ogg` `.m4a` `.flac` `.aac`             |

Containers may carry **AV1, H.264, HEVC, VP9** and other codecs. Whether a
specific codec/container pair is decoded depends on the upstream provider
OpenRouter routes the model to.

Optional settings go in the object form (`"package": "..."`, `"options": { ... }`):

| Option       | Type    | Default            | Description |
|--------------|---------|--------------------|-------------|
| `maxBytes`   | number  | `20971520` (20 MB) | Files larger than this are compressed with ffmpeg (if available) or skipped. |
| `cacheTtlMs` | number  | `86400000` (24 h)  | How long the cached OpenRouter catalog is reused before a background refresh. `0` forces a refresh on every startup. |
| `cacheDir`   | string  | platform default   | Directory holding `openrouter-media-models.json`. |
| `ffmpeg`     | boolean | `true`             | Set `false` to disable ffmpeg compression of oversized files entirely. |
| `debug`      | boolean | `false`            | Extra diagnostic logging (catalog refreshes, suppressed duplicate injections, per-request decisions). |

### Good to know: OpenRouter's $1.00 gate for video

> **Important:** even for `:free` models, OpenRouter currently requires the
> workspace balance **and** your API key's daily limit to be at least
> **$1.00** before serving a video request. Otherwise it returns
> `This request requires at least $1.00 in balance for video`. No money is
> charged for free-model inference itself; the dollar is an anti-abuse gate.
> Some audio providers apply the same rule.

Media is sent base64-encoded inside the JSON request (≈ +33 % bytes), and
video/audio token pricing depends on the upstream provider (see the model's
page on OpenRouter). Single-Turn Delivery and the 20 MB default cap keep
costs down. After analysing a heavy video, consider `/new` or compaction so
later turns don't carry its context with them.

### How this was made: 100% vibe-coded

Confession time: this plugin was **100% vibe-coded** — written entirely
inside OpenCode itself by **Meta: Muse Ember 1.1**
(`meta/muse-ember-1.1:free` via OpenRouter), prompted by a gloriously lazy
but extremely optimization-minded developer whose one burning desire was to
throw video files straight into free multimodal models inside OpenCode, so
he could vibe-code even harder, even faster, and with zero kludges in
between.

Yes, that means the model literally wrote a plugin so that it could watch
videos **itself** — meta-recursion, but make it useful: after the first
successful test, the agent could finally *see* the screen recording it had
just been asked to fix, hear its soundtrack, and stop guessing from frame
thumbnails like a tourist reading a postcard.

**Credits:**

- **[`@HamonCoffee`](https://github.com/HamonCoffee)** — author and human
  supervisor of the vibe-coding session (supplied the laziness, the video
  files, and most of the requirements).
- **[OpenCode](https://github.com/anomalyco/opencode)** — the agentic
  harness in which all of this was built, tested, iterated and shipped.
- **Meta: Muse Ember 1.1** (`meta/muse-ember-1.1:free` via OpenRouter) —
  the AI model that wrote this plugin for itself: hook interception and
  all, so it could watch videos and lay out code with its own eyes.

Want to read the code or contribute? See
[CONTRIBUTING.md](https://github.com/HamonCoffee/opencode-openrouter-media/blob/main/CONTRIBUTING.md).

---

## Русский

### Что это и зачем оно нужно

OpenCode хорошо справляется с картинками, но у видео и аудио нет нативного
пути к провайдеру — поэтому видео сводятся к нескольким вырезанным кадрам, а
аудио отбрасывается или отклоняется. Модели, которые на OpenRouter *умеют*
видео и аудио (Muse Ember, Qwen, Gemini, MiniMax, GLM, Kimi и ещё 120+),
поэтому на практике не видят движения и последовательности и не слышат звук
из вашего файла.

Этот плагин закрывает разрыв внутри самого OpenCode: он перехватывает
исходящий запрос к OpenRouter, убирает собственную сериализацию медиа-
вложений OpenCode (кадры/блобы) и вместо неё подмешивает нативные блоки
`video_url` / `input_audio`. Без нарезки кадров, без пересказа посредника и
без отдельного процесса, который нужно держать запущенным, — модель
воспринимает движение, последовательность и звук напрямую.

Просто прикрепите файл в чате, как вы прикрепляете скриншот:

```text
@demo.mp4 опиши, что происходит в этом видео, и расшифруй речь
```

Работает и упоминание имени файла обычным текстом — `@` не обязателен:

```text
Посмотри Запись 2026-12-16 062945.mp4 и опиши, что ты видишь и слышишь
```

Относительные имена разрешаются от текущей папки проекта; абсолютные пути
работают из любого места. Имя файла нужно точное (регистр в Windows не
важен); частичные имена не сопоставляются.

### Установка в один шаг

Добавьте плагин **один раз** в глобальный конфиг OpenCode —
`~/.config/opencode/opencode.jsonc` в Linux/macOS,
`%USERPROFILE%\.config\opencode\opencode.jsonc` в Windows:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    { "package": "opencode-openrouter-media" }
  ]
}
```

Перезапустите OpenCode, выберите через `/models` любую модель OpenRouter с
поддержкой видео или аудио и прикрепляйте медиа как обычно. Всё — без
настроек в каждом проекте и без сервера, который нужно запускать.
(Требуются OpenCode V2 и Node.js >= 22.)

**Хотите запускать из исходников на GitHub?** Для разработки или офлайна:

```bash
git clone https://github.com/HamonCoffee/opencode-openrouter-media.git
cd opencode-openrouter-media
npm install
npm run build
```

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    { "package": "file:///path/to/opencode-openrouter-media" }
  ]
}
```

### Почему это удобно и безопасно

- **120+ моделей определяются автоматически — поддерживать нечего.** При
  старте плагин читает публичный каталог OpenRouter (кэш на 24 часа,
  фоновое обновление) и проставляет входы видео/аудио всем моделям, которые
  их заявляют. Новые модели начинают работать без правок в вашем конфиге —
  никакого хардкод-списка, который нужно актуализировать вручную.
- **Два способа прикрепить.** Привычный выбор через `@` в TUI или просто
  имя файла в тексте сообщения — поддерживаются кавычки, абсолютные
  Windows-пути, пробелы и кириллица.
- **Single-Turn Delivery экономит деньги.** В многошаговых агентных циклах
  (tool calls в рамках одного запроса) тяжёлый base64-блок медиа уходит
  только в первом запросе. После первого успешного ответа поздние шаги его
  не переотправляют — экономия токенов, денег и контекста. (Компромисс:
  поздние шаги опираются на собственный вывод модели, а не перечитывают
  медиа заново.)
- **Большие файлы сжимаются сами — опционально.** Если `ffmpeg` есть в
  `PATH`, слишком тяжёлое видео перекодируется в MP4 720p (фолбэк 480p),
  а аудио — в MP3 64 кбит/с, результат кэшируется для повторного
  использования. Без `ffmpeg` (или с `"ffmpeg": false`) слишком большой
  файл просто пропускается с понятной записью в логе — сам запрос при этом
  не падает.
- **Fail-open — всегда.** Любая ошибка оставляет ваш исходный
  запрос/промпт нетронутым, точные дубли медиа-блоков не отправляются
  повторно. Плагин читает только те файлы, которые вы прикрепляете или
  называете, только для сессий с OpenRouter, а в логи попадают имена файлов
  и размеры — никогда содержимое и ключи.

### Поддерживаемые форматы и настройки

| Тип   | Расширения                                         |
|-------|----------------------------------------------------|
| Видео | `.mp4` `.mov` `.webm` `.mkv` `.avi` `.mpeg` `.mpg` |
| Аудио | `.mp3` `.wav` `.ogg` `.m4a` `.flac` `.aac`         |

Внутри контейнеров могут быть кодеки **AV1, H.264, HEVC, VP9** и другие.
Поддерживает ли конкретную пару кодек/контейнер именно ваш случай, зависит
от провайдера, на которого OpenRouter маршрутизирует модель.

Опциональные настройки передаются объектной формой
(`"package": "..."`, `"options": { ... }`):

| Опция        | Тип     | По умолчанию          | Описание |
|--------------|---------|-----------------------|----------|
| `maxBytes`   | number  | `20971520` (20 МБ)    | Файлы больше этого размера сжимаются через ffmpeg (если доступен) или пропускаются. |
| `cacheTtlMs` | number  | `86400000` (24 ч)     | Сколько живёт кэш каталога OpenRouter до фонового обновления. `0` — обновлять при каждом старте. |
| `cacheDir`   | string  | платформенный         | Папка с файлом `openrouter-media-models.json`. |
| `ffmpeg`     | boolean | `true`                | `false` полностью отключает сжатие больших файлов через ffmpeg. |
| `debug`      | boolean | `false`               | Дополнительная диагностика (обновления каталога, подавленные дубли инъекций, решения по запросам). |

### Хорошо знать: порог $1.00 у OpenRouter для видео

> **Важно:** даже для `:free`-моделей OpenRouter сейчас требует, чтобы на
> балансе воркспейса **и** в дневном лимите вашего API-ключа было не меньше
> **$1.00**, — иначе вернётся ошибка
> `This request requires at least $1.00 in balance for video`. Деньги за
> инференс `:free`-моделей при этом не списываются; доллар — это
> анти-абузный гейт. Для аудио тот же гейт встречается у некоторых
> провайдеров.

Медиа отправляется в base64 внутри JSON (≈ +33 % к размеру), а стоимость
видео/аудио-токенов зависит от нижележащего провайдера (см. страницу модели
на OpenRouter). Single-Turn Delivery и лимит 20 МБ по умолчанию держат
расходы под контролем. После анализа тяжёлого видео имеет смысл начать
новую сессию (`/new`) или сделать компакцию, чтобы не тащить его контекст
дальше.

### Как это было сделано: 100% вайбкодинг

Честное признание: этот плагин был создан **полностью вайбкодом**
(100% vibe-coded) — целиком внутри самого OpenCode моделью
**Meta: Muse Ember 1.1** (`meta/muse-ember-1.1:free` через OpenRouter). Всё
началось с ленивого, но очень крутого и заточенного на оптимизацию
разработчика, который хотел одного: кидать видеофайлы напрямую бесплатным
мультимодальным нейронкам прямо в OpenCode, чтобы вайбкодить ещё мощнее и
быстрее — и вообще без лишних костылей.

Да, это значит, что модель буквально написала себе плагин, чтобы смотреть
видео **самой**: мета-рекурсия, но с пользой. После первого успешного теста
агент наконец-то мог *видеть* скринкаст, который его просили починить,
слышать его звуковую дорожку и перестать гадать по кадрам-миниатюрам, как
турист по открыткам.

**Участники и благодарности (Credits):**

- **[`@HamonCoffee`](https://github.com/HamonCoffee)** — автор и
  человек-супервизор вайбкодинговой сессии (поставил лень, видеофайлы и
  большую часть требований).
- **[OpenCode](https://github.com/anomalyco/opencode)** — агентный харнесс,
  в котором всё это собиралось, тестировалось, итерировалось и выпускалось.
- **Meta: Muse Ember 1.1** (`meta/muse-ember-1.1:free` через OpenRouter) —
  ИИ-модель, которая сама себе написала этот плагин для просмотра видео:
  с перехватом хуков и всем остальным, чтобы смотреть видео своими глазами.

Хотите прочитать код или помочь с развитием? См.
[CONTRIBUTING.md](https://github.com/HamonCoffee/opencode-openrouter-media/blob/main/CONTRIBUTING.md).
