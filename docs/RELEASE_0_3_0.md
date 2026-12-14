# Palimpsest v0.3.0

**The book that reads aloud — now with an honest account of what leaves the
reading room.**

Palimpsest v0.3.0 binds the original PDF to a Markdown/LaTeX text layer and
page anchors, narrates from that layer, and keeps a persistent, book-grounded
conversation beside the page. A separate LearnHarness plugin turns the same
`.hpub` into a guided course.

- [Installation and provider setup](INSTALL.md)
- [Product overview](../README.md)
- [Palimpsest Course](https://github.com/KarsAreKars/palimpsest-course)
- [Native Teaching-chat contract: LearnHarness PR #1438](https://github.com/amosblomqvist/learnharness/pull/1438)

## In this release

### The original page, with a machine-readable second layer

- The original PDF remains the reading surface.
- `content.md` preserves Markdown and LaTeX for narration, retrieval, and chat.
- The manifest aligns text spans to original page numbers and, where available,
  page geometry.
- Alignment and quality checks report unreliable conversions instead of
  treating every completed extraction as a good book.

### Narration with explicit provider choices

- **Fish Audio is the default BYOK narrator.** Connect a key under Settings →
  Integrations, choose a voice, and use the default `s2.1-pro-free` model or an
  explicitly selected paid model. Generated audio is cached on device.
- **Edge is the no-key fallback** when Fish is unconfigured or unavailable at
  narration startup. Edge is hosted, not local.
- **Local Qwen3-TTS/Kokoro remains available as an opt-in provider** after its
  Python/model setup. It is not downloaded or repaired during ordinary launch;
  an unreachable local server falls back to Edge.
- Spoken-script preparation handles print hyphenation, symbols, and mathematics
  before synthesis. Click a word to begin there, follow the spoken-passage
  underline, browse independently of the narrator, and keep listening after
  returning to the library.

### A side chat that belongs to the book

- Press `n` for direct, text-only questions beside the original page.
- Local lexical retrieval supplies relevant page-anchored passages to the
  configured OpenAI-compatible Prof endpoint.
- Answers carry inline page citations and clearly distinguish book evidence
  from general knowledge. Markdown and LaTeX are typeset.
- Conversation history is restored per book from its own `chat.json`, with a
  local cache for immediate reopening.
- The mounted notebook surface is the side chat. Experimental Desk, Workbench,
  and Study code elsewhere in the source tree is not claimed as a mounted
  v0.3.0 interface.

### Local Marker by default, hosted GLM-OCR by choice

- **Local Marker** remains the default extractor.
- No-text pages in scanned or mixed PDFs can use local OCR rescue, with
  low-confidence pages escalated and blank pages recorded as excluded. OCR
  rescue requires `llama-server`; failed tools and failed quality gates remain
  visible.
- **Hosted Z.ai GLM-OCR** is an explicit Settings option using the reader's own
  Z.ai key. The Settings disclosure states that PDF pages leave the device.
  Hosted output still goes through alignment and quality checks.

### Palimpsest Course for LearnHarness

- The separate plugin provides a **Course library** for standalone `.hpub`
  import and optional discovery from a configured Palimpsest books folder.
- Merely opening the library creates no conversation. **Start course** and
  **Resume course** are deliberate actions.
- On compatible LearnHarness hosts, Start creates and opens a native
  **Teaching** chat; Resume returns to that registered chat.
- On stock/older hosts, a managed-conversation fallback uses the configured
  strong-model default or asks for a configured model. Provider errors retain
  the imported book, route, and draft for Retry; there is no silent weaker-model
  substitution.

### Reader controls

- Plain `←` / `→` turn pages even during narration; they do not drag the reader
  back to the spoken page.
- `Shift+←` / `Shift+→` move between narration units while narration is active.
- `Space` plays/pauses enabled narration, `t` starts/stops text-to-speech, and
  `Esc` stops active narration first.
- Existing sentence/paragraph commands, page navigation, scrolled-mode half-page
  keys, `n` for side chat, `s` for sidebar, and `?` for the full shortcut list
  remain available.

## Verification gates

These are **release requirements**, not a retroactive claim that this document
itself executed them. Record fresh passing results on the exact release commit
before publishing or tagging artifacts.

### Automated application gates

Run from the repository root:

```sh
pnpm --filter @palimpsest/app test --run \
  src/__tests__/services/fish-audio-provider.test.ts \
  src/__tests__/services/narration-settings.test.ts \
  src/__tests__/services/narration-player.test.ts \
  src/__tests__/services/narration-highlight.test.ts \
  src/__tests__/services/narration-locate.test.ts \
  src/__tests__/services/book-chat.test.ts \
  src/__tests__/notebook/book-chat-renderer.test.tsx \
  src/__tests__/components/settings/IntegrationsPanel.test.tsx \
  src/__tests__/app/reader/hooks/usePagination-hardwareDomKeys.test.ts \
  src/__tests__/reader/utils/iframeEventHandlers.test.ts \
  src/__tests__/utils/narration-shortcut-migration.test.ts

python3 -m pytest \
  apps/readest-app/src-tauri/resources/hpub/tests/test_glm_ocr.py \
  apps/readest-app/src-tauri/resources/hpub/tests/hell/test_ocr_rescue.py \
  apps/readest-app/src-tauri/resources/hpub/tests/hell/test_fastpath_batches.py

pnpm --filter @palimpsest/app lint
pnpm --filter @palimpsest/app fmt:check
pnpm --filter @palimpsest/app test:rust
pnpm --filter @palimpsest/app build
```

The conversion tests must cover hosted-provider failures without credential
leaks, chunk/checkpoint behavior, scanned-page OCR rescue, and preservation of
the original-PDF/Markdown/page-anchor contract.

### Palimpsest Course gates

In a checkout of
[palimpsest-course](https://github.com/KarsAreKars/palimpsest-course):

```sh
npm ci
npm test
npm run build
```

Then run the host smoke test against both:

1. a LearnHarness build containing the public session-creation contract from
   [PR #1438](https://github.com/amosblomqvist/learnharness/pull/1438); and
2. an unmodified stock host that lacks it, to prove the managed fallback.

### Manual release acceptance

- **Clean installation:** install the DMG on macOS 12+, confirm the unsigned-app
  first-launch instruction, import a PDF, and verify the visible page is the
  original PDF after conversion.
- **Extraction:** exercise a digital-born PDF and a scanned/mixed PDF with local
  Marker. Confirm missing OCR tooling and failed quality gates are reported.
  Repeat with hosted GLM-OCR and confirm the Z.ai disclosure appears before
  import and no key enters conversion reports or logs.
- **Narration:** verify Fish BYOK synthesis, voice/model changes, cached replay,
  Edge behavior without a Fish key, and optional local Qwen after its manual
  setup. Confirm none of these paths is described as universally offline.
- **Independent navigation:** while narration plays, turn pages with plain
  arrows without forced page-follow; skip narration with Shift+arrows; pause
  with Space; leave for the library and return without double playback; use the
  return control to find the narrator.
- **Side chat:** ask a question whose answer is on a known page, inspect its
  inline citation and typeset mathematics, restart the app, and confirm only
  that book's history is restored.
- **Course library:** verify that opening the library starts nothing; Start
  opens one native Teaching chat on the compatible host; Resume reuses it; the
  stock host opens the managed fallback; a missing model/provider failure keeps
  import, route, and draft intact.
- **Release hygiene:** inspect the packaged resources and public docs for
  credentials, private book contents, stale local-voice defaults, or claims
  that dormant interfaces are mounted.

## Known limitations

### Unsigned macOS distribution

The v0.3.0 macOS build is **unsigned and not notarized**. Gatekeeper can require
right-click → **Open** on first launch. This is not equivalent to a signed,
notarized Developer ID release.

### Hosted providers, retention, and BYOK

Fish Audio and Edge receive narration text. A hosted Prof receives questions
and retrieved book passages. Hosted GLM-OCR receives PDF pages. API keys and
generated audio/history may be stored locally, but **BYOK does not imply zero
retention, local processing, or deletion by the provider**. Audio caching only
avoids repeated local app requests; it does not retract data already sent.
Review each provider's current terms and configure local alternatives for the
steps that must remain on device.

### Native LearnHarness integration is pending upstream

Native Teaching-chat creation depends on the public host contract in
[LearnHarness PR #1438](https://github.com/amosblomqvist/learnharness/pull/1438),
which is still pending. Stock hosts use Palimpsest Course's managed fallback,
not a native Teaching chat. The plugin and its installation/verification
instructions live at
[github.com/KarsAreKars/palimpsest-course](https://github.com/KarsAreKars/palimpsest-course).

### Conversion and optional local-voice setup

- The local Python/Marker conversion environment remains a manual prerequisite
  on fresh machines. Local OCR rescue also needs `llama-server`.
- OCR and hosted GLM-OCR are not universal repair authorities. Difficult
  mathematics, damaged source glyphs, blank pages, and poor scans can still
  yield warnings or failed quality gates.
- Local Qwen3-TTS/Kokoro requires Apple Silicon, a manual environment bootstrap,
  and first-use model downloads. Fish Audio and Edge remain hosted services.
- Course source-page links currently open the book in Palimpsest; exact-page
  CFI restoration still needs the reader-side page-to-CFI helper.
- Side-chat page citations are inline text, not click-to-page navigation links.
