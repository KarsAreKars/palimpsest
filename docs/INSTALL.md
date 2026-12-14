# Installing and setting up Palimpsest v0.3.0

## Requirements

- **macOS 12 or later** for the desktop release.
- A network connection for Fish Audio or Edge narration, hosted AI chat, and
  hosted GLM-OCR. Each is configured separately.
- **Apple Silicon** only for the optional local Qwen3-TTS/Kokoro narrator.
- The **local Marker PDF converter** currently requires a Python 3.12
  environment with the `marker-pdf` stack. This is a manual prerequisite in
  v0.3.0; see [PDF conversion](#pdf-conversion-marker-default-hosted-glm-ocr-optional).

## Install the app

1. Download the DMG from [Releases](../../releases).
2. Drag **Palimpsest** into Applications.
3. The build is unsigned. On first launch only, right-click **Palimpsest** and
   choose **Open**.
4. Import a PDF and wait for its text-layer preparation to finish before using
  narration or side chat.

Ordinary first launch does **not** download the multi-gigabyte local voice
stack. Fish Audio and Edge need no local speech models.

## Narration setup

### Fish Audio — default, bring your own key

1. Create or use a Fish Audio API key on your own account.
2. In Palimpsest, open **Settings → Integrations → Fish Audio voice**.
3. Paste the key and choose **Connect**.
4. Choose a model and a voice. `s2.1-pro-free` is the default and works without
   prepaid API credit. The other listed models require Fish Audio API credit,
   which is separate from subscription credit.

The key is stored in local app settings. Narration text is sent to Fish Audio;
generated audio is cached on the device so repeated listening need not generate
the same unit again. Provider retention remains subject to Fish Audio's terms.

If no Fish key is configured, or Fish cannot be reached when narration starts,
Palimpsest uses **Edge** narration instead. Edge needs no API key, but it is also
a hosted speech service.

### Optional local Qwen3-TTS/Kokoro narration

The local narrator is opt-in. Its Python environment and models are not
installed during ordinary app launch.

From a source checkout, run:

```sh
bash apps/readest-app/src-tauri/resources/tts/bootstrap_voice.sh
```

For a packaged installation, the same `bootstrap_voice.sh` is in the app's
`Contents/Resources/resources/tts` resource directory. The script creates or
validates `~/.palimpsest/venv` and installs the local speech packages
(approximately 300 MB before model downloads). Restart Palimpsest afterward,
then open **Settings → Integrations → Narrator voice** and choose a local voice.
Choosing a voice also selects the local provider.

Models download on first use and are cached in `~/.cache/huggingface`:

| Local voice family | Approximate first-use download |
| --- | ---: |
| Kokoro voices | 160 MB |
| Qwen3-TTS and cloned voices | 2 GB |

Allow roughly 4 GB if installing and using the full local voice stack. Local
synthesis requires Apple Silicon and MLX. If the local server cannot be reached,
narration falls back to Edge rather than leaving the book silent.

## Side-chat setup

1. Open **Settings → Integrations → The Prof — AI tutor**.
2. Enable the Prof.
3. Enter an **OpenAI-compatible base URL**, the exact **model ID**, and your API
   key, then use **Test connection**.

OpenRouter is the default base URL. A local Ollama installation can be used
through its OpenAI-compatible endpoint (normally
`http://127.0.0.1:11434/v1`) with an installed model name.

Press `n` in a prepared book to open its side chat. History is saved per book in
`chat.json`. With a hosted endpoint, your question and the retrieved book
passages leave the device; with a local compatible endpoint, that conversation
can remain local.

## PDF conversion: Marker default, hosted GLM-OCR optional

### Local Marker

Marker is the default extraction method and runs on the device. On a fresh
machine, prepare Python 3.12 with the `marker-pdf` stack before importing. The
converter and its dependency expectations are in:

- `apps/readest-app/src-tauri/resources/hpub/make_hpub.py`
- `apps/readest-app/src-tauri/resources/hpub/`

Palimpsest looks for `PALIMPSEST_PYTHON` first, then its managed `hpub-venv`,
then `python3`. Set `PALIMPSEST_PYTHON` to the environment's Python executable
when using a custom location.

Install `llama-server` for OCR rescue of scanned/no-text pages and for affected
math-heavy pages:

```sh
brew install llama.cpp
```

Scanned and mixed PDFs are handled through OCR rescue rather than rejected
simply for lacking an embedded text layer. Low-confidence pages can escalate to
another extraction pass; blank pages can be excluded. Missing OCR tools,
unrecoverable pages, and failed alignment/quality gates are reported rather
than silently producing an unreliable book.

### Hosted Z.ai GLM-OCR

1. Open **Settings → Integrations → PDF text extraction**.
2. Change **Extraction method** from **Local Marker (default)** to **Hosted
   GLM-OCR (Z.ai)**.
3. Enter your own **Z.ai API key**.
4. Import the PDF.

The setting's disclosure is literal: **PDF pages leave this device and are sent
to Z.ai for processing**. This applies to scanned and digital-born pages alike
when the hosted extractor is selected. The key is passed only to the selected
conversion process and is not written to conversion reports. Z.ai's own data
use and retention terms still apply.

The Python converter and packaging checks remain in use; hosted GLM-OCR changes
the extraction backend, not the requirement to produce a valid Markdown/LaTeX
text layer and page-aligned manifest. Select **Local Marker** again to stop using
hosted OCR for subsequent imports.

## Build from source

Prerequisites: Node 22+, pnpm (the repository pins `pnpm@11.1.1`), stable Rust,
and the Python conversion environment above if you intend to import PDFs.

```sh
pnpm install
pnpm --filter @palimpsest/app build
cd apps/readest-app
pnpm tauri build
```

The packaged app loads its Python resources from `src-tauri/resources`. The app
version is read from `apps/readest-app/package.json`.

Useful implementation locations:

- `apps/readest-app/src/services/narration/` — narration session, providers,
  spoken-script construction, highlighting, and playback.
- `apps/readest-app/src/app/reader/components/notebook/BookChat.tsx` — mounted
  side chat and per-book history.
- `apps/readest-app/src/services/professor/bookChat.ts` — local page-anchored
  retrieval and citation instructions.
- `apps/readest-app/src-tauri/resources/hpub/make_hpub.py` — local conversion,
  OCR rescue, alignment, quality gates, and packaging.
- `apps/readest-app/src-tauri/resources/hpub/glm_ocr.py` — explicitly selected
  hosted Z.ai extraction adapter.
- `apps/readest-app/src-tauri/src/voice_server.rs` — lazy local voice-server
  lifecycle and opt-in repair behavior.
