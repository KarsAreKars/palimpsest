# Palimpsest

**The book that reads aloud.** Palimpsest is a reading room for PDF books: the
author's original page remains in view, a faithful text layer gives the book a
voice, and a conversation in the margin can lead back to the passage that
prompted it.

**Current release: v0.3.0.** Palimpsest is a fork of
[Readest](https://github.com/readest/readest), licensed AGPL-3.0-or-later.

## Install and begin

The desktop release targets **macOS 12 or later**. The optional local neural
narrator requires Apple Silicon; Fish Audio and Edge narration do not.

1. Download the DMG from [Releases](../../releases), then drag **Palimpsest**
   into Applications.
2. The macOS build is unsigned. On first launch, right-click Palimpsest and
   choose **Open**.
3. Import a PDF and let the text-layer conversion finish. Local Marker is the
   default extractor; its Python prerequisites are listed in
   [docs/INSTALL.md](docs/INSTALL.md).
4. For the default narrator, open **Settings → Integrations → Fish Audio
   voice**, paste your own Fish Audio API key, and choose **Connect**. Select a
   model and voice. The default `s2.1-pro-free` model does not require prepaid
   API credit. Without a working Fish key, narration uses Edge instead.
5. To ask the book questions, open **Settings → Integrations → The Prof — AI
   tutor**, enable it, and enter an OpenAI-compatible base URL, model, and API
   key. A local OpenAI-compatible Ollama endpoint can be used as well.

No Fish Audio key is required to read or to use Edge narration. No separate
voice-model download is required for either hosted narrator.

## The bound volume

An imported PDF becomes an **`.hpub`**: three witnesses to the same book, bound
together.

- The **original PDF** is the page you read. Palimpsest does not replace the
  author's typography with a generic reflowed edition.
- **`content.md`** carries Markdown and LaTeX mathematics for narration,
  retrieval, and conversation.
- **Page anchors** in the manifest join passages in that text layer to their
  original pages, with geometry where available.

The importer checks alignment and conversion quality before treating the text
layer as ready. Damaged font mappings and difficult mathematics can require
additional extraction or repair; a warning or failed quality gate is preferable
to a confident but invented reading.

### Local Marker and scanned pages

**Local Marker remains the default.** Scanned or image-only pages are not barred
as a category: the local route can send no-text pages through OCR rescue, with
low-confidence pages escalated for further extraction. That route needs
`llama-server` (`brew install llama.cpp`) when OCR rescue is required. Blank
pages may be excluded, and a conversion whose alignment or quality checks fail
can still be rejected.

For an explicitly hosted alternative, open **Settings → Integrations → PDF text
extraction**, choose **Hosted GLM-OCR (Z.ai)**, and supply your own Z.ai API key.
The setting discloses the boundary before import: **PDF pages are sent to Z.ai
for processing**. Hosted GLM-OCR can process scanned and mixed PDFs; its output
still passes through Palimpsest's alignment and quality checks. Local Marker can
be selected again at any time.

## The voice

**Fish Audio is the default narrator, using your own key.** Narration text is
sent to Fish Audio for synthesis, and the resulting audio is cached on this
device so re-listening does not synthesize the same unit again. Paid Fish models
use API credit on your account.

If Fish Audio is unconfigured or unavailable when narration starts, **Edge is
the fallback**. Edge is also a hosted speech service, not an offline voice.

For a local alternative, the bundled **Qwen3-TTS/Kokoro** server can be enabled
after its optional Python/model setup. Choosing a voice under **Settings →
Integrations → Narrator voice** selects that local provider; if its server is
unreachable, Palimpsest falls back to Edge. The local stack is not downloaded or
repaired merely because the app launches. See
[docs/INSTALL.md](docs/INSTALL.md#optional-local-qwen3-ttskokoro-narration).

Before speech begins, the Markdown layer is compiled into a spoken script:
line-break hyphens are rejoined, symbols and mathematics are verbalized, and
passages retain their page anchors. In the reader:

- Click a word to begin narration at that word, or use the narration control to
  start from the current page.
- The spoken passage is underlined on the original page.
- Narration **does not force the visible page to follow it**. Browse elsewhere
  with the ordinary page keys; a return control takes you back to the narrator.
- Audio continues when you leave the reader for the library. The library player
  resumes the same session rather than starting a second voice.

## A conversation in the margin

Press **`n`** to open the book's side chat. Ask a direct question and Palimpsest
retrieves relevant page-anchored passages from the local Markdown layer. The
configured Prof endpoint answers with **inline page citations** such as
`(p. 42)` and distinguishes general knowledge from evidence in the book.
Markdown and LaTeX are typeset in the conversation.

History is **persistent and per book**: it is cached for immediate reopening and
saved as `chat.json` beside that book's other files. Returning to a book or
restarting the app restores its own conversation, not a global chat feed.

The side chat is text-only and does not speak over the narrator. Its questions
and retrieved passages are sent to the AI endpoint you configure; local lexical
retrieval does not make a hosted model conversation offline.

The reader's mounted notebook surface in v0.3.0 is this side chat. Experimental
Desk, Workbench, and Study code elsewhere in the tree is not presented as a
mounted interface in this release.

## From a book to a course

[Palimpsest Course](https://github.com/KarsAreKars/palimpsest-course) is a
separate, trusted local plugin for LearnHarness. Its **Course library** imports
standalone `.hpub` books and can optionally discover a configured Palimpsest
books folder. Opening the library alone starts nothing; **Start course** and
**Resume course** are explicit actions.

- On a LearnHarness build with the compatible public `createSession` contract,
  the plugin creates and opens a native **Teaching** chat titled for the book.
  Resume returns to that same chat.
- On a stock or older host without that contract, the plugin uses its managed
  conversation fallback. It uses LearnHarness's configured strong-model default
  or asks for a configured model; it does not silently substitute a weaker one.
  Import, route, and draft state survive provider errors and retries.

The native-chat contract is still pending upstream in
[LearnHarness PR #1438](https://github.com/amosblomqvist/learnharness/pull/1438).
The stock-host fallback is therefore part of the current course experience, not
a claim that every host already has native Teaching integration.

## A small catalogue of keys

Press **`?`** in the reader for the complete shortcut list. These are the keys
most closely tied to reading and listening:

| Keys | Action |
| --- | --- |
| `←` / `→` (also `h` / `l`) | Previous / next page, including while narration plays |
| `Shift+←` / `Shift+→` | Previous / next narration unit while narration is active |
| `PageUp` / `PageDown` | Previous / next page |
| `d` / `u` | Half page down / up in scrolled mode |
| `Space` | Play / pause after narration is enabled |
| `t` | Start or stop text-to-speech |
| `Esc` | Stop active narration before closing reader panels |
| `⌘]` / `⌘[` | Next / previous sentence |
| `⌘⇧}` / `⌘⇧{` | Next / previous paragraph |
| `n` | Open or close the side chat |
| `s` | Open or close the sidebar |
| `⌘⇧P` | Command palette |

Optional Paragraph Mode changes the ordinary arrow keys into paragraph
navigation. Text-selection shortcuts retain their normal selection behavior.

## Privacy and provenance

Books, converted artifacts, cached narration, and side-chat history are stored
on your device. That is not a promise that every feature is local:

- Fish Audio and Edge receive narration text for speech synthesis.
- A hosted Prof receives your question and the retrieved book passages needed
  to answer it.
- Hosted GLM-OCR receives PDF pages when you explicitly select it.

API keys are held in the app's local settings. **BYOK changes whose account is
used; it does not change a provider's retention policy.** Review Fish Audio,
Microsoft, Z.ai, and your chosen model provider's terms before sending private
material. Local Qwen narration, local Marker extraction, and a local Prof
endpoint are available for readers who want to keep those respective steps on
device.

## Build, release notes, and license

Build prerequisites, Python sidecars, optional local voices, and provider setup
are in [docs/INSTALL.md](docs/INSTALL.md). Release features, verification gates,
and known limitations are in [docs/RELEASE_0_3_0.md](docs/RELEASE_0_3_0.md).

Palimpsest stands on [Readest](https://github.com/readest/readest). Narration
integrations include Fish Audio, Edge, and Qwen3-TTS/Kokoro through MLX; PDF
extraction uses Marker with optional hosted Z.ai GLM-OCR. Side-chat mathematics
is rendered with KaTeX.

AGPL-3.0-or-later, inherited from Readest. Palimpsest modifications are
Copyright (C) Palimpsest Contributors. See [NOTICE](NOTICE).
