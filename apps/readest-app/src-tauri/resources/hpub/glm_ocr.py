#!/usr/bin/env python3
"""Hosted Z.ai GLM-OCR extraction adapter for the HPUB sidecar.

The adapter owns provider I/O, physical PDF chunking, deterministic layout
normalisation, local assets and resumable checkpoints. Alignment, quality
gates and packaging remain in make_hpub.py.
"""
from __future__ import annotations

import base64
import hashlib
import html
import io
import json
import math
import os
import queue
import random
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Callable

ADAPTER_VERSION = "1"
DEFAULT_ENDPOINT = "https://api.z.ai/api/paas/v4/layout_parsing"
DEFAULT_MODEL = "glm-ocr"
MAX_CHUNK_PAGES = 30
MAX_CHUNK_BYTES = 50_000_000
MAX_ATTEMPTS = 3
REQUEST_TIMEOUT_S = 600
RETRYABLE_HTTP = {408, 429, 500, 502, 503, 504}

Progress = Callable[[str], None]
Opener = Callable[..., Any]


class GlmOcrError(Exception):
    """A provider-safe, structured sidecar failure."""

    def __init__(
        self,
        reason: str,
        detail: str,
        *,
        stage: str = "glm-ocr",
        retryable: bool = False,
        exit_code: int = 1,
        **fields: Any,
    ) -> None:
        super().__init__(detail)
        self.result = {
            "status": "error",
            "reason": reason,
            "stage": stage,
            "detail": detail,
            "retryable": retryable,
            **fields,
        }
        self.exit_code = exit_code


class GlmOcrCancelled(GlmOcrError):
    def __init__(self) -> None:
        super().__init__(
            "cancelled",
            "GLM-OCR extraction was cancelled; completed chunks remain resumable.",
            stage="glm-ocr",
            exit_code=5,
        )


class CancellationToken:
    def __init__(self, path: Path | None) -> None:
        self.path = path

    def check(self) -> None:
        if self.path and self.path.exists():
            raise GlmOcrCancelled()

    def sleep(self, seconds: float) -> None:
        deadline = time.monotonic() + seconds
        while True:
            self.check()
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                return
            time.sleep(min(remaining, 0.1))


def _atomic_json(path: Path, value: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    try:
        tmp.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def _page_dimensions(page: Any) -> tuple[float, float]:
    width = float(page.mediabox.width)
    height = float(page.mediabox.height)
    if not math.isfinite(width) or not math.isfinite(height) or width <= 0 or height <= 0:
        raise GlmOcrError("invalid_pdf", "A PDF page has invalid dimensions.")
    return width, height


def physical_pdf_chunks(
    pdf_path: Path,
    directory: Path,
    *,
    max_pages: int = MAX_CHUNK_PAGES,
    max_bytes: int = MAX_CHUNK_BYTES,
) -> list[dict[str, Any]]:
    """Write real, independent PDFs, recursively splitting oversized ranges.

    Returned offsets are zero-based source-page offsets. A single page over
    the provider limit is rejected rather than silently uploading it.
    """
    from pypdf import PdfReader, PdfWriter

    reader = PdfReader(str(pdf_path))
    directory.mkdir(parents=True, exist_ok=True)
    chunks: list[dict[str, Any]] = []

    def write_range(start: int, end: int) -> None:
        writer = PdfWriter()
        for index in range(start, end):
            writer.add_page(reader.pages[index])
        path = directory / f"source-{start + 1:06d}-{end:06d}.pdf"
        tmp = path.with_suffix(".tmp")
        try:
            with tmp.open("wb") as target:
                writer.write(target)
            size = tmp.stat().st_size
            if size > max_bytes:
                if end - start == 1:
                    raise GlmOcrError(
                        "chunk_too_large",
                        f"Source page {start + 1} exceeds the 50 MB provider limit.",
                        page=start + 1,
                        size_bytes=size,
                    )
                midpoint = start + (end - start) // 2
                write_range(start, midpoint)
                write_range(midpoint, end)
                return
            os.replace(tmp, path)
            chunks.append(
                {
                    "start": start,
                    "end": end,
                    "path": path,
                    "size_bytes": size,
                }
            )
        finally:
            tmp.unlink(missing_ok=True)

    for start in range(0, len(reader.pages), max_pages):
        write_range(start, min(start + max_pages, len(reader.pages)))
    chunks.sort(key=lambda chunk: chunk["start"])
    return chunks


def _finite_bbox(value: Any) -> list[float] | None:
    if not isinstance(value, (list, tuple)) or len(value) != 4:
        return None
    try:
        box = [float(v) for v in value]
    except (TypeError, ValueError):
        return None
    return box if all(math.isfinite(v) for v in box) else None


def normalize_bbox(
    value: Any,
    page_width: float,
    page_height: float,
    coordinate_width: Any = None,
    coordinate_height: Any = None,
) -> list[float] | None:
    """Convert normalized or pixel coordinates into top-left PDF coordinates."""
    box = _finite_bbox(value)
    if box is None or page_width <= 0 or page_height <= 0:
        return None
    x0, y0, x1, y1 = box
    if min(x0, x1) < 0 or min(y0, y1) < 0:
        return None
    try:
        width = float(coordinate_width) if coordinate_width is not None else 0.0
        height = float(coordinate_height) if coordinate_height is not None else 0.0
    except (TypeError, ValueError):
        width = height = 0.0
    if not math.isfinite(width) or width <= 0:
        width = 0.0
    if not math.isfinite(height) or height <= 0:
        height = 0.0

    largest = max(abs(v) for v in box)
    if largest <= 1.0:
        sx, sy = page_width, page_height
    else:
        # Some responses describe normalized 0..1000 boxes while also
        # carrying actual page dimensions. Prefer 1000 normalization when
        # the alleged pixel dimensions cannot contain the box.
        if largest <= 1000 and (
            (width and max(x0, x1) > width * 1.05)
            or (height and max(y0, y1) > height * 1.05)
        ):
            width = height = 1000.0
        if width <= 0 or height <= 0:
            if largest <= 1000:
                width = height = 1000.0
            else:
                width, height = page_width, page_height
        sx, sy = page_width / width, page_height / height

    left, right = sorted((x0 * sx, x1 * sx))
    top, bottom = sorted((y0 * sy, y1 * sy))
    left = min(max(left, 0.0), page_width)
    right = min(max(right, 0.0), page_width)
    top = min(max(top, 0.0), page_height)
    bottom = min(max(bottom, 0.0), page_height)
    if right - left < 0.01 or bottom - top < 0.01:
        return None
    return [round(left, 3), round(top, 3), round(right, 3), round(bottom, 3)]


def _column_order(blocks: list[dict[str, Any]], page_width: float) -> list[dict[str, Any]]:
    def region_order(region: list[dict[str, Any]]) -> list[dict[str, Any]]:
        if len(region) < 2:
            return region
        narrow = [
            block
            for block in region
            if block.get("_bbox")
            and block["_bbox"][2] - block["_bbox"][0] < page_width * 0.70
        ]
        left = [block for block in narrow if (block["_bbox"][0] + block["_bbox"][2]) / 2 < page_width / 2]
        right = [block for block in narrow if (block["_bbox"][0] + block["_bbox"][2]) / 2 >= page_width / 2]
        if left and right and len(narrow) == len(region):
            overlap = min(max(b["_bbox"][3] for b in left), max(b["_bbox"][3] for b in right)) - max(
                min(b["_bbox"][1] for b in left), min(b["_bbox"][1] for b in right)
            )
            if overlap > 0:
                key = lambda b: (b["_bbox"][1], b["_bbox"][0], b["_index"])
                return sorted(left, key=key) + sorted(right, key=key)
        return sorted(
            region,
            key=lambda b: (
                b["_bbox"][1] if b.get("_bbox") else float("inf"),
                b["_bbox"][0] if b.get("_bbox") else 0,
                b["_index"],
            ),
        )

    wide = sorted(
        [b for b in blocks if b.get("_bbox") and b["_bbox"][2] - b["_bbox"][0] >= page_width * 0.70],
        key=lambda b: (b["_bbox"][1], b["_index"]),
    )
    narrow = [b for b in blocks if b not in wide]
    if not wide:
        return region_order(narrow)
    result: list[dict[str, Any]] = []
    remaining = narrow
    for block in wide:
        center = (block["_bbox"][1] + block["_bbox"][3]) / 2
        before = [b for b in remaining if b.get("_bbox") and (b["_bbox"][1] + b["_bbox"][3]) / 2 < center]
        before_ids = {id(b) for b in before}
        result.extend(region_order(before))
        result.append(block)
        remaining = [b for b in remaining if id(b) not in before_ids]
    result.extend(region_order(remaining))
    return result


def _find_unescaped(text: str, needle: str, start: int) -> int:
    index = start
    while True:
        index = text.find(needle, index)
        if index < 0:
            return -1
        slashes = 0
        cursor = index - 1
        while cursor >= 0 and text[cursor] == "\\":
            slashes += 1
            cursor -= 1
        if slashes % 2 == 0:
            return index
        index += len(needle)


def _validate_math(value: str) -> str:
    value = re.sub(r"(?<=[A-Za-z0-9])&(?=[A-Za-z0-9])", r"\\&", value)
    depth = 0
    escaped = False
    for char in value:
        if escaped:
            escaped = False
            continue
        if char == "\\":
            escaped = True
        elif char == "{":
            depth += 1
        elif char == "}":
            depth -= 1
            if depth < 0:
                raise GlmOcrError("invalid_math", "GLM-OCR returned math with unbalanced braces.")
    if depth:
        raise GlmOcrError("invalid_math", "GLM-OCR returned math with unbalanced braces.")
    return value


def _looks_like_math(value: str) -> bool:
    stripped = value.strip()
    if not stripped or "\n" in stripped:
        return False
    # Currency pairs often span an entire prose clause. Do not let hyphens
    # in words, a trailing operator, or whitespace inside a bare "$7 $"
    # promote that clause to math. Exact compact numeric math ($100$) and
    # ordinary operator/LaTeX math remain intact.
    if re.search(r"[-+*/=^_]$", stripped):
        return False
    if re.fullmatch(r"\d+(?:\.\d+)?", stripped):
        return value == stripped
    if re.fullmatch(r"[A-Za-z](?:_\d+)?", stripped):
        return value == stripped
    if re.search(r"\b[A-Za-z]{2,}\s+[A-Za-z]{2,}\b", stripped) and not re.search(
        r"\\[A-Za-z]+", stripped
    ):
        return False
    if re.search(r"\\[A-Za-z]+|[+^_={}<>]|\b(?:sin|cos|log|frac|sqrt)\b", stripped):
        return True
    if re.search(r"\d\s*[-+*/=]\s*\d|(?<![A-Za-z])[A-Za-z]\s*[-+*/=]\s*[A-Za-z](?![A-Za-z])", stripped):
        return True
    return bool(re.fullmatch(r"\s*[{}\d\s]+\s*", value)) and any(c in value for c in "{}")


def normalize_math_and_currency(text: str) -> str:
    """Escape currency and literal ampersands without weakening real LaTeX."""
    out: list[str] = []
    index = 0
    while index < len(text):
        if text.startswith("\\$", index):
            out.append("\\$")
            index += 2
            continue
        if text.startswith("$$", index):
            end = _find_unescaped(text, "$$", index + 2)
            if end < 0:
                raise GlmOcrError("invalid_math", "GLM-OCR returned an unclosed display-math delimiter.")
            value = _validate_math(text[index + 2 : end])
            out.append(f"$${value}$$")
            index = end + 2
            continue
        if text[index] == "$":
            end = _find_unescaped(text, "$", index + 1)
            newline = text.find("\n", index + 1)
            if end >= 0 and (newline < 0 or end < newline):
                value = text[index + 1 : end]
                if _looks_like_math(value):
                    out.append(f"${_validate_math(value)}$")
                    index = end + 1
                    continue
            out.append("\\$")
            index += 1
            continue
        out.append(text[index])
        index += 1
    return "".join(out)


def _asset_url(block: dict[str, Any]) -> str | None:
    for key in ("image_url", "url", "content", "image"):
        value = block.get(key)
        if not isinstance(value, str):
            continue
        value = html.unescape(value.strip())
        if value.startswith("data:image/"):
            return value
        match = re.search(r"https?://[^\s)\]\"'>]+", value)
        if match:
            return match.group(0)
    return None


def _asset_extension(data: bytes) -> str:
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return "gif"
    if data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        return "webp"
    raise GlmOcrError("asset_invalid", "GLM-OCR returned an unsupported or corrupt image asset.")


def _safe_asset_url(url: str) -> None:
    if url.startswith("data:image/"):
        return
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme == "https":
        return
    if parsed.scheme == "http" and parsed.hostname in {"127.0.0.1", "localhost", "::1"}:
        return
    raise GlmOcrError("asset_url_rejected", "An image asset did not use HTTPS or an explicit loopback URL.")


class GlmOcrClient:
    def __init__(
        self,
        api_key: str,
        *,
        endpoint: str = DEFAULT_ENDPOINT,
        model: str = DEFAULT_MODEL,
        opener: Opener = urllib.request.urlopen,
        sleeper: Callable[[float], None] | None = None,
        cancel: CancellationToken | None = None,
    ) -> None:
        if not api_key:
            raise GlmOcrError("missing_api_key", "Set GLM_OCR_API_KEY to use hosted GLM-OCR.")
        parsed = urllib.parse.urlparse(endpoint)
        if parsed.scheme != "https" and not (
            parsed.scheme == "http" and parsed.hostname in {"127.0.0.1", "localhost", "::1"}
        ):
            raise GlmOcrError("endpoint_rejected", "GLM-OCR requires HTTPS or an explicit loopback endpoint.")
        self.endpoint = endpoint
        self.model = model
        self.opener = opener
        self.sleeper = sleeper
        self.cancel = cancel
        self._auth = {"Authorization": f"Bearer {api_key}"}
        self.api_calls = 0

    def _delay(self, attempt: int, response: Any = None) -> float:
        retry_after = response.headers.get("Retry-After") if response is not None else None
        if retry_after:
            try:
                return min(max(float(retry_after), 0.0), 30.0)
            except ValueError:
                pass
        return min(0.25 * (2 ** (attempt - 1)) + random.uniform(0, 0.1), 4.0)

    def _open_once(self, request: urllib.request.Request, *, asset: bool) -> bytes:
        with self.opener(request, timeout=REQUEST_TIMEOUT_S) as response:
            status = getattr(response, "status", 200)
            try:
                body = response.read()
            except (urllib.error.URLError, TimeoutError, OSError) as error:
                # The server may already have completed the OCR job. Never
                # issue a second non-idempotent parse request merely because
                # its success response broke mid-body.
                kind = "asset_download" if asset else "provider_response"
                raise GlmOcrError(
                    kind,
                    f"{'Image asset' if asset else 'GLM-OCR success'} response was interrupted; the request was not retried ({type(error).__name__}).",
                    retryable=True,
                ) from None
        if status < 200 or status >= 300:
            raise GlmOcrError("provider_response", f"HTTP {status} from GLM-OCR.")
        return body

    def _cancellable_open_once(self, request: urllib.request.Request, *, asset: bool) -> bytes:
        if self.cancel is None:
            return self._open_once(request, asset=asset)
        result: queue.Queue[tuple[bool, Any]] = queue.Queue(maxsize=1)

        def run() -> None:
            try:
                result.put((True, self._open_once(request, asset=asset)))
            except Exception as error:  # noqa: BLE001 — returned to the protocol thread
                result.put((False, error))

        threading.Thread(target=run, daemon=True, name="glm-ocr-http").start()
        while True:
            self.cancel.check()
            try:
                ok, value = result.get(timeout=0.1)
                if ok:
                    return value
                raise value
            except queue.Empty:
                continue

    def _open(self, request: urllib.request.Request, *, asset: bool = False) -> bytes:
        last_status: int | None = None
        for attempt in range(1, MAX_ATTEMPTS + 1):
            try:
                self.api_calls += 1
                return self._cancellable_open_once(request, asset=asset)
            except urllib.error.HTTPError as error:
                last_status = error.code
                try:
                    error.read(64 * 1024)
                except Exception:
                    pass
                if error.code not in RETRYABLE_HTTP or attempt == MAX_ATTEMPTS:
                    kind = "asset_download" if asset else "provider_http"
                    raise GlmOcrError(
                        kind,
                        f"{'Image asset download' if asset else 'GLM-OCR request'} failed with HTTP {error.code}.",
                        http_status=error.code,
                        retryable=error.code in RETRYABLE_HTTP,
                    ) from None
                delay = self._delay(attempt, error)
            except (urllib.error.URLError, TimeoutError, OSError) as error:
                if attempt == MAX_ATTEMPTS:
                    kind = "asset_download" if asset else "provider_network"
                    raise GlmOcrError(
                        kind,
                        f"{'Image asset download' if asset else 'GLM-OCR request'} failed after {MAX_ATTEMPTS} network attempts ({type(error).__name__}).",
                        retryable=True,
                    ) from None
                delay = self._delay(attempt)
            if self.sleeper:
                self.sleeper(delay)
            else:
                time.sleep(delay)
        raise GlmOcrError("provider_http", f"GLM-OCR request failed ({last_status or 'network'}).")

    def parse(self, pdf_path: Path) -> dict[str, Any]:
        payload = {
            "model": self.model,
            "file": "data:application/pdf;base64," + base64.b64encode(pdf_path.read_bytes()).decode("ascii"),
            "return_crop_images": True,
            "need_layout_visualization": False,
        }
        request = urllib.request.Request(
            self.endpoint,
            data=json.dumps(payload).encode("utf-8"),
            method="POST",
            headers={
                **self._auth,
                "Content-Type": "application/json",
                "User-Agent": f"palimpsest-hpub-glm-ocr/{ADAPTER_VERSION}",
            },
        )
        body = self._open(request)
        try:
            result = json.loads(body)
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise GlmOcrError("provider_response", "GLM-OCR returned a non-JSON success response.") from None
        if not isinstance(result, dict) or result.get("error"):
            raise GlmOcrError("provider_response", "GLM-OCR returned an error inside an HTTP success response.")
        return result

    def asset(self, url: str) -> bytes:
        _safe_asset_url(url)
        if url.startswith("data:image/"):
            try:
                header, encoded = url.split(",", 1)
                data = base64.b64decode(encoded, validate=";" not in header)
            except (ValueError, TypeError):
                raise GlmOcrError("asset_invalid", "GLM-OCR returned an invalid inline image asset.") from None
        else:
            request = urllib.request.Request(url, headers={"User-Agent": "palimpsest-hpub-asset/1"})
            data = self._open(request, asset=True)
        _asset_extension(data)
        return data


def _crop_asset(pdf: Any, source_page: int, bbox: list[float] | None, dimensions: tuple[float, float]) -> bytes:
    if bbox is None:
        raise GlmOcrError("asset_invalid", "An image block has neither an asset URL nor usable crop geometry.")
    page_width, page_height = dimensions
    try:
        rendered = pdf[source_page].render(scale=2).to_pil().convert("RGB")
        width, height = rendered.size
        box = (
            max(0, int(bbox[0] / page_width * width)),
            max(0, int(bbox[1] / page_height * height)),
            min(width, math.ceil(bbox[2] / page_width * width)),
            min(height, math.ceil(bbox[3] / page_height * height)),
        )
        if box[2] <= box[0] or box[3] <= box[1]:
            raise ValueError("empty crop")
        output = io.BytesIO()
        rendered.crop(box).save(output, format="PNG")
        return output.getvalue()
    except GlmOcrError:
        raise
    except Exception:
        raise GlmOcrError("asset_invalid", "Could not crop a local image asset from the source PDF.") from None


def _checkpoint_key(
    source_hash: str,
    client: GlmOcrClient,
    start: int,
    end: int,
) -> str:
    identity = {
        "source_pdf_sha256": source_hash,
        "provider": "z.ai",
        "model": client.model,
        "adapter_version": ADAPTER_VERSION,
        "page_start": start + 1,
        "page_end": end,
        "request": {
            "endpoint": client.endpoint,
            "return_crop_images": True,
            "need_layout_visualization": False,
        },
    }
    encoded = json.dumps(identity, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()[:20]


def _normalize_chunk(
    response: dict[str, Any],
    chunk: dict[str, Any],
    reader: Any,
    page_texts: list[str],
    client: GlmOcrClient,
    assets_dir: Path,
    source_pdf: Path,
    cancel: CancellationToken,
) -> dict[str, Any]:
    layout = response.get("layout_details")
    expected = chunk["end"] - chunk["start"]
    if not isinstance(layout, list) or len(layout) != expected:
        raise GlmOcrError(
            "incomplete_response",
            f"GLM-OCR returned {len(layout) if isinstance(layout, list) else 0} page arrays for a {expected}-page chunk.",
            expected_pages=expected,
        )
    data_info = response.get("data_info") or {}
    if data_info.get("num_pages") not in (None, expected):
        raise GlmOcrError("incomplete_response", "GLM-OCR page-count metadata does not match the physical chunk.")
    info_pages = data_info.get("pages") if isinstance(data_info.get("pages"), list) else []
    assets_dir.mkdir(parents=True, exist_ok=True)
    request_id = str(response.get("request_id") or response.get("id") or "")
    pages: list[dict[str, Any]] = []
    low_coverage: list[int] = []
    local_pdf = None

    try:
        for offset, raw_blocks in enumerate(layout):
            cancel.check()
            source_index = chunk["start"] + offset
            page_number = source_index + 1
            if raw_blocks is None:
                raw_blocks = []
            if not isinstance(raw_blocks, list) or any(not isinstance(b, dict) for b in raw_blocks):
                raise GlmOcrError("provider_response", f"GLM-OCR returned malformed blocks for source page {page_number}.")
            dimensions = _page_dimensions(reader.pages[source_index])
            page_width, page_height = dimensions
            info = info_pages[offset] if offset < len(info_pages) and isinstance(info_pages[offset], dict) else {}
            prepared: list[dict[str, Any]] = []
            bbox_warnings = 0
            for block_index, raw in enumerate(raw_blocks):
                original_index = raw.get("index") if isinstance(raw.get("index"), int) else block_index
                bbox = normalize_bbox(
                    raw.get("bbox_2d"),
                    page_width,
                    page_height,
                    raw.get("width") or info.get("width"),
                    raw.get("height") or info.get("height"),
                )
                if raw.get("bbox_2d") is not None and bbox is None:
                    bbox_warnings += 1
                prepared.append({"raw": raw, "_bbox": bbox, "_index": original_index})

            markdown_parts: list[str] = []
            children: list[dict[str, Any]] = []
            assets: list[str] = []
            text_chars = 0
            for ordered_index, item in enumerate(_column_order(prepared, page_width)):
                raw = item["raw"]
                bbox = item["_bbox"]
                label = str(raw.get("label") or "text")
                block_type = {"formula": "Equation", "table": "Table", "image": "Picture"}.get(label, "Text")
                block_id = f"/page/{source_index}/{block_type}/{item['_index']}"
                if label == "image":
                    url = _asset_url(raw)
                    if url:
                        data = client.asset(url)
                    else:
                        if local_pdf is None:
                            import pypdfium2 as pdfium

                            local_pdf = pdfium.PdfDocument(str(source_pdf))
                        data = _crop_asset(local_pdf, source_index, bbox, dimensions)
                    extension = _asset_extension(data)
                    name = f"page-{page_number:06d}-image-{item['_index']:04d}.{extension}"
                    (assets_dir / name).write_bytes(data)
                    content = f"![]({name})"
                    assets.append(name)
                else:
                    content = normalize_math_and_currency(str(raw.get("content") or "")).strip()
                    text_chars += len(re.sub(r"[^A-Za-z0-9]", "", re.sub(r"<[^>]+>", "", content)))
                if content:
                    markdown_parts.append(content)
                child = {
                    "id": block_id,
                    "block_type": block_type,
                    "bbox": bbox,
                    "html": content,
                    "glm_label": label,
                    "reading_order": ordered_index,
                }
                children.append(child)

            source_chars = len(re.sub(r"[^A-Za-z0-9]", "", page_texts[source_index] or ""))
            if source_chars >= 20 and text_chars == 0:
                low_coverage.append(page_number)
            markdown = "\n\n".join(markdown_parts).strip()
            pages.append(
                {
                    "source_page": page_number,
                    "markdown": markdown,
                    "tree": {
                        "id": f"/page/{source_index}",
                        "block_type": "Page",
                        "extraction": "glm-ocr",
                        "bbox": [0, 0, page_width, page_height],
                        "children": children,
                    },
                    "request_id": request_id,
                    "block_count": len(children),
                    "asset_count": len(assets),
                    "assets": assets,
                    "bbox_warnings": bbox_warnings,
                }
            )
    finally:
        if local_pdf is not None:
            local_pdf.close()

    if low_coverage:
        raise GlmOcrError("low_coverage", "GLM-OCR returned no text for source pages with a text layer.", pages=low_coverage)
    if expected and not any(page["markdown"] for page in pages) and any(
        len(re.sub(r"[^A-Za-z0-9]", "", page_texts[index] or "")) >= 20
        for index in range(chunk["start"], chunk["end"])
    ):
        raise GlmOcrError("low_coverage", "GLM-OCR returned an empty chunk for a text-bearing source range.")
    return {
        "source_page_start": chunk["start"] + 1,
        "source_page_end": chunk["end"],
        "request_id": request_id,
        "usage": response.get("usage") if isinstance(response.get("usage"), dict) else {},
        "pages": pages,
    }


def glm_ocr_extract(
    pdf_path: str,
    page_texts: list[str],
    cache_dir: Path,
    *,
    cancel_file: Path | None = None,
    progress: Progress | None = None,
    opener: Opener = urllib.request.urlopen,
) -> tuple[str, dict, dict[str, bytes], dict[int, str], dict[str, Any]]:
    """Extract all pages and return the same seams as the Marker adapter."""
    from pypdf import PdfReader

    progress = progress or (lambda message: None)
    cancel = CancellationToken(cancel_file)
    cancel.check()
    source = Path(pdf_path)
    reader = PdfReader(str(source))
    if len(reader.pages) != len(page_texts):
        raise GlmOcrError("invalid_pdf", "The source PDF page count changed during extraction.")
    client = GlmOcrClient(
        os.environ.get("GLM_OCR_API_KEY", ""),
        endpoint=os.environ.get("GLM_OCR_ENDPOINT", DEFAULT_ENDPOINT),
        model=os.environ.get("GLM_OCR_MODEL", DEFAULT_MODEL),
        opener=opener,
        sleeper=cancel.sleep,
        cancel=cancel,
    )
    source_hash = _sha256(source)
    root = cache_dir / "glm-ocr" / source_hash[:16]
    chunks = physical_pdf_chunks(source, root / "chunks")
    all_pages: list[dict[str, Any]] = []
    chunk_reports: list[dict[str, Any]] = []
    images: dict[str, bytes] = {}

    for number, chunk in enumerate(chunks, start=1):
        cancel.check()
        start, end = chunk["start"], chunk["end"]
        key = _checkpoint_key(source_hash, client, start, end)
        checkpoint = root / f"pages-{start + 1:06d}-{end:06d}-{key}"
        complete_path = checkpoint / "complete.json"
        resumed = complete_path.is_file()
        if resumed:
            try:
                normalized = json.loads(complete_path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                raise GlmOcrError("checkpoint_invalid", "A GLM-OCR checkpoint is unreadable; remove the .work/glm-ocr cache and retry.") from None
            progress(f"glm-ocr chunk {number}/{len(chunks)}: resumed source pages {start + 1}-{end}")
        else:
            progress(f"glm-ocr chunk {number}/{len(chunks)}: recognizing source pages {start + 1}-{end}")
            response = client.parse(chunk["path"])
            _atomic_json(checkpoint / "response.json", response)
            normalized = _normalize_chunk(
                response,
                chunk,
                reader,
                page_texts,
                client,
                checkpoint / "assets",
                source,
                cancel,
            )
            cancel.check()
            _atomic_json(complete_path, normalized)
        for page in normalized["pages"]:
            for name in page["assets"]:
                asset_path = checkpoint / "assets" / name
                if not asset_path.is_file():
                    raise GlmOcrError("checkpoint_invalid", "A GLM-OCR checkpoint is missing a local image asset.")
                images[name] = asset_path.read_bytes()
        all_pages.extend(normalized["pages"])
        chunk_reports.append(
            {
                "page_start": start + 1,
                "page_end": end,
                "size_bytes": chunk["size_bytes"],
                "checkpoint_key": key,
                "request_id": normalized.get("request_id", ""),
                "usage": normalized.get("usage", {}),
                "resumed": resumed,
            }
        )

    cancel.check()
    all_pages.sort(key=lambda page: page["source_page"])
    for page in all_pages:
        page["tree"]["extraction"] = "glm-ocr"
    expected_pages = list(range(1, len(reader.pages) + 1))
    if [page["source_page"] for page in all_pages] != expected_pages:
        raise GlmOcrError("incomplete_response", "Physical chunk offsets did not reconstruct every source page exactly once.")
    splice_parts = {page["source_page"] - 1: page["markdown"] for page in all_pages}
    md_text = "\n\n".join(page["markdown"] for page in all_pages if page["markdown"])
    tree = {"children": [page["tree"] for page in all_pages], "body_font_size": 10.0}
    report = {
        "provider": "Z.ai",
        "model": client.model,
        "adapter": "glm-ocr",
        "adapter_version": ADAPTER_VERSION,
        "source_pdf_sha256": source_hash,
        "chunk_limits": {"max_pages": MAX_CHUNK_PAGES, "max_bytes": MAX_CHUNK_BYTES},
        "chunks": chunk_reports,
        "pages": [
            {key: value for key, value in page.items() if key not in {"markdown", "tree", "assets"}}
            for page in all_pages
        ],
        "asset_count": len(images),
        "api_calls": client.api_calls,
        "resumed_chunks": sum(1 for chunk in chunk_reports if chunk["resumed"]),
    }
    return md_text, tree, images, splice_parts, report
