#!/usr/bin/env python3
"""Palimpsest extraction sidecar: digital-born PDF -> .hpub dual-layer package.

Pipeline (master plan §3 + HPUB 2.0 T1–T3):
  1. Text-layer coverage report (telemetry). No-text pages route per page:
     local OCR rescue (T3) or the explicitly selected hosted GLM-OCR lane.
     A local backend without llama-server rejects loudly with the install
     hint (K4/P22); the hosted lane uses the user's Z.ai credential.
  2. Marker extraction (math-aware, formula OCR -> LaTeX) by default, or
     physical-PDF chunks through the selectable hosted GLM-OCR adapter.
     Fast path: the VLM runs only on flagged pages, in D1-watchdog batches
     (per-batch client timeout, fresh-connection retry, visible
     degradation); long books run the full lane in 200-page chunks (K5).
  3. manifest.json: page <-> MD char-span alignment (shingle anchoring,
     proven 94% mean containment on the phase-0 worst case) + per-block
     bboxes from Marker's JSON tree. Every span carries provenance
     (pdftext/vlm/ocr/epub) + confidence (I3).
  4. Quality gate: token containment per page (mean >= 0.90, min >= 0.70).
     Failure = failed import, not a degraded book (hard constraint #2).
  5. Package: --out-dir writes unpacked artifacts; --out-hpub writes the zip.

Stdout protocol: progress lines to stderr; the LAST stdout line is a JSON
result object. Exit codes: 0 ok · 2 ocr backend unavailable · 3 quality gate /
font_lie / empty extraction · 1 error.

Requires the marker-pdf environment (marker 2.x, pypdfium2, pdftext,
surya-ocr, llama-server for OCR/VLM pages).
"""
import argparse
import json
import os
import re
import shutil
import sys
import threading
import time
import urllib.request
import zipfile
from pathlib import Path

SHINGLE = 6
MAX_SHINGLE_OCCURRENCES = 25  # shingles too common to anchor a page

# A page whose vote matched this fraction of its shingles (or more) is a
# confident anchor: it may advance the monotonic cursor. Below it, the vote
# is distrusted and the page is demoted to unmatched (healed later by
# interpolation between confident neighbors). One shaky anchor must never
# drag the cursor across a chapter — the Almanack failure mode: a 14-token
# divider page (conf 0.14) carried a quote that reappears later in the book,
# voted the WRONG occurrence ~1900 tokens ahead, and the cursor clamp then
# zeroed pages 157-166's windows even though their own votes were correct.
MIN_ANCHOR_CONFIDENCE = 0.5

# Coverage gate: a page with fewer extractable alnum chars than this has no
# usable text layer. If more than MAX_NOTEXT_FRACTION of pages are no-text,
# the book is a scan.
MIN_PAGE_TEXT_CHARS = 20
MAX_NOTEXT_FRACTION = 0.20

# Quality gate (amendment A2 — class-aware: strict where tokens exist,
# lenient where they legitimately don't):
#   prose pages   — per-page containment >= 0.70, prose mean >= 0.85
#   mixed pages   — per-page containment >= 0.50 (figure tokens legitimately
#                   missing from the text layer)
#   visual pages  — excluded from containment scoring (diagrams became images)
#   drift signal  — >= 3 consecutive failing prose/mixed pages rejects the book
#   backstop      — < 50% of pages anchored rejects outright, any classes
MIN_PROSE_CONTAINMENT = 0.70
MIN_PROSE_MEAN_CONTAINMENT = 0.85
MIN_MIXED_CONTAINMENT = 0.50
MAX_FAILING_RUN = 3
MIN_ANCHORED_FRACTION = 0.50

# Constraint #2 enforced directly: a math-dense PDF whose text layer lost the
# math is a failed import even if prose containment passes.
MIN_EQUATION_REGIONS_FOR_CHECK = 20
MIN_MD_MATH_FRACTION = 0.20

# Page classification by visual-block bbox area share.
VISUAL_BLOCK_TYPES = {"Picture", "Diagram", "Table", "TableOfContents", "Figure", "FigureGroup"}
VISUAL_PAGE_THRESHOLD = 0.50
MIXED_PAGE_THRESHOLD = 0.15


_T0 = time.monotonic()


def log(msg: str) -> None:
    print(f"[make_hpub +{time.monotonic() - _T0:7.1f}s] {msg}", file=sys.stderr, flush=True)


class _Heartbeat:
    """Emit a log() tick every `interval_s` while a long phase runs. The
    Rust parent kills the sidecar after 10 min of stderr silence; marker's
    page loop and a blocked LLM socket can both sit silent far longer than
    that. Daemon thread: never blocks interpreter exit.

    Progress-aware (review finding, 2026-09-10): an UNCONDITIONAL heartbeat
    resets the Rust stall timer forever, so a truly wedged phase could never
    trip the watchdog. The heartbeat therefore goes quiet after
    `max_silent_s` without a beat() from the main loop. Phases with no
    progress hook (marker is a black-box call, no beat source) get at most
    max_silent + Rust's 10 min before the kill (~25 min) — long enough for
    any legitimate silent stretch (hybrid VLM runs measure ~2-4 s/page),
    short enough that a wedge dies loudly instead of at the 2h hard cap."""

    def __init__(self, label: str, interval_s: float = 30.0, max_silent_s: float = 900.0) -> None:
        self._label = label
        self._interval = interval_s
        self._max_silent = max_silent_s
        self._progress = 0
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, daemon=True)

    def beat(self) -> None:
        """Main-loop progress pulse — resets the silence budget."""
        self._progress += 1

    def _run(self) -> None:
        last = -1
        silent = 0.0
        while not self._stop.wait(self._interval):
            if self._progress != last:
                last = self._progress
                silent = 0.0
                log(f"{self._label} still running…")
            elif silent < self._max_silent:
                silent += self._interval
                log(f"{self._label} still running…")
            # else: stay quiet — if the phase is truly wedged, the Rust
            # stall watchdog now gets its chance to fire.

    def __enter__(self) -> "_Heartbeat":
        self._thread.start()
        return self

    def __exit__(self, *exc) -> None:
        self._stop.set()
        self._thread.join(timeout=1)


def emit(result: dict, code: int) -> None:
    print(json.dumps(result))
    sys.exit(code)


# ─── 1. coverage ─────────────────────────────────────────────────────────────

def _text_layer_chars(text: str) -> int:
    """Chars that count as a usable text layer: latin alnum + CJK scripts
    (K1 — the old [^a-z0-9] count read every CJK page as no-text/'scanned',
    r1 P18). Latin behaviour is byte-identical to the old char count;
    each CJK char is one token of length one."""
    return sum(len(t) for t in _TOKEN_RE.findall(text.lower()))


def extract_page_texts(pdf_path: str) -> list[str]:
    """Per-page text-layer text. Uses pypdf (the extractor phase-0 alignment
    was validated with); pypdfium2's reading order differs on table-heavy
    pages enough to perturb containment scoring."""
    from pypdf import PdfReader

    reader = PdfReader(pdf_path)
    return [(page.extract_text() or "") for page in reader.pages]



def despace_page_text(text: str) -> tuple[str, bool]:
    """Letter-spaced text layers ("T h e s a m e w a y …" — every glyph its
    own token) break word-shingle alignment while looking healthy to the
    coverage check. Detect pages whose tokens are >50% single chars and
    rejoin the runs into words."""
    toks = text.split()
    if len(toks) < 20:
        return text, False
    singles = sum(1 for t in toks if len(re.sub(r"[^a-z0-9']", "", t.lower())) <= 1)
    if singles / len(toks) < 0.5:
        return text, False
    out: list[str] = []
    buf: list[str] = []
    for t in toks:
        core = re.sub(r"[^a-z0-9']", "", t.lower())
        if 0 < len(core) <= 1:
            buf.append(core)
        else:
            if buf:
                out.append("".join(buf))
                buf = []
            out.append(t)
    if buf:
        out.append("".join(buf))
    return " ".join(out), True


def coverage_report(page_texts: list[str], allow_scanned: bool = False) -> None:
    """No-text pages route to local OCR rescue, the VLM lane, or the
    explicitly selected hosted GLM-OCR lane instead of killing the book."""
    no_text = sum(1 for t in page_texts if _text_layer_chars(t) < MIN_PAGE_TEXT_CHARS)
    fraction = no_text / max(len(page_texts), 1)
    log(f"coverage: {no_text}/{len(page_texts)} no-text pages ({fraction:.0%})")
    if allow_scanned:
        log("coverage: scanned pages admitted to the explicit hosted OCR lane")



def _llama_server_binary() -> str | None:
    """Resolve the llama-server binary the surya OCR/VLM backend shells out
    to. GUI apps on macOS get a bare launchd PATH (no /opt/homebrew/bin), so
    look in the standard install locations explicitly."""
    env_bin = os.environ.get("LLAMA_CPP_BINARY")
    if env_bin and Path(env_bin).exists():
        return env_bin
    from shutil import which

    for cand in (
        which("llama-server"),
        "/opt/homebrew/bin/llama-server",
        "/usr/local/bin/llama-server",
    ):
        if cand and Path(cand).exists():
            return cand
    return None


def ensure_llama_cpp() -> None:
    """surya2's OCR backend shells out to llama-server; bind LLAMA_CPP_BINARY
    (and the decode-parallel default) BEFORE marker imports surya — pydantic
    settings bind env vars at import time. Must run before the first surya
    import in this process."""
    if os.environ.get("LLAMA_CPP_BINARY"):
        return
    cand = _llama_server_binary()
    if cand:
        os.environ["LLAMA_CPP_BINARY"] = cand
        log(f"llama-server resolved: {cand}")
        # Decode-throughput sweet spot measured on math-dense slices
        # (2026-09-05): 8 slots (surya default) → 3.8 s/page; 32 → 2.9;
        # 64 no better. Must be set BEFORE marker imports surya (pydantic
        # binds env at import). Explicit env always wins.
        os.environ.setdefault("SURYA_INFERENCE_PARALLEL", "32")
        return
    log("llama-server NOT found — surya's llamacpp backend will fail (brew install llama.cpp)")


def require_ocr_backend() -> None:
    """K4/P22: a book whose pages need OCR rescue, on a machine without
    llama-server, rejects loudly with the install hint — never a silent
    degradation, never a generic 'scanned' death. No-op when the binary
    resolves (the common case pays zero)."""
    if _llama_server_binary() is not None:
        return
    emit(
        {
            "status": "rejected",
            "reason": "ocr_unavailable",
            "detail": (
                "This book has pages with no text layer (scanned), and OCR "
                "rescue needs llama-server, which was not found on this "
                "machine. Install it: macOS: brew install llama.cpp · Linux: "
                "brew install llama.cpp or download from "
                "https://github.com/ggml-org/llama.cpp/releases — or set "
                "LLAMA_CPP_BINARY to the binary path."
            ),
        },
        2,
    )



# ─── 2. marker extraction ────────────────────────────────────────────────────

# ─── model acquisition watchdog (receipt R1) ────────────────────────────────
#
# R1: a stalled Hugging Face model download slept at 0% CPU forever — no
# timeout, no retry, no error. huggingface_hub (used inside marker's
# create_model_dict) honors HF_HUB_DOWNLOAD_TIMEOUT / HF_HUB_ETAG_TIMEOUT
# per connection, but nothing bounded the TOTAL acquisition: one wedged
# connection was one wedged import. This wrapper bounds attempts + total
# time, takes a fresh connection per attempt (every attempt constructs new
# clients; nothing socket-level survives a failure), and keeps stderr alive
# with cache-dir growth beats so the Rust stall watchdog sees progress
# during a slow-but-honest download. No marker internals are patched.

ACQUIRE_MAX_ATTEMPTS = 3
ACQUIRE_TOTAL_DEADLINE_S = 1800.0  # hard cap across ALL attempts (I1)
ACQUIRE_POLL_INTERVAL_S = 30.0
ACQUIRE_TIMEOUT_DEFAULT_S = "30"


def _hf_cache_dir() -> Path:
    root = os.environ.get("HF_HOME")
    if root:
        return Path(root) / "hub"
    return Path.home() / ".cache" / "huggingface" / "hub"


def _dir_size_bytes(path: Path) -> int:
    total = 0
    try:
        for p in path.rglob("*"):
            if p.is_file():
                total += p.stat().st_size
    except OSError:
        pass
    return total


def _acquire_with_retry(acquire, label: str, cache_dir: Path | None = None):
    """Run `acquire()` (e.g. marker's create_model_dict) under the R1
    contract: HF timeout defaults unless user-set, HF_TOKEN passthrough,
    <=ACQUIRE_MAX_ATTEMPTS attempts on fresh connections inside one total
    deadline, cache-dir-size beats on stderr every 30 s. Raises
    RuntimeError naming `label` when every attempt fails."""
    os.environ.setdefault("HF_HUB_DOWNLOAD_TIMEOUT", ACQUIRE_TIMEOUT_DEFAULT_S)
    os.environ.setdefault("HF_HUB_ETAG_TIMEOUT", ACQUIRE_TIMEOUT_DEFAULT_S)
    token = os.environ.get("HF_TOKEN")
    if token:
        # huggingface_hub reads HF_TOKEN natively; set the legacy alias too
        # so either spelling reaches the downloader (K6: env passthrough
        # only, no credential UI this campaign).
        os.environ.setdefault("HUGGING_FACE_HUB_TOKEN", token)
        log(f"HF_TOKEN present — passing through to huggingface_hub ({len(token)} chars)")
    deadline = time.monotonic() + ACQUIRE_TOTAL_DEADLINE_S
    watch_dir = cache_dir or _hf_cache_dir()
    stop = threading.Event()
    last_size = _dir_size_bytes(watch_dir)

    def _poll() -> None:
        nonlocal last_size
        while not stop.wait(ACQUIRE_POLL_INTERVAL_S):
            size = _dir_size_bytes(watch_dir)
            grown_mb = (size - last_size) / 1e6
            last_size = size
            log(
                f"acquiring {label}: cache at {size / 1e9:.2f} GB "
                f"({'+' if grown_mb >= 0 else ''}{grown_mb:.1f} MB in the last "
                f"{ACQUIRE_POLL_INTERVAL_S:.0f}s)"
            )

    poller = threading.Thread(target=_poll, daemon=True, name="acquire-poller")
    poller.start()
    last_exc: Exception | None = None
    try:
        for attempt in range(1, ACQUIRE_MAX_ATTEMPTS + 1):
            if time.monotonic() > deadline:
                log(f"acquire {label}: total deadline reached before attempt {attempt}")
                break
            try:
                if attempt > 1:
                    log(f"acquire {label}: fresh connection (attempt {attempt}/{ACQUIRE_MAX_ATTEMPTS})")
                return acquire()
            except Exception as e:  # noqa: BLE001 — stall class: fail fast, retry fresh
                last_exc = e
                log(f"acquire {label}: attempt {attempt}/{ACQUIRE_MAX_ATTEMPTS} failed: {type(e).__name__}: {e}")
    finally:
        stop.set()
        poller.join(timeout=1)
    raise RuntimeError(
        f"could not acquire {label} after {ACQUIRE_MAX_ATTEMPTS} attempts: {last_exc}"
    )


def marker_extract(
    pdf_path: str,
    cache_dir: Path | None = None,
    use_llm: bool = False,
    page_range: list[int] | None = None,
):
    """One build_document pass, rendered to Markdown + JSON. Returns
    (md_text, doc_tree, images{name: PIL.Image}). Caches to disk so
    alignment/gate iteration doesn't pay the ~3.4 s/page Marker cost twice.

    use_llm=True routes blocks through an LLM service (OpenRouter when
    OPENROUTER_API_KEY is set): display equations come back as real LaTeX
    instead of images/silence — the difference between a math book that
    narrates and one that skips every formula (constraint #2)."""
    ensure_llama_cpp()
    cache_key = "llm" if use_llm else "plain"
    if page_range is not None:
        import hashlib

        digest = hashlib.md5(
            (pdf_path + str(page_range)).encode(), usedforsecurity=False
        ).hexdigest()[:10]
        cache_key = f"{cache_key}.range-{digest}"
    if cache_dir:
        cache_dir.mkdir(parents=True, exist_ok=True)
        md_cache = cache_dir / f"content.{cache_key}.md"
        tree_cache = cache_dir / f"tree.{cache_key}.json"
        if md_cache.is_file() and tree_cache.is_file():
            log(f"reusing cached marker output ({cache_key})")
            return md_cache.read_text(encoding="utf-8"), json.loads(tree_cache.read_text()), {}

    from marker.converters.pdf import PdfConverter
    from marker.models import create_model_dict
    from marker.renderers.json import JSONRenderer
    from marker.renderers.markdown import MarkdownRenderer

    config: dict = {"output_format": "markdown"}
    # 2026-09-05 speed pass: pdftext's multiprocessing workers BOTH crash on
    # this stack (worker process died) and run slower than serial — with
    # default workers marker paid ~3.4 s/page (Tadelis ≈ 24 min); serial
    # measures 0.65–0.83 s/page (≈ 4.6 min for 417 pp). SURYA_INFERENCE_
    # PARALLEL=32 is the math-slice sweet spot (3.8 → 2.9 s/page; 8 is the
    # shipped default, 64 regains nothing, -fa hangs the VLM outright).
    config["pdftext_workers"] = None
    if page_range is not None:
        config["page_range"] = page_range
    llm_service = None
    if use_llm:
        import os

        key = os.environ.get("PALIMPSEST_LLM_API_KEY")
        if key:
            # Any OpenAI-compatible multimodal endpoint: OpenRouter, OpenAI,
            # Together, vLLM, … Mirrors the app's Settings → AI fields.
            # NB: llm_service is a PdfConverter constructor arg, not a config
            # key — in config it is silently ignored and Gemini is used.
            config["use_llm"] = True
            llm_service = "marker.services.openai.OpenAIService"
            config["openai_api_key"] = key
            base = os.environ.get("PALIMPSEST_LLM_BASE_URL")
            model = os.environ.get("PALIMPSEST_LLM_MODEL")
            if base:
                config["openai_base_url"] = base.rstrip("/")
            if model:
                config["openai_model"] = model
            log(f"llm assist: {model or 'default model'} via {base or 'default endpoint'}")
        else:
            log("llm assist requested but PALIMPSEST_LLM_API_KEY is unset — running plain")

    with _Heartbeat("marker extraction"):
        converter = PdfConverter(
            artifact_dict=_acquire_with_retry(create_model_dict, "marker model weights"),
            config=config,
            llm_service=llm_service,
        )
        with converter.filepath_to_str(pdf_path) as temp_path:
            document = converter.build_document(temp_path)
            md_out = converter.resolve_dependencies(MarkdownRenderer)(document)
            json_out = converter.resolve_dependencies(JSONRenderer)(document)
    tree = json_out.model_dump(mode="json", exclude={"metadata"})
    if cache_dir:
        (cache_dir / f"content.{cache_key}.md").write_text(md_out.markdown, encoding="utf-8")
        (cache_dir / f"tree.{cache_key}.json").write_text(json.dumps(tree), encoding="utf-8")
    return md_out.markdown, tree, md_out.images or {}


# ─── 2b. fast path: VLM only where the embedded text layer can't speak ───────
#
# Digital-born PDFs carry a real text layer. For pure-prose pages that layer
# IS the book — paying ~1–4 s/page of VLM decode to re-OCR clean text is pure
# waste (measured 2026-09-05: prose slices 0.67 s/page, math slices 2.9–3.8).
# The fast path flags pages that genuinely need the VLM — math fonts (display
# equations come back as LaTeX, constraint #2) and image plates — and runs
# Marker on those only. Prose pages narrate straight from pdftext, fusion-lane
# philosophy. Tuned against the golden Tadelis tree: broad math-font rule +
# image coverage = 100% recall on Marker's Equation/Picture/Table pages.

MATH_FONT_RE = re.compile(
    r"(cmmi|cmsy|cmex|msbm|msam|mtmi|mtsyn|mtex|stmary|eufm|wasy|esint|math)",
    re.I,
)
PAGE_NUM_RE = re.compile(r"^[0-9ivxlcdmIVXLCDM]{1,6}$")
FASTPATH_MAX_FLAGGED_FRACTION = 0.9  # beyond this, splicing overhead isn't worth it


def _glyph_garbage(text: str) -> int:
    """Count chars the font's ToUnicode map lied about: U+FFFD replacements
    and Private Use Area codepoints. Ground truth for 'the text layer cannot
    speak this glyph' — font-name heuristics (MATH_FONT_RE) miss pipelines
    whose math fonts don't carry a math-y name (the Nemotron-3 paper's
    inline math came through as replacement chars on 2026-09-10 with zero
    font-name hits)."""
    return text.count("\ufffd") + sum(1 for c in text if 0xE000 <= ord(c) <= 0xF8FF)


# ─── font-cmap audit (E2, R2 — deterministic, no model) ─────────────────────
#
# r5 E2: R2 is bidirectional. Goodfellow: a good book rejected because the
# lying layer scores 0 against itself. lying-cmap: a garbage book SHIPPED
# with confidence 1.0 — the lie is perfectly self-consistent (extraction,
# anchoring AND containment all agree on the wrong letters; r5 probe:
# anchored 1.000, prose_mean 0.993). Nothing downstream of extraction can
# catch it; the fonts themselves are the only honest witness. Per page, per
# font, from pypdf /Resources (no rendering, no model, no deps — Ruling 5):
#   * CID/Type0 font without ToUnicode -> cannot be decoded, untrusted
#     (no-tounicode-4p).
#   * ToUnicode whose targets are many-to-one (>= half the mapped codes
#     share a target char) -> a manufactured/shuffled map, untrusted
#     (lying-cmap-5p: 54% collisions; a real font maps one code per glyph).
#   * Simple Type1/TrueType with a standard encoding needs no ToUnicode —
#     trusted (sanity-5p must flag NOTHING).
# Flagged pages are routed to the VLM lane IN ADDITION to the math-font /
# glyph-garbage / low-text flags, and pages whose lie still ships are
# rejected at the gate with reason naming the font (ship-garbage direction).

FONT_LIE_MIN_CODES = 8  # below this many mapped codes, collision stats are noise
FONT_LIE_MIN_COLLISION_FRACTION = 0.5  # >=half the codes share a target = lie
# A font-lie page whose lying text is still >= this contained in its shipped
# md window was NOT recovered (the VLM re-used the lying layer) — the lie
# ships, so the book is rejected. Measured on lying-cmap-5p: 0.96-1.0 when
# the lie ships; a genuinely rescued page lands near 0.
FONT_LIE_SHIPPED_THRESHOLD = 0.8
# Simple-font encodings pdfium/pypdf decode natively without a ToUnicode map.
_TRUSTED_SIMPLE_ENCODINGS = {
    "/StandardEncoding",
    "/WinAnsiEncoding",
    "/MacRomanEncoding",
    "/PDFDocEncoding",
}


def _tounicode_codepoints(stream) -> list[int]:
    """Parse an Adobe-Identity-UCS CMap stream into its target codepoints —
    one entry per SOURCE code (bfrange spans expand), so a manufactured map
    that points many codes at one letter shows up as duplicate targets."""
    data = stream.get_object().get_data().decode("latin-1", "ignore")
    targets: list[int] = []
    section: str | None = None
    for line in data.splitlines():
        line = line.strip()
        if re.match(r"\d*\s*beginbfchar", line):
            section = "bfchar"
            continue
        if re.match(r"\d*\s*endbfchar", line):
            section = None
            continue
        if re.match(r"\d*\s*beginbfrange", line):
            section = "bfrange"
            continue
        if re.match(r"\d*\s*endbfrange", line):
            section = None
            continue
        if section == "bfchar":
            m = re.match(r"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*$", line)
            if m:
                targets.append(int(m.group(2), 16))
        elif section == "bfrange":
            m = re.match(r"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*$", line)
            if m:
                lo, hi, dst = (int(g, 16) for g in m.groups())
                if 0 <= hi - lo <= 65536:
                    targets.extend(range(dst, dst + hi - lo + 1))
    return targets


def _cmap_lying_fraction(targets: list[int]) -> float:
    """Fraction of mapped codes whose target char is shared with another
    code. Real fonts: one glyph per code, near zero. A shuffled/manufactured
    map collapses onto a small letter set: lying-cmap measures 54%."""
    if len(targets) < FONT_LIE_MIN_CODES:
        return 0.0  # tiny maps: collision stats are noise, trust the font
    from collections import Counter

    counts = Counter(targets)
    dup = sum(1 for t in targets if counts[t] > 1)
    return dup / len(targets)


def _font_trustworthy(font) -> tuple[bool, str | None]:
    """One font's verdict: (trusted?, reason when not)."""
    from pypdf.generic import IndirectObject

    sub = str(font.get("/Subtype") or "")
    name = str(font.get("/BaseFont") or "unnamed")
    simple = sub in ("/Type1", "/TrueType", "/MMType1")
    cid = sub in ("/Type0", "/CIDFontType0", "/CIDFontType2")
    if not (simple or cid):
        return True, None  # unknown subtype: not a named failure class (I6)
    touni = font.get("/ToUnicode")
    if touni is None:
        if cid:
            return False, f"{name}: CID font without ToUnicode — undecodable"
        enc = font.get("/Encoding")
        if enc is None:
            return True, None  # no /Encoding means StandardEncoding
        enc_obj = enc.get_object() if isinstance(enc, IndirectObject) else enc
        if str(enc_obj) in _TRUSTED_SIMPLE_ENCODINGS:
            return True, None
        return False, f"{name}: nonstandard encoding without ToUnicode"
    if not cid:
        return True, None  # simple font with a map: the map wins
    try:
        frac = _cmap_lying_fraction(_tounicode_codepoints(touni))
    except Exception:  # noqa: BLE001 — an unreadable map proves nothing
        return True, None
    if frac >= FONT_LIE_MIN_COLLISION_FRACTION:
        return (
            False,
            f"{name}: ToUnicode maps {frac:.0%} of codes to shared chars "
            "(manufactured/lie)",
        )
    return True, None


def splice_witnesses(
    n_pages: int,
    page_texts: list[str],
    provider_parts: dict[int, str],
    default_src: str = "pdftext",
    *,
    ocr_parts: dict[int, str] | None = None,
) -> tuple[list[str], list[str]]:
    """R2 multi-witness: per-page scoring text + witness identity. Pages the
    router sent to the VLM lane are scored against the provider text (the
    md the VLM lane spliced for that page) — never the lying page text,
    which would zero a recovered book's anchor score. Pages served by OCR
    rescue (T3.1) score against the OCR text, provenance 'ocr'. Other pages
    score against the text layer (pdftext, or epub in the fusion lane)."""
    texts: list[str] = []
    src: list[str] = []
    for i in range(n_pages):
        if i in provider_parts:
            texts.append(provider_parts[i])
            src.append("vlm")
        elif ocr_parts is not None and i in ocr_parts:
            texts.append(ocr_parts[i])
            src.append("ocr")
        else:
            texts.append(page_texts[i])
            src.append(default_src)
    return texts, src


def build_splice_spans(parts: list[tuple[int, str, str]]) -> tuple[list[dict], str]:
    """I3 splice-time provenance (r2 steal #1, r5 ruling 1.3): (0-based page,
    source, md text) in page order -> (spans, md). The returned md is exactly
    '\n\n'.join(non-empty parts) — the same join the pipeline ships — so every
    span's char range is exact by construction and content.md needs NO inline
    tags (ruling 4.3: offsets must stay valid)."""
    spans: list[dict] = []
    out: list[str] = []
    pos = 0
    for pno, source, text in parts:
        if not text:
            continue  # empty part: the join drops it, so it gets no span
        start = pos
        out.append(text)
        pos += len(text) + 2  # the '\n\n' separator before the next kept part
        spans.append(
            {"page": pno + 1, "md_char_start": start, "md_char_end": start + len(text), "source": source}
        )
    return spans, "\n\n".join(out)


def attach_span_confidence(spans: list[dict], manifest: dict) -> None:
    """Confidence comes from the offset authority (the shingle alignment),
    which knows quality; splice time knows only position."""
    conf = {p["page"]: p["confidence"] for p in manifest["alignment"]}
    for s in spans:
        s["confidence"] = conf.get(s["page"], 0.0)


def alignment_spans(manifest: dict, witness_src: list[str]) -> list[dict]:
    """Provenance for lanes without splice-time parts (full marker, fusion):
    spans derive from the alignment windows, source from the witness."""
    return [
        {
            "page": p["page"],
            "md_char_start": p["md_char_start"],
            "md_char_end": p["md_char_end"],
            "source": witness_src[p["page"] - 1],
            "confidence": p["confidence"],
        }
        for p in manifest["alignment"]
        if p["md_char_start"] is not None
    ]


def stamp_witness(manifest: dict, witness_src: list[str]) -> None:
    """Record witness identity per page in the manifest (R2 observability)."""
    for p in manifest["alignment"]:
        p["witness"] = witness_src[p["page"] - 1]


def _token_contained_fraction(page_tokens: list[str], window_tokens: list[str]) -> float:
    """Multiset containment: what fraction of page_tokens appears in
    window_tokens. Shared by the gate containment checks and the font-lie
    shipped check."""
    from collections import Counter

    counts = Counter(window_tokens)
    contained = 0
    for t in page_tokens:
        if counts.get(t, 0) > 0:
            counts[t] -= 1
            contained += 1
    return contained / max(len(page_tokens), 1)


def shipped_font_lies(
    font_lie_pages: dict[int, list[str]],
    page_texts: list[str],
    alignment: list[dict],
    md_text: str,
) -> dict[int, float]:
    """E2, ship-garbage direction. For every page the font audit flagged,
    ask: is the LYING page text still what's in the shipped md window? If
    yes, the lie shipped (the VLM lane re-used the text layer, as full-lane
    marker does on lying-cmap) — {1-based page: containment fraction}.
    Pages whose text was honestly recovered score near zero here and are
    left to the gate (they ship with provenance vlm + a warning record)."""
    shipped: dict[int, float] = {}
    for pno, _fonts in font_lie_pages.items():
        if pno >= len(alignment) or pno >= len(page_texts):
            continue
        p = alignment[pno]
        if p["md_char_start"] is None:
            continue  # no window: the lie cannot be in the shipped text here
        window = md_text[p["md_char_start"] : p["md_char_end"]]
        frac = _token_contained_fraction(
            containment_tokens(page_texts[pno], is_md=False),
            containment_tokens(window, is_md=True),
        )
        if frac >= FONT_LIE_SHIPPED_THRESHOLD:
            shipped[pno + 1] = round(frac, 3)
    return shipped


def font_cmap_audit(pdf_path: str) -> dict[int, list[str]]:
    """Per-page font census from pypdf resources. Returns {0-based page:
    [untrusted-font reasons]} for pages whose fonts cannot honestly decode.
    A page we cannot census is left to the gate, never a crash (I1)."""
    from pypdf import PdfReader

    lying: dict[int, list[str]] = {}
    try:
        reader = PdfReader(pdf_path)
    except Exception:  # noqa: BLE001 — unreadable PDFs are stage-1's class
        return {}
    for i, page in enumerate(reader.pages):
        try:
            resources = page.get("/Resources")
            resources = resources.get_object() if resources is not None else {}
            fonts = resources.get("/Font", {})
            fonts = fonts.get_object() if hasattr(fonts, "get_object") else fonts
            bad = []
            for ref in fonts.values():
                ok, why = _font_trustworthy(ref.get_object())
                if not ok:
                    bad.append(why)
        except Exception:  # noqa: BLE001 — census failure is not a crash class
            continue
        if bad:
            lying[i] = bad
    return lying


def fastpath_scan(pdf_path: str) -> tuple[list[int], set[int], list[dict], dict]:
    """Return (flagged 0-based page indices, low-text set, raw pdftext page
    dicts, scan stats for the conversion report).

    Flagged = math-font span present OR glyph garbage (U+FFFD/PUA, >=2 chars)
    OR a font the cmap audit cannot trust (E2: lying/missing ToUnicode — the
    deterministic R2 detector) OR low-text page (<400 chars — plates,
    figures, chapter openers are all cheap for the VLM and pypdfium's
    get_objects() returned 0 objects on plate pages here, so image-area
    detection is a dead end; tuned on the golden Tadelis tree: 99.3% recall,
    the 2 misses degrade gracefully — a table linearizes, a captioned
    figure keeps its caption)."""
    from pdftext.extraction import dictionary_output

    font_lies = font_cmap_audit(pdf_path)
    pages = dictionary_output(pdf_path, sort=True, workers=None)
    n = len(pages)
    edge = max(2, int(0.05 * n))  # covers/title/copyright/ads live at the edges
    flagged: set[int] = set()
    low_text: set[int] = set()
    reasons: dict[str, int] = {"math_font": 0, "glyph_garbage": 0, "low_text": 0, "font_lie": 0}
    font_census: dict[str, int] = {}
    garbage_pages: list[dict] = []
    for i, p in enumerate(pages):
        nchars = 0
        bad = 0
        hit = False
        fonts_here: set[str] = set()
        for b in p["blocks"]:
            for ln in b["lines"]:
                for sp in ln["spans"]:
                    t = sp.get("text") or ""
                    nchars += len(t)
                    bad += _glyph_garbage(t)
                    fname = sp["font"].get("name") or ""
                    if fname:
                        fonts_here.add(fname)
                        font_census[fname] = font_census.get(fname, 0) + 1
                    if t.strip() and MATH_FONT_RE.search(fname):
                        hit = True
        if nchars < 400:
            low_text.add(i)
        if bad >= 2:
            garbage_pages.append(
                {"page": i + 1, "bad_chars": bad, "fonts": sorted(fonts_here)[:8]}
            )
        font_hit = i in font_lies
        why = (
            "math_font"
            if hit
            else "font_lie"
            if font_hit
            else "glyph_garbage"
            if bad >= 2
            else "low_text"
            if nchars < 400 and edge <= i < n - edge
            else None
        )
        # Low-text flagging skips the book's edges: South's front matter
        # measured 75 s/page of degenerate VLM decode (7 pages = 528s)
        # while mid-book plates cost 1-3s. The gate already tolerates
        # unbound leading/trailing matter.
        if why:
            flagged.add(i)
            reasons[why] += 1
    stats = {
        "pages": n,
        "flagged": len(flagged),
        "flag_reasons": reasons,
        "garbage_pages": garbage_pages[:50],
        "font_census_top": sorted(font_census.items(), key=lambda kv: -kv[1])[:20],
        # E2: pages whose fonts the audit cannot trust, with reasons — the
        # gate's ship-garbage check reads this to reject an unrecovered lie.
        "font_lie": {str(k): v for k, v in sorted(font_lies.items())},
    }
    log(
        f"fastpath scan: {n} pages, {len(flagged)} flagged "
        f"(math-font {reasons['math_font']}, glyph-garbage {reasons['glyph_garbage']}, "
        f"font-lie {reasons['font_lie']}, low-text {reasons['low_text']})"
    )
    if font_lies:
        log(
            f"font-cmap audit: {len(font_lies)} pages with untrustworthy fonts "
            f"(pages {sorted(font_lies)[:12]}{'…' if len(font_lies) > 12 else ''})"
        )
    if garbage_pages:
        log(
            f"glyph garbage on pages {[g['page'] for g in garbage_pages][:12]}"
            f"{'…' if len(garbage_pages) > 12 else ''} — font census: "
            + ", ".join(f"{f}×{c}" for f, c in stats['font_census_top'][:6])
        )
    return sorted(flagged), low_text, pages, stats


def _prose_block_text(block: dict) -> str:
    """pdftext block → one paragraph: lines joined, print hyphenation rejoined."""
    out_lines: list[str] = []
    for ln in block["lines"]:
        line = "".join(sp.get("text") or "" for sp in ln["spans"]).strip()
        if not line:
            continue
        if out_lines and out_lines[-1].endswith("-") and line[0].islower():
            out_lines[-1] = out_lines[-1][:-1] + line
        else:
            out_lines.append(line)
    return " ".join(out_lines).strip()


def hybrid_marker_extract(
    pdf_path: str,
    n_pages: int,
    flagged: list[int],
    raw_pages: list[dict],
    cache_dir: Path | None = None,
    ocr_parts: dict[int, str] | None = None,
) -> tuple[str, dict, dict, dict, set[int], set[int]]:
    """Marker on flagged pages only (in D1-watchdog batches); pdftext prose
    for the rest; OCR-rescue text for pages T3.1 served. Returns the same
    (md_text, tree, images) triple as marker_extract, plus splice_parts:
    {0-based page: the md text spliced for that page} — exact by construction
    (r2 steal #1) — plus vlm_pages (pages the VLM lane actually served; a
    twice-failed batch's pages are NOT in it — they degraded to pdftext
    upstream, with the set returned as `degraded` for the visible record).
    VLM-lane pages are the R2 witness; the whole map is the I3 provenance
    span source."""
    from fusion import pdf_geometry_tree
    from marker.renderers.markdown import Markdownify

    ocr_parts = ocr_parts or {}
    if flagged:
        _md_flagged, tree_flagged, images, vlm_pages, degraded = (
            marker_extract_flagged_batched(pdf_path, flagged, cache_dir)
        )
    else:
        # OCR-only splice (e.g. a small pure scan): no VLM pages at all.
        tree_flagged, images, vlm_pages, degraded = {"children": []}, {}, set(), set()
    geo_tree = pdf_geometry_tree(pdf_path)

    # Marker keeps original page numbers in ids (/page/<n>/…) — index by that.
    marker_pages: dict[int, dict] = {}
    for p in tree_flagged.get("children") or []:
        m = re.match(r"/page/(\d+)/", p.get("id") or "")
        if m:
            marker_pages[int(m.group(1))] = p

    mdify = Markdownify(
        False,
        "",
        heading_style="ATX",
        bullets="-",
        escape_misc=False,
        escape_underscores=True,
        escape_asterisks=True,
        escape_dollars=True,
        sub_symbol="<sub>",
        sup_symbol="<sup>",
        inline_math_delimiters=("$", "$"),
        block_math_delimiters=("$$", "$$"),
        html_tables_in_markdown=False,
    )

    # Marker tree html uses <content-ref src='/page/30/ListItem/205'> for
    # nested content (lists, groups) — the full MarkdownRenderer resolves
    # these against the document; per-page synthesis must expand them by
    # hand or every list item silently vanishes from the narration layer.
    blocks_by_id: dict[str, dict] = {}

    def index_blocks(node: dict) -> None:
        for c in node.get("children") or []:
            if c.get("id"):
                blocks_by_id[c["id"]] = c
            index_blocks(c)

    for p in tree_flagged.get("children") or []:
        index_blocks(p)

    CONTENT_REF_RE = re.compile(r"<content-ref\s+src=['\"]([^'\"]+)['\"]\s*></content-ref>")

    def expand_html(block: dict, depth: int = 0) -> str:
        html = block.get("html") or "".join(c.get("html") or "" for c in block.get("children") or [])
        if depth >= 4 or "content-ref" not in html:
            return html
        return CONTENT_REF_RE.sub(
            lambda m: expand_html(blocks_by_id[m.group(1)], depth + 1)
            if m.group(1) in blocks_by_id
            else "",
            html,
        )

    def marker_page_md(page: dict) -> str:
        parts = []
        for b in page.get("children") or []:
            html = expand_html(b)
            if html.strip():
                parts.append(mdify.convert(html).strip())
        return "\n\n".join(t for t in parts if t)

    geo_pages = geo_tree["children"]
    merged_children: list[dict] = []
    md_parts: list[str] = []
    splice_parts: dict[int, str] = {}
    marginals_dropped = 0
    for i in range(n_pages):
        if i in marker_pages:
            merged_children.append(marker_pages[i])
            part = marker_page_md(marker_pages[i])
            md_parts.append(part)
            splice_parts[i] = part
            continue
        geo = geo_pages[i]
        if i in ocr_parts:
            # T3.1: OCR-rescued page — the recognized text IS the page's
            # content, provenance 'ocr' (witness + splice spans downstream).
            part = ocr_parts[i].strip()
            md_parts.append(part)
            splice_parts[i] = part
            merged_children.append(geo)
            continue
        merged_children.append(geo)
        raw_page = raw_pages[i]
        page_h = (raw_page["bbox"][3] - raw_page["bbox"][1]) or 1
        paras = []
        for raw in raw_page["blocks"]:
            text = _prose_block_text(raw)
            if not text or PAGE_NUM_RE.match(text):
                continue
            # Running heads / footers: short text hugging the page edges —
            # nobody wants "SOUTH · 2" narrated at every page turn.
            top = raw["bbox"][1] - raw_page["bbox"][1]
            bot = raw["bbox"][3] - raw_page["bbox"][1]
            if len(text) < 80 and (top < 0.08 * page_h or bot > 0.94 * page_h):
                marginals_dropped += 1
                continue
            paras.append(text)
        md_part = "\n\n".join(paras)
        md_parts.append(md_part)
        splice_parts[i] = md_part

    md_text = "\n\n".join(t for t in md_parts if t)
    tree = {"children": merged_children, "body_font_size": geo_tree.get("body_font_size", 10.0)}
    log(
        f"fast path: VLM on {len(vlm_pages)}/{n_pages} pages "
        f"({len(vlm_pages) / max(n_pages, 1):.0%}), "
        f"OCR rescue on {len(ocr_parts)} pages, "
        f"{len(degraded)} pages degraded, {marginals_dropped} marginals dropped"
    )
    return md_text, tree, images, splice_parts, vlm_pages, degraded


# ─── 2c. chunked full-lane marker (K5) ──────────────────────────────────────

MARKER_CHUNK_PAGES = 200  # king ruling K5: full-lane marker chunk size


class _BatchTimeout(TimeoutError):
    """A watched batch call produced no result within its client-side
    deadline (the D1 wedge signature: alive process, silent log, 0% CPU)."""


def _call_with_watchdog(fn, timeout_s: float, label: str):
    """Run fn() under a hard client-side deadline (I1/D1). The call runs in a
    daemon thread; if it hasn't finished within `timeout_s` we raise
    _BatchTimeout and ABANDON the thread — Python threads can't be killed,
    but a wedged marker/inference call sits in a releasing-the-GIL wait
    (socket recv, server poll), so the caller can retry on a fresh connection
    without waiting on the corpse. A thread that later wakes just fills a
    garbage box; the process exits through daemon threads regardless."""
    box: dict = {}

    def _worker() -> None:
        try:
            box["result"] = fn()
        except Exception as e:  # noqa: BLE001 — re-raised in the caller's thread
            box["error"] = e

    t = threading.Thread(target=_worker, daemon=True, name=f"watchdog-{label}")
    t.start()
    t.join(timeout_s)
    if t.is_alive():
        raise _BatchTimeout(
            f"{label} produced no result within {timeout_s:.0f}s "
            "(wedged call abandoned — retry takes a fresh connection)"
        )
    if "error" in box:
        raise box["error"]
    return box["result"]



def marker_extract_chunked(
    pdf_path: str,
    n_pages: int,
    cache_dir: Path | None = None,
    use_llm: bool = False,
    chunk_pages: int = MARKER_CHUNK_PAGES,
) -> tuple[str, dict, dict]:
    """Full marker pass in page_range chunks of `chunk_pages` (K5). Each
    chunk reuses marker_extract's page_range + cache machinery unchanged;
    a heartbeat beat() per chunk keeps stderr alive across the whole pass
    (r1 P20: the unchunked full lane was one black-box silent stretch the
    Rust stall watchdog could misdiagnose as a hang — extreme-long-1500p
    measured ~25 min of marker silence). Books at or below one chunk take
    the plain single-pass path, byte-identical to the pre-chunking golden."""
    chunks = [
        list(range(start, min(start + chunk_pages, n_pages)))
        for start in range(0, n_pages, chunk_pages)
    ]
    if len(chunks) <= 1:
        return marker_extract(pdf_path, cache_dir=cache_dir, use_llm=use_llm)
    md_parts: list[str] = []
    children: list[dict] = []
    images: dict = {}
    body_font_size = 10.0
    with _Heartbeat("marker extraction (chunked)") as hb:
        for i, chunk in enumerate(chunks):
            hb.beat()  # per-chunk progress pulse — the pass can never go silent
            log(f"marker chunk {i + 1}/{len(chunks)}: pages {chunk[0] + 1}-{chunk[-1] + 1} of {n_pages}")
            md_c, tree_c, imgs = marker_extract(
                pdf_path,
                cache_dir=cache_dir,
                use_llm=use_llm,
                page_range=chunk,
            )
            md_parts.append(md_c)
            children.extend(tree_c.get("children") or [])
            images.update(imgs)
            body_font_size = tree_c.get("body_font_size", body_font_size)
    return (
        "\n\n".join(md_parts),
        {"children": children, "body_font_size": body_font_size},
        images,
    )


# ─── 2d. fastpath VLM batches under a client watchdog (D1) ──────────────────
#
# D1 (binding, 2026-10-06): on the real 800-page Goodfellow book the fastpath
# lane's SINGLE monolithic marker call over all flagged pages wedged twice at
# ~17 min — make_hpub at 0% CPU, llama-server alive but silent, log frozen.
# T1's chunk machinery guarded only the full lane. The fix runs flagged pages
# in bounded batches: per-batch client timeout, one fresh-connection retry,
# heartbeat beat per batch. A batch that fails twice DEGRADES: its pages fall
# back to the pdftext splice (I2) with a visible record (I5) — and the font
# audit's shipped-lie check below still rejects the book loudly if a degraded
# page's fonts lie. Never silent.

FASTPATH_BATCH_PAGES = 50  # VLM pages measure 2-4 s/page → ~3 min/batch
FASTPATH_BATCH_TIMEOUT_S = 600.0  # per-batch client deadline (I1)
FASTPATH_BATCH_ATTEMPTS = 2  # original + one fresh-connection retry


def marker_extract_flagged_batched(
    pdf_path: str,
    flagged: list[int],
    cache_dir: Path | None = None,
    *,
    extract_one=None,
    batch_pages: int = FASTPATH_BATCH_PAGES,
    timeout_s: float = FASTPATH_BATCH_TIMEOUT_S,
    attempts: int = FASTPATH_BATCH_ATTEMPTS,
) -> tuple[str, dict, dict, set[int], set[int]]:
    """The fastpath lane's VLM pass over `flagged` (0-based page indices) in
    batches of `batch_pages`. Each batch is one marker_extract page_range
    call under the watchdog; a retry constructs a fresh converter + fresh
    surya client (marker_extract builds both per call — that IS the fresh
    connection). Returns (md, tree, images, vlm_pages, degraded): vlm_pages
    are the pages marker actually served (tree /page/<idx> ids, 0-based);
    degraded pages failed every attempt and fall back to pdftext upstream."""
    if extract_one is None:
        def extract_one(batch: list[int]):
            return marker_extract(pdf_path, cache_dir=cache_dir, page_range=batch)

    batches = [
        flagged[i : i + batch_pages] for i in range(0, len(flagged), batch_pages)
    ]
    md_parts: list[str] = []
    children: list[dict] = []
    images: dict = {}
    body_font_size = 10.0
    vlm_pages: set[int] = set()
    degraded: set[int] = set()
    with _Heartbeat("fastpath VLM batches") as hb:
        for bi, batch in enumerate(batches):
            hb.beat()  # per-batch progress pulse — the pass can never go silent
            log(
                f"fastpath VLM batch {bi + 1}/{len(batches)}: "
                f"{len(batch)} pages ({batch[0] + 1}-{batch[-1] + 1})"
            )
            last_exc: Exception | None = None
            for attempt in range(1, attempts + 1):
                try:
                    if attempt > 1:
                        log(
                            f"fastpath VLM batch {bi + 1}: fresh connection "
                            f"(attempt {attempt}/{attempts})"
                        )
                    md_b, tree_b, imgs = _call_with_watchdog(
                        lambda: extract_one(batch), timeout_s,
                        f"fastpath VLM batch {bi + 1}",
                    )
                    md_parts.append(md_b)
                    for p in tree_b.get("children") or []:
                        m = re.match(r"/page/(\d+)/", p.get("id") or "")
                        if m:
                            children.append(p)
                            vlm_pages.add(int(m.group(1)))
                    images.update(imgs)
                    body_font_size = tree_b.get("body_font_size", body_font_size)
                    break
                except _BatchTimeout as e:
                    last_exc = e
                    log(f"fastpath VLM batch {bi + 1}: {e}")
                except Exception as e:  # noqa: BLE001 — loud marker death: retry fresh
                    last_exc = e
                    log(
                        f"fastpath VLM batch {bi + 1}: {type(e).__name__}: {e} "
                        f"— retrying on a fresh connection"
                    )
            else:
                degraded.update(batch)
                log(
                    f"fastpath VLM batch {bi + 1}: DEGRADED after {attempts} "
                    f"attempts ({type(last_exc).__name__}) — pages "
                    f"{[p + 1 for p in batch]} fall back to pdftext with a "
                    "visible degraded record (I2/I5); if their fonts lie, "
                    "the book rejects reason=font_lie below"
                )
    return (
        "\n\n".join(md_parts),
        {"children": children, "body_font_size": body_font_size},
        images,
        vlm_pages,
        degraded,
    )


# ─── 2e. OCR rescue for no-text pages (T3.1, receipt R4) ────────────────────
#
# R4: scanned/image-only PDFs used to die at the coverage gate (exit 2) even
# though the OCR machinery sits in the venv. No-text pages now render via
# pypdfium2 (already a dependency) and recognize via surya's OCR backend
# (llama-server, the same server the VLM lane uses) — provenance 'ocr',
# per-page confidence from the model's mean token probabilities. Pages below
# OCR_MIN_CONFIDENCE, blank pages, and batches that fail every attempt are
# NOT silently dropped: low-confidence/failed pages escalate to the VLM lane
# (marker full-page OCR), blanks are recorded excluded (T3.2's visible
# record). The batch loop runs under the same D1 watchdog as the fastpath
# VLM lane — the wedge class is the same, so the contract is the same.

OCR_BATCH_PAGES = 8
OCR_BATCH_TIMEOUT_S = 600.0  # per-batch client deadline (I1/D1)
OCR_BATCH_ATTEMPTS = 2  # original + one fresh-connection retry
OCR_MIN_CONFIDENCE = 0.5  # below this a page escalates to the VLM lane
OCR_RENDER_SCALE = 2.0  # 144 dpi: plenty for book text, ~1/4 the tokens of 300 dpi


def _render_page_images(pdf_path: str, indices: list[int]) -> list:
    """No-text pages → PIL images via pypdfium2 (the same renderer marker
    uses downstream, already in the venv — no new deps, Ruling 4.12)."""
    import pypdfium2 as pdfium

    pdf = pdfium.PdfDocument(pdf_path)
    try:
        images = []
        for i in indices:
            page = pdf[i]
            images.append(page.render(scale=OCR_RENDER_SCALE).to_pil())
            page.close()
        return images
    finally:
        pdf.close()


def _surya_full_page_ocr(images: list, manager):
    """One full-page recognition request per image through surya's OCR
    backend (llama-server). full_page=True is the most accurate path and
    needs no layout model for the common case."""
    from surya.recognition import RecognitionPredictor

    return RecognitionPredictor(manager=manager)(images=images, full_page=True)


def _page_ocr_text(page_result) -> tuple[str, float]:
    """PageOCRResult → (text, confidence). Text blocks joined by newlines;
    confidence = mean block confidence (surya: mean token probability over
    the block's output), 0.0 when nothing was recognized."""
    texts: list[str] = []
    confs: list[float] = []
    for b in page_result.blocks:
        if getattr(b, "skipped", False) or getattr(b, "error", False):
            continue
        t = strip_html(getattr(b, "html", "") or "").strip()
        if not t:
            continue
        texts.append(t)
        confs.append(float(getattr(b, "confidence", 0.0) or 0.0))
    return "\n".join(texts), (sum(confs) / len(confs) if confs else 0.0)


def ocr_rescue_pages(
    pdf_path: str,
    page_indices: list[int],
    *,
    recognize=None,
    batch_pages: int = OCR_BATCH_PAGES,
    timeout_s: float = OCR_BATCH_TIMEOUT_S,
    attempts: int = OCR_BATCH_ATTEMPTS,
) -> tuple[dict[int, dict], set[int], set[int]]:
    """Recognize no-text pages in bounded batches under the D1 watchdog.

    Returns (served, escalate, excluded):
      served    {0-based page: {"text", "confidence"}} — provenance 'ocr'
      escalate  pages the VLM lane must take over (failed batches or
                confidence < OCR_MIN_CONFIDENCE)
      excluded  blank pages (nothing to read) — recorded, never narrated
    """
    if recognize is None:
        recognize = _surya_full_page_ocr
    served: dict[int, dict] = {}
    escalate: set[int] = set()
    excluded: set[int] = set()
    if not page_indices:
        return served, escalate, excluded
    # surya binds its settings at import; keep stderr on the progress protocol
    os.environ.setdefault("DISABLE_TQDM", "true")
    from surya.inference import SuryaInferenceManager

    manager = None
    batches = [
        page_indices[i : i + batch_pages]
        for i in range(0, len(page_indices), batch_pages)
    ]
    with _Heartbeat("OCR rescue") as hb:
        for bi, batch in enumerate(batches):
            hb.beat()  # per-batch progress pulse — the pass can never go silent
            log(f"OCR batch {bi + 1}/{len(batches)}: pages {[i + 1 for i in batch]}")
            images = _render_page_images(pdf_path, batch)
            results = None
            for attempt in range(1, attempts + 1):
                try:
                    if manager is None or attempt > 1:
                        # fresh client (and, if the previous one died, a fresh
                        # server) per retry — the D1 retry contract
                        if attempt > 1:
                            log(
                                f"OCR batch {bi + 1}: fresh connection "
                                f"(attempt {attempt}/{attempts})"
                            )
                        manager = SuryaInferenceManager()
                    results = _call_with_watchdog(
                        lambda: recognize(images, manager),
                        timeout_s,
                        f"OCR batch {bi + 1}",
                    )
                    break
                except _BatchTimeout as e:
                    log(f"OCR batch {bi + 1}: {e}")
                except Exception as e:  # noqa: BLE001 — retry once fresh, then escalate
                    log(f"OCR batch {bi + 1}: {type(e).__name__}: {e}")
            if results is None:
                escalate.update(batch)
                log(
                    f"OCR batch {bi + 1}: failed after {attempts} attempts — "
                    f"pages {[i + 1 for i in batch]} escalate to the VLM lane"
                )
                continue
            for i, res in zip(batch, results):
                text, conf = _page_ocr_text(res)
                if not text:
                    excluded.add(i)
                elif conf < OCR_MIN_CONFIDENCE:
                    escalate.add(i)
                else:
                    served[i] = {"text": text, "confidence": round(conf, 3)}
    log(
        f"OCR rescue: {len(served)} pages served, {len(escalate)} escalated "
        f"to the VLM lane, {len(excluded)} blank/excluded"
    )
    return served, escalate, excluded


# Confidence cap for pages whose VLM batch degraded (T2.5): the shipped text
# is the pdftext layer, so the page reads — but its math/plates were never
# recovered, and if its fonts lie the font-lie shipped check rejects the book
# outright. The record + cap keep the degradation visible (I3/I5) without
# disturbing the interpolation invariant (anchored pages only).
VLM_DEGRADED_CONFIDENCE_CAP = 0.5


def _mark_excluded_and_degraded(
    manifests: list[dict], excluded: set[int], degraded: set[int]
) -> None:
    """T3.2/T2.5 visible records on every manifest variant (the best-of
    selector may ship either): excluded low-text pages class visual with a
    low_text_excluded record; VLM-degraded pages carry vlm_degraded + a
    capped confidence (interpolated pages keep their exact 0.5*min(anchors)
    value — the hell harness pins that invariant)."""
    for m in manifests:
        for p in m["alignment"]:
            pno = p["page"] - 1
            if pno in excluded:
                p["page_class"] = "visual"
                p["low_text_excluded"] = True
            if pno in degraded:
                p["vlm_degraded"] = True
                if p["method"] != "interpolated":
                    p["confidence"] = round(
                        min(p["confidence"], VLM_DEGRADED_CONFIDENCE_CAP), 3
                    )


# ─── 3. alignment (shingle anchoring, from phase-0 align.py) ─────────────────

# K1 (CJK stretch, r1 P18): CJK ideographs, kana, hangul and fullwidth
# forms are tokens in their own right — [a-z0-9]+ alone gave a Japanese
# novel ZERO tokens, so every CJK book died at the alignment backstop.
_CJK_CHAR_CLASS = r"\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF"
_TOKEN_RE = re.compile(rf"[a-z0-9]+|[{_CJK_CHAR_CLASS}]")
# The containment/gate tokenizer is deliberately narrower: content-bearing
# scripts only (ideographs, hangul syllables, compat ideographs). Kana and
# CJK punctuation are grammatical glue whose surface form swings with
# extraction artifacts — matching on content chars is the robust signal,
# and a pure-kana page degrades to the gate's class-aware path, not a crash.
_CJK_CONTENT_CLASS = r"\u4E00-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF"
_CONTENT_TOKEN_RE = re.compile(rf"[a-z]+|[0-9]+|[{_CJK_CONTENT_CLASS}]")


def norm_tokens_with_offsets(text: str):
    tokens, offsets = [], []
    for m in _TOKEN_RE.finditer(text.lower()):
        t = m.group(0)
        if _GLYPH_NAME_RE.match(t):
            continue  # math-font glyph-name leaks ('bracehtipupleft') — furniture
        tokens.append(t)
        offsets.append(m.start())
    return tokens, offsets


def shingle_seq(tokens, n=SHINGLE):
    return [tuple(tokens[i : i + n]) for i in range(len(tokens) - n + 1)]


def strip_html(html: str) -> str:
    return re.sub(r"<[^>]+>", " ", html or "")


def classify_pages(tree: dict) -> dict[int, str]:
    """Classify each page as prose / mixed / visual by the bbox-area share of
    visual blocks (Picture, Diagram, Table, TableOfContents, ...) in Marker's
    JSON tree. Amendment A2: the narration layer reads this to announce visual
    blocks instead of skipping them silently."""
    classes: dict[int, str] = {}
    for pno, page in enumerate(tree.get("children") or [], start=1):
        # GLM returns an explicit empty array for intentionally blank pages.
        # They are excluded like other visual-only pages, not scored as prose
        # with zero containment. Marker behavior remains unchanged.
        if page.get("extraction") == "glm-ocr" and not page.get("children"):
            classes[pno] = "visual"
            continue
        page_bbox = page.get("bbox")
        page_area = (
            (page_bbox[2] - page_bbox[0]) * (page_bbox[3] - page_bbox[1]) if page_bbox else 0
        )
        visual_area = 0.0
        visual_blocks = 0

        def walk(node):
            nonlocal visual_area, visual_blocks
            for child in node.get("children") or []:
                bt = child.get("block_type")
                if bt in VISUAL_BLOCK_TYPES:
                    visual_blocks += 1
                    bb = child.get("bbox")
                    if bb:
                        visual_area += max(0.0, (bb[2] - bb[0])) * max(0.0, (bb[3] - bb[1]))
                if child.get("children"):
                    walk(child)

        walk(page)
        if page_area > 0:
            frac = visual_area / page_area
        else:
            frac = 1.0 if visual_blocks else 0.0  # no geometry: count fallback
        classes[pno] = (
            "visual"
            if frac >= VISUAL_PAGE_THRESHOLD
            else "mixed"
            if frac >= MIXED_PAGE_THRESHOLD
            else "prose"
        )
    return classes


def count_equation_regions(tree: dict) -> int:
    count = 0

    def walk(node):
        nonlocal count
        if node.get("block_type") == "Equation":
            count += 1
        for c in node.get("children") or []:
            walk(c)

    walk(tree)
    return count


def count_md_math_spans(md_text: str) -> int:
    display = len(re.findall(r"\$\$[\s\S]+?\$\$", md_text))
    inline = len(re.findall(r"(?<!\$)\$[^$\n]+\$(?!\$)", md_text))
    return display + inline



CLEANUP_CHUNK_CHARS = 4000

CLEANUP_SYSTEM = """You are a precision cleanup pass for machine-extracted Markdown from a PDF book. Repair ONLY mechanical extraction damage:
- glyph garbage: U+FFFD replacement chars (\ufffd) or private-use-area symbols where the PDF font's Unicode mapping lied — these are almost always INLINE MATH (variables, operators, \u00d7, sub/superscripts). Reconstruct the intended math from context and write it as inline $...$ or display $$...$$ LaTeX. Never leave a \ufffd char in the output.
- broken LaTeX: unbalanced $ or $$ delimiters, commands split across lines (\\frac\n{x}), mangled sub/superscripts — rewrite them as correct inline $...$ or display $$...$$ math
- line-break hyphenation: rejoin words split as "hy- phen" across lines
- welded citation clutter: markers like [3], (12), [14,2] fused into prose — drop the marker, keep the prose
- duplicated running headers/footers and page numbers repeated mid-text — remove them
- broken pipe-table rows from equations — restore as display math when the content is an equation
Hard rules: never summarize, never reorder, never delete real content, never add commentary. Keep every heading, image reference, and paragraph. Output ONLY the cleaned Markdown — no preamble, no fences."""


def llm_config() -> dict | None:
    key = os.environ.get("PALIMPSEST_LLM_API_KEY")
    if not key:
        return None
    return {
        "key": key,
        "base": os.environ.get("PALIMPSEST_LLM_BASE_URL", "https://api.openai.com/v1").rstrip("/"),
        "model": os.environ.get("PALIMPSEST_LLM_MODEL", "gpt-4o-mini"),
    }


def chunk_markdown(md_text: str, target: int = CLEANUP_CHUNK_CHARS) -> list[tuple[int, int, str]]:
    """Paragraph-boundary chunks that never split inside a $$ ... $$ block.
    Returns (start, end, text) offsets into md_text so the cleanup pass can
    be TARGETED at chunks overlapping failing pages (Tadelis lesson,
    2026-09-02: full-book cleanup rewrites healthy pages and LOWERS
    containment — prose_mean fell 0.905 -> 0.89)."""
    paras = re.split(r"(\n\n+)", md_text)
    chunks: list[tuple[int, int, str]] = []
    cur = ""
    cur_start = 0
    pos = 0
    in_display = False
    for u in paras:
        if not u:
            continue
        if cur and len(cur) + len(u) > target and not in_display:
            chunks.append((cur_start, pos, cur))
            cur = ""
        if not cur:
            cur_start = pos
        cur += u
        pos += len(u)
        if u.count("$$") % 2 == 1:
            in_display = not in_display
    if cur:
        chunks.append((cur_start, pos, cur))
    return chunks


def cleanup_chunk_ok(original: str, cleaned: str) -> bool:
    """A cleanup can only improve cadence/damage, never lose the book."""
    if not cleaned or len(cleaned.strip()) < 20:
        return False
    ratio = len(cleaned) / max(len(original), 1)
    if not (0.5 <= ratio <= 1.6):
        return False
    if cleaned.count("$$") % 2 == 1:
        return False
    head = cleaned.strip()[:40].lower()
    if head.startswith(("i can't", "i cannot", "sorry", "```")):
        return False
    return True


# LLM HTTP timeouts (research 2026-09-10): urllib's urlopen timeout is
# PER-READ — a server that accepts the connection and slow-drips the body
# defeats it (the 2h narration-polish freeze class). The per-read timeout
# covers server-side generation before headers arrive; the total deadline
# caps the whole response. The _Heartbeat thread keeps stderr alive while a
# single call blocks, so the Rust 10-min stall watchdog stays happy even at
# 2 attempts × the full deadline.
LLM_PER_READ_TIMEOUT_S = 180
LLM_TOTAL_DEADLINE_S = 600


def _post_chat_completion(cfg: dict, body: bytes):
    """One chat-completion POST under a TOTAL deadline. Reads the body
    incrementally (read1 = at most one socket recv per call) and aborts when
    the deadline passes, so a slow-dripping response cannot stretch the
    per-read timeout into an unbounded wait."""
    req = urllib.request.Request(
        f"{cfg['base']}/chat/completions",
        data=body,
        headers={
            "Authorization": f"Bearer {cfg['key']}",
            "Content-Type": "application/json",
        },
    )
    started = time.monotonic()
    with urllib.request.urlopen(req, timeout=LLM_PER_READ_TIMEOUT_S) as resp:
        parts: list[bytes] = []
        while True:
            chunk = resp.read1(65536)
            if not chunk:
                break
            parts.append(chunk)
            if time.monotonic() - started > LLM_TOTAL_DEADLINE_S:
                raise TimeoutError(
                    f"LLM response slow-dripped past the {LLM_TOTAL_DEADLINE_S}s total deadline"
                )
    return json.loads(b"".join(parts).decode("utf-8"))


def llm_cleanup_pass(
    md_text: str, cfg: dict, only_spans: list[tuple[int, int]] | None = None
) -> tuple[str, dict]:
    """Repair extraction damage with an LLM. When only_spans is given (md
    char spans of FAILING pages from a preliminary alignment), only chunks
    overlapping those spans are sent — everything else passes through
    verbatim. Blind full-book cleanup rewrites healthy pages and lowers
    containment; targeted cleanup repairs where it is needed and nowhere
    else."""
    chunks = chunk_markdown(md_text)
    repaired, kept, skipped = 0, 0, 0
    out: list[str] = []
    targeted = 0
    with _Heartbeat("llm cleanup") as hb:
        for i, (start, end, chunk) in enumerate(chunks):
            if only_spans is not None and not any(start < e and end > s for s, e in only_spans):
                out.append(chunk)
                skipped += 1
                continue
            targeted += 1
            hb.beat()  # real progress pulse for the watchdog's silence budget
            request: dict = {
                "model": cfg["model"],
                # No temperature: some models (gpt-5-mini family) 400 on it.
                "messages": [
                        {"role": "system", "content": CLEANUP_SYSTEM},
                        {"role": "user", "content": chunk},
                    ],
            }
            # Mechanical repair doesn't need deep reasoning; on OpenAI's gpt-5
            # family low effort cuts per-chunk latency several-fold. Only sent to
            # api.openai.com — other OpenAI-compatible endpoints may reject it.
            if "api.openai.com" in cfg["base"]:
                request["reasoning_effort"] = "low"
            body = json.dumps(request).encode("utf-8")
            cleaned: str | None = None
            for _attempt in range(2):
                try:
                    payload = _post_chat_completion(cfg, body)
                    cleaned = payload["choices"][0]["message"]["content"]
                    break
                except Exception as e:  # noqa: BLE001 — network/parse failures keep the original
                    detail = ""
                    if hasattr(e, "read"):
                        try:
                            detail = " — " + e.read().decode("utf-8")[:200]
                        except Exception:
                            pass
                    log(f"cleanup chunk {i + 1}/{len(chunks)} attempt failed: {e}{detail}")
            if cleaned is not None:
                cleaned = cleaned.strip()
                if cleaned.startswith("```"):
                    cleaned = re.sub(r"^```(?:markdown|md)?\s*", "", cleaned)
                    cleaned = re.sub(r"\s*```$", "", cleaned)
            if cleaned is not None and cleanup_chunk_ok(chunk, cleaned):
                out.append(cleaned)
                repaired += 1
            else:
                out.append(chunk)
                kept += 1
            if (targeted % 5 == 0) or (i + 1 == len(chunks)):
                log(f"cleanup progress: {targeted} targeted chunks done (at {i + 1}/{len(chunks)})")
    stats = {"chunks": len(chunks), "targeted": targeted, "skipped": skipped, "repaired": repaired, "kept": kept}
    return "".join(out), stats


def build_manifest(title: str, md_text: str, page_texts: list[str], tree: dict) -> dict:
    md_tokens, md_offsets = norm_tokens_with_offsets(md_text)

    index = {}
    for i, sh in enumerate(shingle_seq(md_tokens)):
        index.setdefault(sh, []).append(i)
    anchor_index = {sh: pos for sh, pos in index.items() if len(pos) <= MAX_SHINGLE_OCCURRENCES}

    pages = []
    cursor = 0
    for pno, text in enumerate(page_texts):
        toks, _ = norm_tokens_with_offsets(text)
        shs = shingle_seq(toks)
        votes: dict[int, int] = {}
        matched = 0
        for i, sh in enumerate(shs):
            if sh in anchor_index:
                for mdpos in anchor_index[sh]:
                    key = (mdpos - i) // 200
                    votes[key] = votes.get(key, 0) + 1
                matched += 1
        total_sh = max(len(shs), 1)
        confidence = matched / total_sh
        if votes and confidence >= MIN_ANCHOR_CONFIDENCE:
            best_key = max(votes.items(), key=lambda kv: kv[1])[0]
            near = [
                mdpos
                for i, sh in enumerate(shs)
                if sh in anchor_index
                for mdpos in anchor_index[sh]
                if abs(mdpos - i - best_key * 200) < 400
            ]
            if near:
                md_start_tok = max(min(near), 0)
                md_end_tok = min(max(near) + SHINGLE, len(md_tokens) - 1)
            else:
                md_start_tok = max(best_key * 200, 0)
                md_end_tok = min(md_start_tok + len(toks), len(md_tokens) - 1)
            md_start_tok = max(md_start_tok, cursor)
            md_end_tok = max(md_end_tok, md_start_tok + 1)
            cursor = md_start_tok
            pages.append(
                {
                    "page": pno + 1,
                    "md_char_start": md_offsets[md_start_tok],
                    "md_char_end": md_offsets[md_end_tok],
                    "confidence": round(matched / total_sh, 3),
                    "method": "anchored",
                }
            )
        else:
            pages.append(
                {
                    "page": pno + 1,
                    "md_char_start": None,
                    "md_char_end": None,
                    # Demoted low-confidence votes keep their score for
                    # observability (was a vote, just not a trusted one).
                    "confidence": round(confidence, 3),
                    "method": "unmatched",
                }
            )

    anchored = [p for p in pages if p["method"] == "anchored"]
    for p in pages:
        if p["method"] == "unmatched":
            prev = next((a for a in reversed(anchored) if a["page"] < p["page"]), None)
            nxt = next((a for a in anchored if a["page"] > p["page"]), None)
            if prev and nxt:
                gap = nxt["page"] - prev["page"]
                frac = (p["page"] - prev["page"]) / gap
                span = nxt["md_char_start"] - prev["md_char_end"]
                p["md_char_start"] = int(prev["md_char_end"] + span * frac)
                p["md_char_end"] = int(prev["md_char_end"] + span * (frac + 1 / gap))
                p["method"] = "interpolated"
                p["confidence"] = round(min(prev["confidence"], nxt["confidence"]) * 0.5, 3)

    # Per-block bboxes from the Marker JSON tree, in reading order.
    tree_pages = tree.get("children") or []
    for p in pages:
        if p["page"] - 1 >= len(tree_pages):
            break
        tpage = tree_pages[p["page"] - 1]
        blocks = []

        def walk(node):
            for child in node.get("children") or []:
                if child.get("children"):
                    walk(child)
                elif child.get("block_type"):
                    blocks.append(child)

        walk(tpage)
        p["blocks"] = [
            {
                "id": b.get("id"),
                "type": b.get("block_type"),
                "bbox": b.get("bbox"),
                "text_head": strip_html(b.get("html", "")).strip()[:120],
            }
            for b in blocks
        ]
        hierarchy = tpage.get("section_hierarchy") or {}
        if hierarchy:
            p["section_hierarchy"] = {k: v for k, v in hierarchy.items()}

    # Amendment A2: per-page class for the gate and the narration layer.
    classes = classify_pages(tree)
    for p in pages:
        p["page_class"] = classes.get(p["page"], "prose")

    return {
        "format": "hpub/0.1",
        "title": title,
        "view_layer": "book.pdf",
        "text_layer": "content.md",
        "page_count": len(pages),
        "alignment": pages,
    }



# ─── boundary-invariant (char-level) alignment fallback ─────────────────────
# Some digital PDFs have degenerate word geometry: letter-spaced text layers
# ("T h e s a m e w a y") or near-zero word gaps that make extractors join
# words — on BOTH sides (pypdf page text AND marker/surya md). Word-shingle
# alignment needs 6 consecutive matching tokens and dies. Char shingles don't
# care where the spaces are.
CHAR_SHINGLE = 16        # chars per shingle (24 shatters at ~2% VLM char noise)
CHAR_SHINGLE_STEP = 4    # sampling stride (keeps the index ~n/4)
CHAR_MIN_ANCHOR_CONFIDENCE = 0.35  # shingles intact at ~2% char noise ≈ 0.72; margin below
CHAR_VOTE_BUCKET = 800   # vote bucketing in md char space
CHAR_NEAR_WINDOW = 1600  # accepted spread around the winning bucket


def char_norm_with_offsets(text: str) -> tuple[str, list[int]]:
    """Lowercase alnum stream + map back to original string offsets."""
    out: list[str] = []
    offsets: list[int] = []
    for i, ch in enumerate(text.lower()):
        if ch.isalnum():
            out.append(ch)
            offsets.append(i)
    return "".join(out), offsets


def char_shingle_seq(s: str):
    for i in range(0, max(len(s) - CHAR_SHINGLE + 1, 0), CHAR_SHINGLE_STEP):
        yield i, s[i : i + CHAR_SHINGLE]


def build_manifest_chars(title: str, md_text: str, page_texts: list[str], tree: dict) -> dict:
    """Char-shingle variant of build_manifest — same output shape, immune to
    word-boundary damage. Used only as a fallback when token anchoring fails,
    so healthy books keep the tuned token path."""
    md_norm, md_offsets = char_norm_with_offsets(md_text)

    index: dict[str, list[int]] = {}
    for i, sh in char_shingle_seq(md_norm):
        index.setdefault(sh, []).append(i)
    anchor_index = {sh: pos for sh, pos in index.items() if len(pos) <= MAX_SHINGLE_OCCURRENCES}

    pages = []
    cursor = 0
    for pno, text in enumerate(page_texts):
        norm, _ = char_norm_with_offsets(text)
        shs = list(char_shingle_seq(norm))
        votes: dict[int, int] = {}
        matched = 0
        for i, sh in shs:
            if sh in anchor_index:
                for mdpos in anchor_index[sh]:
                    key = (mdpos - i) // CHAR_VOTE_BUCKET
                    votes[key] = votes.get(key, 0) + 1
                matched += 1
        total_sh = max(len(shs), 1)
        confidence = matched / total_sh
        if votes and confidence >= CHAR_MIN_ANCHOR_CONFIDENCE:
            best_key = max(votes.items(), key=lambda kv: kv[1])[0]
            near = [
                mdpos
                for i, sh in shs
                if sh in anchor_index
                for mdpos in anchor_index[sh]
                if abs(mdpos - i - best_key * CHAR_VOTE_BUCKET) < CHAR_NEAR_WINDOW
            ]
            if near:
                md_start = max(min(near), 0)
                md_end = min(max(near) + CHAR_SHINGLE, len(md_norm) - 1)
            else:
                md_start = max(best_key * CHAR_VOTE_BUCKET, 0)
                md_end = min(md_start + len(norm), len(md_norm) - 1)
            md_start = max(md_start, cursor)
            md_end = max(md_end, md_start + 1)
            cursor = md_start
            pages.append(
                {
                    "page": pno + 1,
                    "md_char_start": md_offsets[md_start],
                    "md_char_end": md_offsets[md_end],
                    "confidence": round(confidence, 3),
                    "method": "anchored-chars",
                }
            )
        else:
            pages.append(
                {
                    "page": pno + 1,
                    "md_char_start": None,
                    "md_char_end": None,
                    "confidence": round(confidence, 3),
                    "method": "unmatched",
                }
            )

    anchored = [p for p in pages if p["method"] == "anchored-chars"]
    for p in pages:
        if p["method"] == "unmatched":
            prev = next((a for a in reversed(anchored) if a["page"] < p["page"]), None)
            nxt = next((a for a in anchored if a["page"] > p["page"]), None)
            if prev and nxt:
                gap = nxt["page"] - prev["page"]
                frac = (p["page"] - prev["page"]) / gap
                span = nxt["md_char_start"] - prev["md_char_end"]
                p["md_char_start"] = int(prev["md_char_end"] + span * frac)
                p["md_char_end"] = int(prev["md_char_end"] + span * (frac + 1 / gap))
                p["method"] = "interpolated"
                p["confidence"] = round(min(prev["confidence"], nxt["confidence"]) * 0.5, 3)

    # Per-block bboxes + classes: identical to the token path.
    tree_pages = tree.get("children") or []
    for p in pages:
        if p["page"] - 1 >= len(tree_pages):
            break
        tpage = tree_pages[p["page"] - 1]
        blocks = []

        def walk(node):
            for child in node.get("children") or []:
                if child.get("children"):
                    walk(child)
                elif child.get("block_type"):
                    blocks.append(child)

        walk(tpage)
        p["blocks"] = [
            {
                "id": b.get("id"),
                "type": b.get("block_type"),
                "bbox": b.get("bbox"),
                "text_head": strip_html(b.get("html", "")).strip()[:120],
            }
            for b in blocks
        ]
        hierarchy = tpage.get("section_hierarchy") or {}
        if hierarchy:
            p["section_hierarchy"] = {k: v for k, v in hierarchy.items()}

    classes = classify_pages(tree)
    for p in pages:
        p["page_class"] = classes.get(p["page"], "prose")

    return {
        "format": "hpub/0.1",
        "title": title,
        "view_layer": "book.pdf",
        "text_layer": "content.md",
        "page_count": len(pages),
        "alignment": pages,
    }


def containment_check_chars(md_text: str, page_texts: list[str], alignment: list[dict]) -> dict:
    """Char-multiset containment: what fraction of the page's normalized
    chars appear in the aligned md window. Boundary-invariant sibling of
    containment_check — same output shape."""
    from collections import Counter

    scores = []
    for p, text in zip(alignment, page_texts):
        if p["md_char_start"] is None:
            scores.append(0.0)
            continue
        page_norm, _ = char_norm_with_offsets(text)
        window = md_text[p["md_char_start"] : p["md_char_end"]]
        win_norm, _ = char_norm_with_offsets(window)
        win_counts = Counter(win_norm)
        contained = 0
        for c in page_norm:
            if win_counts.get(c, 0) > 0:
                win_counts[c] -= 1
                contained += 1
        scores.append(contained / max(len(page_norm), 1))

    verdicts: list[bool | None] = []
    for p, score in zip(alignment, scores):
        cls = p.get("page_class", "prose")
        if cls == "visual":
            verdicts.append(None)
        elif cls == "mixed":
            verdicts.append(score >= MIN_MIXED_CONTAINMENT)
        else:
            verdicts.append(score >= MIN_PROSE_CONTAINMENT)

    prose_scores = [s for s, p in zip(scores, alignment) if p.get("page_class", "prose") == "prose"]
    prose_mean = sum(prose_scores) / max(len(prose_scores), 1)

    longest_run = 0
    run = 0
    for v in verdicts:
        if v is False:
            run += 1
            longest_run = max(longest_run, run)
        else:
            run = 0

    return {
        "mean": round(sum(scores) / max(len(scores), 1), 3),
        "min": round(min(scores) if scores else 0.0, 3),
        "prose_mean": round(prose_mean, 3),
        "per_page": [round(s, 3) for s in scores],
        "verdicts": verdicts,
        "longest_failing_run": longest_run,
        "page_classes": {
            cls: sum(1 for p in alignment if p.get("page_class") == cls)
            for cls in ("prose", "mixed", "visual")
        },
        "mode": "chars",
    }


# ─── 2d. best-of selector (R3 / r5 E1) ──────────────────────────────────────
#
# R3/I4: when a fallback runs, the BEST result wins — never the last. Both
# manifests (token + char shingles) are built and scored; the max ships.
# Score: anchored fraction x containment prose_mean (the gate's headline
# metric). E1: the gate's backstop counts the SELECTED manifest's anchors —
# 'anchored' and 'anchored-chars' both — a char-fallback book is no longer
# unconditionally rejected at 0 anchored.


def _anchored_count(alignment: list[dict]) -> int:
    """Anchored pages of a manifest, both alignment families (E1)."""
    return sum(1 for p in alignment if p["method"].startswith("anchored"))


def manifest_score(manifest: dict, containment: dict) -> float:
    n = max(len(manifest["alignment"]), 1)
    return round(_anchored_count(manifest["alignment"]) / n * containment["prose_mean"], 4)


def select_best_manifest(
    token: tuple[dict, dict], chars: tuple[dict, dict]
) -> tuple[dict, dict, dict]:
    """Score both (manifest, containment) pairs, keep the max. Returns
    (winner_manifest, winner_containment, record) where record carries the
    scores and the selection for the manifest (observability + tests)."""
    (tm, tc), (cm, cc) = token, chars
    st, sc = manifest_score(tm, tc), manifest_score(cm, cc)
    if sc > st:
        return cm, cc, {"selected": "chars", "scores": {"token": st, "chars": sc}}
    return tm, tc, {"selected": "token", "scores": {"token": st, "chars": sc}}


# ─── 4. quality gate: token containment ──────────────────────────────────────

_LATEX_COMMAND_RE = re.compile(r"\\[a-zA-Z]+")
_MATH_SPAN_RE = re.compile(r"\$\$.*?\$\$|\$[^$\n]+?\$", re.S)


def flatten_math_spans(text: str) -> str:
    """LaTeX markup is invisible on the printed page: $BR_1(q_2^2)$ renders
    as BR1(q22) and pypdf reads 'BR1(q2 | 2)'. A containment metric that
    tokenizes raw markdown punishes CORRECT math extraction — the Tadelis
    failure (2026-09-02): dense-math pages scored 0.4-0.6 with perfect
    LaTeX. Flatten math spans to their alphanumeric payload; layout commands
    (\\frac, \\cdots, ...) vanish — they are geometry, not tokens."""

    def _flat(m: re.Match) -> str:
        span = _LATEX_COMMAND_RE.sub(" ", m.group(0))
        return " " + " ".join(re.findall(r"[A-Za-z0-9]+", span)) + " "

    return _MATH_SPAN_RE.sub(_flat, text)


# The PDF text layer keeps fi/fl ligatures ('\ufb01rm' tokenizes as 'rm' —
# 27 orphaned tokens on ONE Tadelis page) while Marker normalizes to ascii.
# Expand on both sides so ligatured words match (2026-09-02).
_LIGATURES = str.maketrans(
    {
        "\ufb00": "ff",
        "\ufb01": "fi",
        "\ufb02": "fl",
        "\ufb03": "ffi",
        "\ufb04": "ffl",
        "\ufb05": "st",
        "\ufb06": "st",
    }
)

# Math-font ToUnicode maps leak glyph NAMES into the page text layer
# ('bracehtipupleft' for a tall left brace). Furniture, not prose.
_GLYPH_NAME_RE = re.compile(
    r"^(brace|bracket|paren|arrow)(htip|btip|tip|up|down|left|right|middle|top|bot|ext)[a-z]*$"
)


def containment_tokens(text: str, is_md: bool) -> list[str]:
    """Gate tokens. Page-side text gets ligature expansion and glyph-name
    filtering; md-side math spans are flattened first. Both sides split
    letter/digit runs ('br1' -> 'br','1'): the page flattens
    sub/superscripts into joined fragments while LaTeX keeps them
    structured — splitting keeps the multisets comparable. Symmetric by
    construction; prose without digits is unaffected."""
    text = text.translate(_LIGATURES)
    if is_md:
        text = flatten_math_spans(text)
    return [
        t for t in _CONTENT_TOKEN_RE.findall(text.lower()) if not _GLYPH_NAME_RE.match(t)
    ]


def containment_check(md_text: str, page_texts: list[str], alignment: list[dict]) -> dict:
    """Per-page token containment, then the class-aware gate (amendment A2).
    Returns stats; `verdicts` carries per-page pass/fail/None(excluded)."""
    scores = []
    for p, text in zip(alignment, page_texts):
        if p["md_char_start"] is None:
            scores.append(0.0)
            continue
        page_tokens = containment_tokens(text, is_md=False)
        window = md_text[p["md_char_start"] : p["md_char_end"]]
        win_tokens = containment_tokens(window, is_md=True)
        scores.append(_token_contained_fraction(page_tokens, win_tokens))

    verdicts: list[bool | None] = []
    for p, score in zip(alignment, scores):
        cls = p.get("page_class", "prose")
        if cls == "visual":
            verdicts.append(None)  # excluded: diagram/TOC pages have no tokens to contain
        elif cls == "mixed":
            verdicts.append(score >= MIN_MIXED_CONTAINMENT)
        else:
            verdicts.append(score >= MIN_PROSE_CONTAINMENT)

    prose_scores = [s for s, p in zip(scores, alignment) if p.get("page_class", "prose") == "prose"]
    prose_mean = sum(prose_scores) / max(len(prose_scores), 1)

    # Drift signal: a run of consecutive failing prose/mixed pages means the
    # extraction wandered, not that a chapter has diagrams.
    longest_run = 0
    run = 0
    for v in verdicts:
        if v is False:
            run += 1
            longest_run = max(longest_run, run)
        else:
            run = 0

    return {
        "mean": round(sum(scores) / max(len(scores), 1), 3),
        "min": round(min(scores) if scores else 0.0, 3),
        "prose_mean": round(prose_mean, 3),
        "per_page": [round(s, 3) for s in scores],
        "verdicts": verdicts,
        "longest_failing_run": longest_run,
        "page_classes": {
            cls: sum(1 for p in alignment if p.get("page_class") == cls)
            for cls in ("prose", "mixed", "visual")
        },
    }


def gate_book(manifest: dict, md_text: str, tree: dict, containment: dict) -> None:
    """The full import gate (constraint #2 + amendment A2). Emits a rejection
    and exits on failure; returns silently on pass."""
    alignment = manifest["alignment"]
    # E1: count the selected manifest's real anchors — token ('anchored') and
    # char ('anchored-chars') both. Counting only 'anchored' scored every
    # char-fallback book 0 and rejected it here unconditionally (r5 E1).
    anchored = _anchored_count(alignment)
    anchored_fraction = anchored / max(len(alignment), 1)

    # Backstop: under 50% anchored = failed extraction, reject outright.
    if anchored_fraction < MIN_ANCHORED_FRACTION:
        emit(
            {
                "status": "rejected",
                "reason": "alignment_backstop",
                "detail": (
                    f"Only {anchored}/{len(alignment)} pages could be anchored "
                    f"to the text layer ({anchored_fraction:.0%} < "
                    f"{MIN_ANCHORED_FRACTION:.0%}). Extraction failed."
                ),
            },
            3,
        )

    # Constraint #2, direct: math-dense source, math-less text layer.
    equation_regions = count_equation_regions(tree)
    md_math_spans = count_md_math_spans(md_text)
    if (
        equation_regions >= MIN_EQUATION_REGIONS_FOR_CHECK
        and md_math_spans < MIN_MD_MATH_FRACTION * equation_regions
    ):
        emit(
            {
                "status": "rejected",
                "reason": "math_not_preserved",
                "detail": (
                    f"Marker found {equation_regions} equation regions but the "
                    f"text layer kept only {md_math_spans} LaTeX spans. This "
                    "book's math did not survive extraction."
                ),
                "equation_regions": equation_regions,
                "md_math_spans": md_math_spans,
            },
            3,
        )

    # Class-aware containment.
    failing = [i + 1 for i, v in enumerate(containment["verdicts"]) if v is False]
    if (
        containment["prose_mean"] < MIN_PROSE_MEAN_CONTAINMENT
        or containment["longest_failing_run"] >= MAX_FAILING_RUN
    ):
        emit(
            {
                "status": "rejected",
                "reason": "quality_gate",
                "detail": (
                    f"Prose containment mean={containment['prose_mean']} "
                    f"(need >= {MIN_PROSE_MEAN_CONTAINMENT}); longest failing "
                    f"run={containment['longest_failing_run']} pages "
                    f"(limit {MAX_FAILING_RUN}). Extraction quality is too low "
                    "to bind the text layer to the pages."
                ),
                "failing_pages": failing,
                "containment": containment,
            },
            3,
        )

    manifest["gate"] = {
        "anchored": anchored,
        "anchored_fraction": round(anchored_fraction, 3),
        "equation_regions": equation_regions,
        "md_math_spans": md_math_spans,
        "containment": {
            "prose_mean": containment["prose_mean"],
            "mean_all_pages": containment["mean"],
            "longest_failing_run": containment["longest_failing_run"],
            "failing_pages": failing,
            "page_classes": containment["page_classes"],
        },
    }


# ─── main ────────────────────────────────────────────────────────────────────

def publish_glm_directory(out_dir: Path, md_text: str, manifest: dict, images: dict) -> None:
    """Stage GLM artifacts and publish manifest last.

    The book directory also owns the source PDF and extraction.json, so it
    cannot be swapped wholesale. Removing any old manifest before the commit
    ensures an interrupted publish is resumable, never a ready manifest that
    advertises missing assets.
    """
    staging = out_dir / f".glm-publish-{os.getpid()}"
    if staging.exists():
        shutil.rmtree(staging)
    (staging / "assets").mkdir(parents=True)
    try:
        (staging / "content.md").write_text(md_text, encoding="utf-8")
        (staging / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
        for name, image in images.items():
            target = staging / "assets" / name
            if isinstance(image, bytes):
                target.write_bytes(image)
            else:
                image.save(target)
        (out_dir / "manifest.json").unlink(missing_ok=True)
        (out_dir / "assets").mkdir(exist_ok=True)
        for name in images:
            os.replace(staging / "assets" / name, out_dir / "assets" / name)
        os.replace(staging / "content.md", out_dir / "content.md")
        os.replace(staging / "manifest.json", out_dir / "manifest.json")
    finally:
        if staging.exists():
            shutil.rmtree(staging)


def publish_glm_hpub(out_hpub: Path, pdf_path: Path, md_text: str, manifest: dict, images: dict) -> None:
    """Write a complete archive beside its destination, then atomically replace."""
    tmp = out_hpub.with_name(f".{out_hpub.name}.{os.getpid()}.tmp")
    try:
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.write(pdf_path, "book.pdf")
            archive.writestr("content.md", md_text)
            archive.writestr("manifest.json", json.dumps(manifest, indent=2))
            import io

            for name, image in images.items():
                if isinstance(image, bytes):
                    archive.writestr(f"assets/{name}", image)
                else:
                    buf = io.BytesIO()
                    image.save(buf, format=image.format or "PNG")
                    archive.writestr(f"assets/{name}", buf.getvalue())
        os.replace(tmp, out_hpub)
    finally:
        tmp.unlink(missing_ok=True)


def _classify_error(e: Exception) -> tuple[str, str, int]:
    """Map an unexpected exception onto the structured envelope
    {status, reason, detail} + a mapped exit (constitution I1/I5: a failure
    is loud and specific, never a bare traceback on stderr with an empty
    stdout protocol line). reason is "encrypted"/"corrupt"/… wherever the
    exception class or message lets us say so."""
    name = type(e).__name__
    msg = str(e).lower()
    if (
        "encrypt" in msg
        or "password" in msg
        or name in ("PasswordProtectedError", "FileNotDecryptedError")
    ):
        return "rejected", "encrypted", 2
    if "corrupt" in msg or "invalid pdf" in msg or name in (
        "PdfReadError",
        "PdfStreamError",
    ):
        return "error", "corrupt", 1
    return "error", "error", 1


def main() -> None:
    """Top-level error envelope (r1 P9): any exception escaping a stage
    becomes one JSON line on stdout + a mapped exit code. Stages that
    already emit() their own structured rejection are untouched — emit
    raises SystemExit, which passes through unwrapped."""
    try:
        _main_impl()
    except Exception as e:  # noqa: BLE001 — this IS the last-resort handler
        status, reason, code = _classify_error(e)
        log(f"fatal: {type(e).__name__}: {e}")
        emit(
            {
                "status": status,
                "reason": reason,
                "detail": f"{type(e).__name__}: {e}",
            },
            code,
        )


def _main_impl() -> None:
    ap = argparse.ArgumentParser(description="PDF -> .hpub extraction sidecar")
    ap.add_argument("pdf", help="input PDF path")
    out = ap.add_mutually_exclusive_group(required=True)
    out.add_argument("--out-hpub", help="write packaged .hpub zip here")
    out.add_argument("--out-dir", help="write unpacked artifacts into this directory")
    ap.add_argument("--title", default=None, help="book title (default: PDF metadata or filename)")
    ap.add_argument(
        "--extractor",
        choices=("marker", "glm-ocr"),
        default="marker",
        help="extraction backend (default: marker; glm-ocr is an explicit hosted BYOK lane)",
    )
    ap.add_argument(
        "--cancel-file",
        default=None,
        help="GLM-OCR: cancel at a checkpoint boundary when this file exists",
    )
    ap.add_argument(
        "--workdir",
        default=None,
        help="cache directory for marker output (speeds up alignment iteration)",
    )
    ap.add_argument(
        "--epub",
        default=None,
        help="companion EPUB of the SAME edition — fusion lane: publisher text + PDF geometry, no Marker",
    )
    ap.add_argument(
        "--use-llm",
        action="store_true",
        help="route extraction blocks through an LLM service (OpenRouter) for math/table fidelity",
    )
    ap.add_argument(
        "--no-fastpath",
        action="store_true",
        help="run the VLM on every page (default: only math/visual pages — prose reads pdftext directly)",
    )
    args = ap.parse_args()

    pdf_path = Path(args.pdf)
    if not pdf_path.is_file():
        emit({"status": "error", "detail": f"not a file: {pdf_path}"}, 1)

    if args.extractor == "glm-ocr" and (args.epub or args.use_llm):
        emit(
            {
                "status": "error",
                "reason": "invalid_options",
                "stage": "glm-ocr",
                "detail": "--epub and --use-llm belong to other lanes; select only one extraction backend.",
            },
            1,
        )

    title = args.title or pdf_path.stem

    log("1/6 text-layer coverage check")
    page_texts = extract_page_texts(str(pdf_path))
    page_texts, despaced = zip(*(despace_page_text(t) for t in page_texts))
    # Ligature expansion at the SOURCE: the PDF text layer keeps fi/fl
    # ligatures ('\ufb01rm' tokenizes as 'rm'), Marker normalizes to ascii —
    # unexpanded, every ligatured word is a broken shingle vote AND a
    # containment miss (Tadelis ch.16, 2026-09-02). Expanding before
    # alignment keeps token offsets consistent for everything downstream.
    page_texts = [t.translate(_LIGATURES) for t in page_texts]
    if any(despaced):
        log(f"letter-spaced text layer repaired on {sum(despaced)}/{len(page_texts)} pages")
    page_texts = list(page_texts)
    coverage_report(page_texts, allow_scanned=args.extractor == "glm-ocr")

    images: dict = {}
    splice_parts: dict[int, str] = {}
    flagged: list[int] | None = None
    ocr_served: dict[int, dict] = {}
    excluded_low_text: set[int] = set()
    if args.epub:
        # Fusion lane (A7): EPUB supplies clean text, PDF supplies geometry.
        # No Marker, no llama-server, no GPU grind.
        log(f"2/6 fusion: epub→markdown + pdf geometry ({len(page_texts)} pages)")
        try:
            from fusion import epub_to_markdown, pdf_geometry_tree

            md_text, images, epub_stats = epub_to_markdown(args.epub)
            log(
                f"epub: {epub_stats['chapters']} chapters, {epub_stats['chars']} chars, "
                f"{epub_stats['images']} images"
            )
            tree = pdf_geometry_tree(str(pdf_path))
            # Print hyphenation: the PDF wraps "hyp-\nphen" where the EPUB has
            # "hyphen". Rejoin on the page side so alignment votes and
            # containment score clean-on-clean.
            before = sum(t.count("-\n") for t in page_texts)
            page_texts = [re.sub(r"(\w)-\n(\w)", r"\1\2", t) for t in page_texts]
            log(f"dehyphenated {before} line-break splits in page texts")
        except Exception as e:  # noqa: BLE001
            emit({"status": "error", "stage": "fusion", "detail": str(e)}, 1)
            return
    elif args.extractor == "glm-ocr":
        log(f"2/6 hosted GLM-OCR extraction ({len(page_texts)} pages)")
        workdir_glm = (
            Path(args.workdir)
            if args.workdir
            else (Path(args.out_dir) / ".work")
            if args.out_dir
            else Path(args.out_hpub).with_suffix(".work")
        )
        try:
            from glm_ocr import glm_ocr_extract

            md_text, tree, images, splice_parts, glm_report = glm_ocr_extract(
                str(pdf_path),
                page_texts,
                workdir_glm,
                cancel_file=Path(args.cancel_file) if args.cancel_file else None,
                progress=log,
            )
            # Every page came from hosted OCR, including scanned pages. Score
            # alignment against that provider witness, never an empty/lying
            # embedded text layer.
            flagged = list(range(len(page_texts)))
            scan_stats = None
        except Exception as e:  # noqa: BLE001 — adapter supplies safe structured errors
            result = getattr(e, "result", None)
            if result:
                emit(result, getattr(e, "exit_code", 1))
            emit(
                {
                    "status": "error",
                    "reason": "glm_ocr",
                    "stage": "glm-ocr",
                    "detail": f"{type(e).__name__}: {e}",
                },
                1,
            )
            return
    else:
        log(f"2/6 marker extraction ({len(page_texts)} pages — this is the slow part)")
        try:
            flagged = None
            scan_stats: dict | None = None
            if not args.use_llm and not args.no_fastpath:
                flagged, _low_text, raw_pages, scan_stats = fastpath_scan(str(pdf_path))
                # T3.1: no-text pages route to OCR rescue (llama-server), not
                # to the book-binary graveyard. Pages whose fonts the cmap
                # audit flags are EXCLUDED from OCR — a lying font's render
                # is untrustworthy by definition (E2); the VLM lane owns them.
                no_text = {
                    i
                    for i, t in enumerate(page_texts)
                    if _text_layer_chars(t) < MIN_PAGE_TEXT_CHARS
                }
                if no_text:
                    n = len(page_texts)
                    edge = max(2, int(0.05 * n))
                    font_lie = {int(k) for k in (scan_stats.get("font_lie") or {})}
                    ocr_candidates = sorted(no_text - font_lie)
                    if len(no_text) / n <= MAX_NOTEXT_FRACTION:
                        # Occasional scan pages inside a digital book: only
                        # mid-book pages are rescued. Edge no-text pages
                        # (covers/title/plates) are recorded excluded (T3.2)
                        # — narrating them was never worth the cost.
                        edge_pages = {i for i in ocr_candidates if i < edge or i >= n - edge}
                        ocr_candidates = sorted(set(ocr_candidates) - edge_pages)
                        excluded_low_text |= edge_pages
                    if ocr_candidates:
                        require_ocr_backend()  # K4: loud reject + install hint
                        ensure_llama_cpp()
                        served, escalate, blank = ocr_rescue_pages(
                            str(pdf_path), ocr_candidates
                        )
                        ocr_served.update(served)
                        excluded_low_text |= blank
                        scan_stats["ocr"] = {
                            str(i + 1): v["confidence"] for i, v in served.items()
                        }
                        scan_stats["ocr_escalated"] = sorted(i + 1 for i in escalate)
                        scan_stats["low_text_excluded"] = sorted(
                            i + 1 for i in excluded_low_text
                        )
                        log(
                            f"OCR rescue: {len(served)} pages served (provenance ocr), "
                            f"{len(escalate)} escalated to the VLM lane, "
                            f"{len(blank)} blank"
                        )
                        # OCR-served pages leave the VLM flag; escalated and
                        # font-lie pages stay in it.
                        flagged = sorted(set(flagged or []) - set(ocr_served))
                        if escalate:
                            flagged = sorted(set(flagged or []) | escalate)
                if not flagged and not ocr_served:
                    # Zero-flag fix (r5 E3): a clean prose book flags nothing,
                    # and an empty page_range crashes marker inside the hybrid
                    # lane ("max() iterable argument is empty" — sanity,
                    # rotated, broken-xref all died exit 1). No flagged pages
                    # and no OCR-served pages IS the full marker pass.
                    flagged = None
                elif flagged and len(flagged) > FASTPATH_MAX_FLAGGED_FRACTION * len(
                    page_texts
                ):
                    log(
                        f"fast path off: {len(flagged)}/{len(page_texts)} pages flagged "
                        "— full marker pass is simpler"
                    )
                    flagged = None
            if flagged is not None or ocr_served:
                md_text, tree, images, splice_parts, vlm_pages, vlm_degraded = (
                    hybrid_marker_extract(
                        str(pdf_path),
                        len(page_texts),
                        flagged or [],
                        raw_pages,
                        Path(args.workdir) / "marker" if args.workdir else None,
                        ocr_parts={i: v["text"] for i, v in ocr_served.items()},
                    )
                )
                if scan_stats is not None and vlm_degraded:
                    scan_stats["vlm_degraded"] = sorted(p + 1 for p in vlm_degraded)
            else:
                workdir_marker = Path(args.workdir) / "marker" if args.workdir else None
                if len(page_texts) > MARKER_CHUNK_PAGES:
                    # Long books: full lane in 200-page chunks (K5) — a
                    # heartbeat beat per chunk, bounded silence, resumable
                    # via the per-range marker cache.
                    md_text, tree, images = marker_extract_chunked(
                        str(pdf_path), len(page_texts), workdir_marker, use_llm=args.use_llm
                    )
                else:
                    md_text, tree, images = marker_extract(
                        str(pdf_path), workdir_marker, use_llm=args.use_llm
                    )
        except Exception as e:  # noqa: BLE001 — surface marker failures as import failures
            emit({"status": "error", "stage": "marker", "detail": str(e)}, 1)
            return
    if not md_text or len(md_text.strip()) < 100:
        emit(
            {
                "status": "rejected",
                "reason": "empty_extraction",
                "detail": f"{args.extractor} produced no usable text layer.",
            },
            3,
        )

    # Asset references: ![](name) -> ![](assets/name) so relative paths resolve
    # inside the package. (Fusion lane emits assets/ names directly.)
    if not args.epub:
        for name in images:
            md_text = md_text.replace(f"]({name})", f"](assets/{name})")

    # md side of the ligature repair (see step 1). Expansion happens BEFORE
    # alignment and artifact write, so content.md is the expanded text and
    # manifest spans stay consistent with it.
    md_text = md_text.translate(_LIGATURES)

    # R2 multi-witness + I3 provenance plumbing: bring the hybrid lane's
    # per-page splice parts into the final md's coordinate space (the same
    # transforms md_text just went through: asset rename is boundary-safe —
    # the pattern never straddles a '\n\n' part join — and the ligature
    # translate is per-char, so transforms commute with the join).
    for i, part in splice_parts.items():
        if not args.epub:
            for name in images:
                part = part.replace(f"]({name})", f"](assets/{name})")
        splice_parts[i] = part.translate(_LIGATURES)
    # The VLM-lane witness is the splice part of a page the router flagged
    # (flagged is None/[] in the full and fusion lanes -> all pdftext/epub).
    # vlm_pages are the pages the VLM lane ACTUALLY served — degraded batches
    # and OCR-rescued pages are excluded, so their provenance stays honest.
    vlm_pages = locals().get("vlm_pages") or set()
    if args.extractor == "glm-ocr":
        # Hosted pages carry their own page witness: containment must compare
        # GLM output with GLM output, never with an empty/lying native layer.
        provider_parts = {
            i: splice_parts[i] for i in range(len(page_texts)) if splice_parts.get(i)
        }
    else:
        provider_parts = {i: splice_parts[i] for i in vlm_pages if splice_parts.get(i)}
    witness_texts, witness_src = splice_witnesses(
        len(page_texts),
        page_texts,
        provider_parts,
        "glm-ocr" if args.extractor == "glm-ocr" else "epub" if args.epub else "pdftext",
        ocr_parts={i: v["text"] for i, v in ocr_served.items()},
    )

    # Hosted OCR performs deterministic local normalisation only. Do not
    # silently send its pages to a second provider merely because an LLM
    # cleanup key happens to be configured for Marker.
    cfg = llm_config() if not args.epub and args.extractor == "marker" else None
    if cfg:
        # Targeted cleanup (Tadelis lesson, 2026-09-02): a blind full-book
        # pass rewrites healthy pages and LOWERS containment (prose_mean
        # 0.905 -> 0.89). Run a preliminary alignment on the uncleaned text,
        # find the pages that fail containment, and repair only the chunks
        # overlapping them. Marker output is cached, so this costs one extra
        # alignment, not a re-extraction.
        prelim_manifest = build_manifest(title, md_text, page_texts, tree)
        prelim = containment_check(md_text, page_texts, prelim_manifest["alignment"])
        failing_spans = [
            (p["md_char_start"], p["md_char_end"])
            for p, v in zip(prelim_manifest["alignment"], prelim["verdicts"])
            if v is False and p["md_char_start"] is not None
        ]
        # 2026-09-10: containment-failing pages aren't the only damaged ones.
        # Pages with surviving glyph garbage (U+FFFD/PUA — the Nemotron-3
        # inline-math leak) pass containment yet narrate as "beep boop".
        # Target their chunks for cleanup too.
        garbage_spans = [
            (p["md_char_start"], p["md_char_end"])
            for p in prelim_manifest["alignment"]
            if p["md_char_start"] is not None
            and _glyph_garbage(md_text[p["md_char_start"] : p["md_char_end"]]) > 0
        ]
        target_spans = sorted(set(failing_spans) | set(garbage_spans))
        if target_spans:
            log(
                f"3/6 llm cleanup pass ({cfg['model']}) — targeted at "
                f"{len(target_spans)} damaged pages ({len(failing_spans)} containment, "
                f"{len(garbage_spans)} glyph-garbage)"
            )
            md_text, stats = llm_cleanup_pass(md_text, cfg, only_spans=target_spans)
            log(
                f"cleanup: {stats['targeted']} targeted, {stats['repaired']} repaired, "
                f"{stats['kept']} kept as-is, {stats['skipped']} skipped (healthy)"
            )
        else:
            log("3/6 llm cleanup: preliminary alignment found no damaged pages — nothing to repair")
    elif args.epub:
        log("3/6 llm cleanup skipped (fusion lane — epub text is publisher-clean)")
    elif args.extractor == "glm-ocr":
        log("3/6 llm cleanup skipped (GLM-OCR uses deterministic local normalisation)")
    else:
        log("3/6 llm cleanup pass skipped (no API key configured)")

    # ── quality sweep + conversion report (telemetry, 2026-09-10) ──────────
    # The NarrationBar reads content.md aloud; any U+FFFD/PUA char that
    # survived extraction is SPOKEN garbage. Count what survived, and write
    # a full per-run report (which path, what got flagged and why, font
    # census, timings) next to the output so a bad import is debuggable
    # after the fact instead of by ear.
    fffd = md_text.count("\ufffd")
    pua = sum(1 for c in md_text if 0xE000 <= ord(c) <= 0xF8FF)
    quality = {
        "replacement_chars": fffd,
        "pua_chars": pua,
        "ok": fffd == 0 and pua == 0,
    }
    if not quality["ok"]:
        log(
            f"WARNING: {fffd} replacement + {pua} PUA chars survived into content.md "
            "— some pages' text layers lied and were not VLM-flagged"
        )
    report = {
        "pdf": str(pdf_path),
        "title": title,
        "pages": len(page_texts),
        "lane": "epub-fusion" if args.epub else "glm-ocr" if args.extractor == "glm-ocr" else "marker-llm" if args.use_llm else (
            "fastpath-hybrid" if locals().get("scan_stats") is not None else "marker-full"
        ),
        "extractor": args.extractor,
        "extraction": locals().get("glm_report"),
        "scan": locals().get("scan_stats"),
        "quality": quality,
        "elapsed_s": round(time.monotonic() - _T0, 1),
    }
    report_path = (
        Path(args.out_dir) / "conversion_report.json"
        if args.out_dir
        else Path(args.out_hpub).with_suffix(".report.json")
    )
    try:
        report_path.parent.mkdir(parents=True, exist_ok=True)
        report_path.write_text(json.dumps(report, indent=2))
        log(f"conversion report -> {report_path}")
    except OSError as e:
        log(f"report write failed (non-fatal): {e}")


    log("4/6 page alignment + manifest (best-of: token vs char)")
    token_manifest = build_manifest(title, md_text, witness_texts, tree)
    char_manifest = build_manifest_chars(title, md_text, witness_texts, tree)
    # T3.2/T2.5 visible records, on BOTH manifest variants (best-of may ship
    # either): excluded low-text pages class visual; VLM-degraded pages
    # carry vlm_degraded + capped confidence. Containment then excludes the
    # former and the gate sees the latter honestly.
    _scan = scan_stats or {}
    _vlm_degraded = {int(p) - 1 for p in _scan.get("vlm_degraded") or []}
    _mark_excluded_and_degraded(
        [token_manifest, char_manifest], excluded_low_text, _vlm_degraded
    )
    token_containment = containment_check(md_text, witness_texts, token_manifest["alignment"])
    char_containment = containment_check_chars(
        md_text, witness_texts, char_manifest["alignment"]
    )
    # R3/I4 best-of: both manifests are scored, the max is judged — never
    # the last-run lane (r1 P26: the 0.45/0.93 token manifest must beat the
    # 0.52/0.61 char retry).
    manifest, containment, best_of = select_best_manifest(
        (token_manifest, token_containment), (char_manifest, char_containment)
    )
    stamp_witness(manifest, witness_src)
    manifest["best_of"] = best_of
    # I3 provenance: hybrid lane -> exact splice-time spans; other lanes ->
    # alignment-derived spans. Either way every span names its source and
    # its confidence, and content.md carries no inline tags (ruling 4.3).
    if splice_parts:
        spans, recon = build_splice_spans(
            [(i, witness_src[i], splice_parts[i]) for i in range(len(page_texts))]
        )
        if recon != md_text:
            log(
                "WARNING: splice-span reconstruction differs from content.md "
                f"({len(recon)} vs {len(md_text)} chars) — provenance spans may be off"
            )
        attach_span_confidence(spans, manifest)
    else:
        spans = alignment_spans(manifest, witness_src)
    if args.extractor == "glm-ocr":
        glm_report = locals()["glm_report"]
        page_provenance = {page["source_page"]: page for page in glm_report["pages"]}
        manifest["extraction"] = glm_report
        for page in manifest["alignment"]:
            provenance = page_provenance[page["page"]]
            # Hosted GLM returns page-aligned content directly: no shingle
            # interpolation is required. Non-empty pages are direct anchors;
            # blank pages remain visual/excluded rather than fake anchors.
            if page.get("md_char_start") is not None:
                page["method"] = "anchored"
                page["confidence"] = 1.0
            else:
                page["method"] = "excluded"
                page["page_class"] = "visual"
            page["witness"] = "glm-ocr"
            page["extraction"] = "glm-ocr"
            page["provider"] = glm_report["provider"]
            page["model"] = glm_report["model"]
            page["adapter_version"] = glm_report["adapter_version"]
            page["source_page"] = provenance["source_page"]
            page["provider_request_id"] = provenance["request_id"]
        for span in spans:
            provenance = page_provenance[span["page"]]
            span["source"] = "glm-ocr"
            span["provider"] = glm_report["provider"]
            span["model"] = glm_report["model"]
            span["adapter_version"] = glm_report["adapter_version"]
            span["provider_request_id"] = provenance["request_id"]
    manifest["spans"] = spans
    log(
        f"best-of: token={best_of['scores']['token']:.3f} "
        f"chars={best_of['scores']['chars']:.3f} -> {best_of['selected']}"
    )

    if args.epub:
        # Photo plates / map pages carry a caption at most — nothing to
        # narrate and nothing to align. Class them visual (excluded from
        # containment) instead of letting them fail as prose.
        plates = 0
        for p in manifest["alignment"]:
            text = page_texts[p["page"] - 1] if p["page"] - 1 < len(page_texts) else ""
            if len(re.sub(r"[^a-z0-9]", "", text.lower())) < 300:
                if p.get("page_class") == "prose":
                    p["page_class"] = "visual"
                    plates += 1
        if plates:
            log(f"fusion: {plates} low-text plate/map pages classed visual")

    # E2, ship-garbage direction — a font lie that is still in the shipped
    # md is never ok-with-garbage (r5 probe: lying-cmap shipped with
    # anchored 1.000 / prose_mean 0.993). Reason names the lying fonts and
    # the exact pages. Recovered pages (VLM produced different text) pass
    # through to the gate and ship with provenance vlm.
    font_lie_pages = {
        int(k): v for k, v in ((scan_stats or {}).get("font_lie") or {}).items()
    }
    if font_lie_pages:
        shipped = shipped_font_lies(font_lie_pages, page_texts, manifest["alignment"], md_text)
        if shipped:
            fonts = sorted(
                {r.split(":", 1)[0] for p in shipped for r in font_lie_pages[p - 1]}
            )
            emit(
                {
                    "status": "rejected",
                    "reason": "font_lie",
                    "detail": (
                        f"Pages {sorted(shipped)} use fonts whose Unicode maps lie "
                        f"({', '.join(fonts)}): the extracted text does not match the "
                        "printed page and the VLM lane did not recover it. Find the "
                        "digital edition or an OCR'd copy."
                    ),
                    "pages": sorted(shipped),
                    "containment_of_lie": shipped,
                    "fonts": fonts,
                },
                3,
            )

    # Same direction for the cruder lie: U+FFFD/PUA chars that survived into
    # content.md mean some pages' text layers lied and were never rescued —
    # the NarrationBar would speak the garbage. A book that doesn't read is
    # rejected (I5), not shipped with a stderr warning.
    if not quality["ok"]:
        emit(
            {
                "status": "rejected",
                "reason": "glyph_garbage",
                "detail": (
                    f"{fffd} replacement + {pua} private-use chars survived into "
                    "the text layer — their pages' fonts lied and were not "
                    "VLM-flagged. Find a better source edition."
                ),
                "replacement_chars": fffd,
                "pua_chars": pua,
            },
            3,
        )

    log("5/6 class-aware quality gate (A2)")
    log(
        f"containment[{containment.get('mode', 'tokens') or 'tokens'}]: "
        f"prose_mean={containment['prose_mean']} "
        f"classes={containment['page_classes']} "
        f"longest_failing_run={containment['longest_failing_run']}"
    )
    if args.epub:
        from fusion import edition_check

        ed = edition_check(manifest["alignment"])
        log(
            f"edition check: {ed['anchored_pages']}/{ed['total_pages']} pages anchored "
            f"({ed['anchored_fraction']:.0%})"
        )
        if ed["anchored_fraction"] < 0.5:
            emit(
                {
                    "status": "rejected",
                    "reason": "edition_mismatch",
                    "detail": (
                        f"Only {ed['anchored_fraction']:.0%} of PDF pages match the EPUB text. "
                        "These don't look like the same edition — fusion would scramble the "
                        "alignment. Import the PDF alone (Marker lane) or find the matching EPUB."
                    ),
                    **ed,
                },
                4,
            )
    if args.epub:
        # Tolerate unbound front/back matter (publisher intros, plates,
        # indexes, read-more ads): the drift rule applies to the NARRATIVE
        # SPAN — first to last page that passes containment. Matter outside
        # the span is tolerated up to 25 pages each side; inside it, runs
        # stay fatal.
        verdicts = containment["verdicts"]
        passing = [i for i, v in enumerate(verdicts) if v is True]
        if passing:
            lead = passing[0]
            tail = len(verdicts) - 1 - passing[-1]
            if lead <= 25 and tail <= 25:
                core = verdicts[passing[0] : passing[-1] + 1]
                run = longest = 0
                for v in core:
                    if v is False:
                        run += 1
                        longest = max(longest, run)
                    else:
                        run = 0
                if lead or tail:
                    log(
                        f"fusion gate: tolerating {lead} leading + {tail} trailing "
                        f"unbound matter pages; narrative-span longest failing run={longest}"
                    )
                containment["longest_failing_run"] = longest

    if args.extractor == "glm-ocr":
        # Hosted pages are already page-aligned; direct non-empty pages count
        # as anchors BEFORE the backstop gate runs. Blank pages have no splice
        # span and stay excluded rather than becoming fake anchors.
        for span in spans:
            page = manifest["alignment"][span["page"] - 1]
            if page.get("md_char_start") is None:
                page["md_char_start"] = span["md_char_start"]
                page["md_char_end"] = span["md_char_end"]
            page["method"] = "anchored"
            page["confidence"] = 1.0
        for page in manifest["alignment"]:
            if page.get("md_char_start") is None:
                page["method"] = "excluded"
                page["page_class"] = "visual"
    gate_book(manifest, md_text, tree, containment)
    log(f"gate passed: {manifest.get('gate')}")

    log("6/6 writing artifacts")
    if args.out_dir:
        out_dir = Path(args.out_dir)
        out_dir.mkdir(parents=True, exist_ok=True)
        if args.extractor == "glm-ocr":
            publish_glm_directory(out_dir, md_text, manifest, images)
        else:
            (out_dir / "content.md").write_text(md_text, encoding="utf-8")
            (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
            if images:
                assets = out_dir / "assets"
                assets.mkdir(exist_ok=True)
                for name, img in images.items():
                    if isinstance(img, bytes):
                        (assets / name).write_bytes(img)
                    else:
                        img.save(assets / name)
        emit(
            {
                "status": "ok",
                "mode": "dir",
                "out_dir": str(out_dir),
                "page_count": manifest["page_count"],
                "anchored": manifest["gate"]["anchored"],
                "gate": manifest["gate"],
                "quality": quality,
            },
            0,
        )
    else:
        out_hpub = Path(args.out_hpub)
        out_hpub.parent.mkdir(parents=True, exist_ok=True)
        if args.extractor == "glm-ocr":
            publish_glm_hpub(out_hpub, pdf_path, md_text, manifest, images)
        else:
            with zipfile.ZipFile(out_hpub, "w", zipfile.ZIP_DEFLATED) as z:
                z.write(pdf_path, "book.pdf")
                z.writestr("content.md", md_text)
                z.writestr("manifest.json", json.dumps(manifest, indent=2))
                import io

                for name, img in images.items():
                    if isinstance(img, bytes):
                        z.writestr(f"assets/{name}", img)
                    else:
                        buf = io.BytesIO()
                        img.save(buf, format=img.format or "PNG")
                        z.writestr(f"assets/{name}", buf.getvalue())
        emit(
            {
                "status": "ok",
                "mode": "hpub",
                "out_hpub": str(out_hpub),
                "size_bytes": out_hpub.stat().st_size,
                "page_count": manifest["page_count"],
                "anchored": manifest["gate"]["anchored"],
                "gate": manifest["gate"],
                "quality": quality,
            },
            0,
        )


if __name__ == "__main__":
    main()
