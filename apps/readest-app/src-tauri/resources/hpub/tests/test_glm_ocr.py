#!/usr/bin/env python3
"""Offline contract tests for the selectable hosted GLM-OCR HPUB lane."""
from __future__ import annotations

import base64
import io
import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
import urllib.error
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

from pypdf import PdfReader, PdfWriter

HERE = Path(__file__).resolve().parent
HPUB = HERE.parent
sys.path.insert(0, str(HPUB))

import glm_ocr  # noqa: E402
import make_hpub  # noqa: E402

PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
)


def write_pdf(path: Path, pages: int) -> None:
    writer = PdfWriter()
    for _ in range(pages):
        writer.add_blank_page(width=600, height=800)
    with path.open("wb") as target:
        writer.write(target)


class FakeResponse:
    def __init__(self, value, status: int = 200) -> None:
        self.status = status
        self.body = value if isinstance(value, bytes) else json.dumps(value).encode()
        self.headers = {}

    def read(self, *args) -> bytes:
        return self.body

    def __enter__(self):
        return self

    def __exit__(self, *args) -> None:
        return None


class FakeProvider:
    def __init__(self, image: bool = False) -> None:
        self.calls = 0
        self.page_counts = []
        self.pdf_sizes = []
        self.image = image

    def __call__(self, request, timeout):
        self.calls += 1
        payload = json.loads(request.data)
        encoded = payload["file"].split(",", 1)[1]
        pdf_bytes = base64.b64decode(encoded)
        reader = PdfReader(io.BytesIO(pdf_bytes))
        self.page_counts.append(len(reader.pages))
        self.pdf_sizes.append(len(pdf_bytes))
        pages = []
        for page in range(len(reader.pages)):
            blocks = [
                {
                    "bbox_2d": [50, 50, 550, 150],
                    "width": 600,
                    "height": 800,
                    "index": 0,
                    "label": "text",
                    "content": f"Provider witness text with enough words for page {page + 1}.",
                }
            ]
            if self.image:
                blocks.append(
                    {
                        "bbox_2d": [100, 200, 200, 300],
                        "width": 600,
                        "height": 800,
                        "index": 1,
                        "label": "image",
                        "content": "data:image/png;base64," + base64.b64encode(PNG).decode(),
                    }
                )
            pages.append(blocks)
        return FakeResponse(
            {
                "id": f"request-{self.calls}",
                "data_info": {
                    "num_pages": len(reader.pages),
                    "pages": [{"width": 600, "height": 800} for _ in reader.pages],
                },
                "layout_details": pages,
                "usage": {"total_tokens": 10},
            }
        )


class GlmOcrContractTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.env = mock.patch.dict(os.environ, {"GLM_OCR_API_KEY": "test-only-no-secret"})
        self.env.start()

    def tearDown(self) -> None:
        self.env.stop()
        self.temp.cleanup()

    def test_physical_chunks_are_real_pdfs_with_page_and_byte_caps(self) -> None:
        source = self.root / "book.pdf"
        write_pdf(source, 65)
        chunks = glm_ocr.physical_pdf_chunks(source, self.root / "chunks", max_bytes=3000)
        self.assertGreater(len(chunks), 3)  # force recursive byte splitting as well as 30-page splitting
        self.assertEqual(chunks[0]["start"], 0)
        self.assertEqual(chunks[-1]["end"], 65)
        self.assertEqual(sum(c["end"] - c["start"] for c in chunks), 65)
        for chunk in chunks:
            self.assertLessEqual(chunk["end"] - chunk["start"], 30)
            self.assertLessEqual(chunk["size_bytes"], 3000)
            self.assertEqual(len(PdfReader(str(chunk["path"])).pages), chunk["end"] - chunk["start"])

    def test_single_oversized_page_is_structured_error(self) -> None:
        source = self.root / "book.pdf"
        write_pdf(source, 2)
        with self.assertRaises(glm_ocr.GlmOcrError) as caught:
            glm_ocr.physical_pdf_chunks(source, self.root / "chunks", max_bytes=100)
        self.assertEqual(caught.exception.result["reason"], "chunk_too_large")

    def test_offsets_checkpoints_resume_and_local_assets(self) -> None:
        source = self.root / "book.pdf"
        write_pdf(source, 31)
        texts = ["Provider witness text with enough words for the page."] * 31
        provider = FakeProvider(image=True)
        md, tree, images, parts, report = glm_ocr.glm_ocr_extract(
            str(source), texts, self.root / "work", opener=provider
        )
        self.assertEqual(provider.page_counts, [30, 1])
        self.assertTrue(all(size <= glm_ocr.MAX_CHUNK_BYTES for size in provider.pdf_sizes))
        self.assertEqual(len(tree["children"]), 31)
        self.assertEqual([p["source_page"] for p in report["pages"]], list(range(1, 32)))
        self.assertEqual(len(images), 31)
        self.assertIn("![](page-000001-image-0001.png)", md)
        self.assertEqual(
            parts[30],
            "\n\n".join(child["html"] for child in tree["children"][30]["children"] if child["html"]),
        )

        def unexpected_network(*args, **kwargs):
            raise AssertionError("resumed checkpoints must not repeat provider calls")

        _, _, resumed_images, _, resumed = glm_ocr.glm_ocr_extract(
            str(source), texts, self.root / "work", opener=unexpected_network
        )
        self.assertEqual(resumed["resumed_chunks"], 2)
        self.assertEqual(resumed_images.keys(), images.keys())
        self.assertTrue(all(chunk["resumed"] for chunk in resumed["chunks"]))

    def test_cancel_before_upload_leaves_no_provider_call(self) -> None:
        source = self.root / "book.pdf"
        write_pdf(source, 1)
        cancel = self.root / "cancel"
        cancel.write_text("cancel")
        provider = FakeProvider()
        with self.assertRaises(glm_ocr.GlmOcrCancelled) as caught:
            glm_ocr.glm_ocr_extract(
                str(source), ["text"], self.root / "work", cancel_file=cancel, opener=provider
            )
        self.assertEqual(provider.calls, 0)
        self.assertEqual(caught.exception.result["reason"], "cancelled")
        self.assertEqual(caught.exception.exit_code, 5)

    def test_cancel_interrupts_inflight_wait_without_retry(self) -> None:
        source = self.root / "one.pdf"
        write_pdf(source, 1)
        cancel_path = self.root / "cancel"
        started = threading.Event()
        release = threading.Event()
        calls = []

        def blocked(*args, **kwargs):
            calls.append(1)
            started.set()
            release.wait(2)
            return FakeResponse({"layout_details": [[]], "data_info": {"num_pages": 1}})

        token = glm_ocr.CancellationToken(cancel_path)
        client = glm_ocr.GlmOcrClient(
            "test-only-no-secret",
            endpoint="https://example.invalid/layout",
            opener=blocked,
            sleeper=token.sleep,
            cancel=token,
        )
        timer = threading.Timer(0.05, lambda: (started.wait(1), cancel_path.write_text("cancel")))
        timer.start()
        try:
            with self.assertRaises(glm_ocr.GlmOcrCancelled):
                client.parse(source)
        finally:
            release.set()
            timer.cancel()
            timer.join()
        self.assertEqual(len(calls), 1)

    def test_bounded_retries_only_for_transient_http(self) -> None:
        source = self.root / "one.pdf"
        write_pdf(source, 1)
        error = urllib.error.HTTPError("https://example.invalid", 429, "busy", {}, io.BytesIO(b"secret"))
        response = FakeResponse({"layout_details": [[]], "data_info": {"num_pages": 1}})
        calls = iter([error, response])
        seen = []
        def transient(*args, **kwargs):
            seen.append(1)
            item = next(calls)
            if isinstance(item, Exception):
                raise item
            return item

        client = glm_ocr.GlmOcrClient(
            "test-only-no-secret",
            endpoint="https://example.invalid/layout",
            opener=transient,
            sleeper=lambda _: None,
        )
        self.assertEqual(client.parse(source)["data_info"]["num_pages"], 1)
        self.assertEqual(len(seen), 2)

        bad = urllib.error.HTTPError("https://example.invalid", 400, "bad", {}, io.BytesIO(b"secret"))
        client = glm_ocr.GlmOcrClient(
            "test-only-no-secret",
            endpoint="https://example.invalid/layout",
            opener=lambda *args, **kwargs: (_ for _ in ()).throw(bad),
            sleeper=lambda _: None,
        )
        with self.assertRaises(glm_ocr.GlmOcrError) as caught:
            client.parse(source)
        self.assertEqual(caught.exception.result["http_status"], 400)
        self.assertFalse(caught.exception.result["retryable"])
        self.assertNotIn("secret", caught.exception.result["detail"])

    def test_http_200_malformed_response_is_not_retried(self) -> None:
        source = self.root / "one.pdf"
        write_pdf(source, 1)
        calls = []
        client = glm_ocr.GlmOcrClient(
            "test-only-no-secret",
            endpoint="https://example.invalid/layout",
            opener=lambda *args, **kwargs: calls.append(1) or FakeResponse(b"not-json"),
            sleeper=lambda _: None,
        )
        with self.assertRaises(glm_ocr.GlmOcrError) as caught:
            client.parse(source)
        self.assertEqual(len(calls), 1)
        self.assertEqual(caught.exception.result["reason"], "provider_response")

    def test_bbox_normalization_pixel_normalized_and_malformed(self) -> None:
        self.assertEqual(glm_ocr.normalize_bbox([60, 80, 300, 400], 600, 800, 600, 800), [60, 80, 300, 400])
        self.assertEqual(glm_ocr.normalize_bbox([0.1, 0.1, 0.5, 0.5], 600, 800), [60, 80, 300, 400])
        self.assertEqual(glm_ocr.normalize_bbox([100, 100, 900, 900], 600, 800, 600, 800), [60, 80, 540, 720])
        self.assertIsNone(glm_ocr.normalize_bbox([float("nan"), 0, 2, 2], 600, 800))
        self.assertIsNone(glm_ocr.normalize_bbox([-1, 0, 2, 2], 600, 800))

    def test_blank_glm_pages_are_visual_without_changing_marker(self) -> None:
        tree = {"children": [
            {"extraction": "glm-ocr", "bbox": [0, 0, 600, 800], "children": []},
            {"bbox": [0, 0, 600, 800], "children": []},
        ]}
        self.assertEqual(make_hpub.classify_pages(tree), {1: "visual", 2: "prose"})

    def test_column_order_currency_ampersands_and_math(self) -> None:
        blocks = [
            {"raw": {"label": "text", "content": "Header", "index": 0}, "_bbox": [20, 0, 580, 30], "_index": 0},
            {"raw": {"label": "text", "content": "Left one", "index": 1}, "_bbox": [20, 100, 270, 140], "_index": 1},
            {"raw": {"label": "text", "content": "Right one", "index": 2}, "_bbox": [330, 105, 580, 145], "_index": 2},
            {"raw": {"label": "text", "content": "Left two", "index": 3}, "_bbox": [20, 200, 270, 240], "_index": 3},
            {"raw": {"label": "text", "content": "Right two", "index": 4}, "_bbox": [330, 205, 580, 245], "_index": 4},
        ]
        ordered = glm_ocr._column_order(blocks, 600)
        self.assertEqual([b["raw"]["content"] for b in ordered], ["Header", "Left one", "Left two", "Right one", "Right two"])
        normalized = glm_ocr.normalize_math_and_currency(
            "Price $100 to $110; math $x+2$; display $$y={1}$$; literal $$S&P$$"
        )
        self.assertIn(r"\$100 to \$110", normalized)
        self.assertIn("$x+2$", normalized)
        self.assertIn("$$y={1}$$", normalized)
        self.assertIn(r"$$S\&P$$", normalized)
        prose = (
            "Costs $10 and $15; choose medium-quality lemons (m), which imply a cost of $15 "
            "and revenue of $25. We have 10 $7 $5, while $130+ $65 = $195 is arithmetic currency."
        )
        cleaned = glm_ocr.normalize_math_and_currency(prose)
        self.assertNotRegex(cleaned, r"(?<!\\)\$")
        self.assertEqual(
            glm_ocr.normalize_math_and_currency("Math $2 + 2$ and $x-y$ stays."),
            "Math $2 + 2$ and $x-y$ stays.",
        )
        with self.assertRaises(glm_ocr.GlmOcrError):
            glm_ocr.normalize_math_and_currency("$$x={1$$")

    def test_interrupted_success_body_is_not_retried(self) -> None:
        source = self.root / "one.pdf"
        write_pdf(source, 1)
        calls = []

        class BrokenResponse(FakeResponse):
            def read(self, *args):
                raise urllib.error.URLError("connection lost after headers")

        client = glm_ocr.GlmOcrClient(
            "test-only-no-secret",
            endpoint="https://example.invalid/layout",
            opener=lambda *args, **kwargs: calls.append(1) or BrokenResponse(b""),
            sleeper=lambda _: None,
        )
        with self.assertRaises(glm_ocr.GlmOcrError) as caught:
            client.parse(source)
        self.assertEqual(len(calls), 1)
        self.assertEqual(caught.exception.result["reason"], "provider_response")
        self.assertIn("not retried", caught.exception.result["detail"])

    def test_incomplete_page_arrays_are_rejected(self) -> None:
        source = self.root / "one.pdf"
        write_pdf(source, 1)
        provider = FakeProvider()
        original = provider.__call__

        def truncated(request, timeout):
            response = original(request, timeout)
            value = json.loads(response.body)
            value["layout_details"] = []
            return FakeResponse(value)

        with self.assertRaises(glm_ocr.GlmOcrError) as caught:
            glm_ocr.glm_ocr_extract(str(source), ["source text"], self.root / "work", opener=truncated)
        self.assertEqual(caught.exception.result["reason"], "incomplete_response")

    def test_atomic_directory_and_hpub_publication(self) -> None:
        out = self.root / "book"
        out.mkdir()
        (out / "manifest.json").write_text("old")
        manifest = {"format": "hpub/0.1", "alignment": []}
        make_hpub.publish_glm_directory(out, "new text", manifest, {"one.png": PNG})
        self.assertEqual((out / "content.md").read_text(), "new text")
        self.assertEqual((out / "assets" / "one.png").read_bytes(), PNG)
        self.assertFalse(list(out.glob(".glm-publish-*")))

        source = self.root / "one.pdf"
        write_pdf(source, 1)
        hpub = self.root / "book.hpub"
        hpub.write_bytes(b"old archive")
        make_hpub.publish_glm_hpub(hpub, source, "new text", manifest, {"one.png": PNG})
        with zipfile.ZipFile(hpub) as archive:
            self.assertEqual(archive.read("content.md"), b"new text")
            self.assertEqual(archive.read("assets/one.png"), PNG)
        self.assertFalse(list(self.root.glob("*.tmp")))

    def test_interrupted_publish_never_advertises_partial_artifacts(self) -> None:
        out = self.root / "book"
        out.mkdir()
        (out / "manifest.json").write_text("old")
        with mock.patch("make_hpub.os.replace", side_effect=OSError("simulated commit failure")):
            with self.assertRaises(OSError):
                make_hpub.publish_glm_directory(out, "new", {"format": "hpub/0.1"}, {"one.png": PNG})
        self.assertFalse((out / "manifest.json").exists())
        self.assertFalse(list(out.glob(".glm-publish-*")))

        source = self.root / "one.pdf"
        write_pdf(source, 1)
        hpub = self.root / "book.hpub"
        hpub.write_bytes(b"previous complete archive")
        with mock.patch("make_hpub.os.replace", side_effect=OSError("simulated commit failure")):
            with self.assertRaises(OSError):
                make_hpub.publish_glm_hpub(hpub, source, "new", {}, {})
        self.assertEqual(hpub.read_bytes(), b"previous complete archive")
        self.assertFalse(list(self.root.glob("*.tmp")))

    def test_loopback_provider_reuses_gates_alignment_and_hpub_packaging(self) -> None:
        text = (
            "A complete provider witness paragraph with enough deterministic words "
            "to exercise alignment containment quality gates and atomic packaging."
        )
        requests = []

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                length = int(self.headers["Content-Length"])
                payload = json.loads(self.rfile.read(length))
                requests.append(payload)
                response = {
                    "id": "loopback-contract",
                    "data_info": {"num_pages": 1, "pages": [{"width": 600, "height": 800}]},
                    "layout_details": [[{
                        "bbox_2d": [40, 40, 560, 180],
                        "width": 600,
                        "height": 800,
                        "index": 0,
                        "label": "text",
                        "content": text,
                    }]],
                }
                body = json.dumps(response).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *args):
                return None

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        source = self.root / "one.pdf"
        output = self.root / "contract.hpub"
        write_pdf(source, 1)
        try:
            env = os.environ.copy()
            env.update({
                "GLM_OCR_API_KEY": "loopback-test-only",
                "GLM_OCR_ENDPOINT": f"http://127.0.0.1:{server.server_port}/layout",
            })
            proc = subprocess.run(
                [
                    sys.executable,
                    str(HPUB / "make_hpub.py"),
                    str(source),
                    "--out-hpub",
                    str(output),
                    "--workdir",
                    str(self.root / "live-work"),
                    "--extractor",
                    "glm-ocr",
                ],
                capture_output=True,
                text=True,
                cwd=HPUB,
                env=env,
                timeout=60,
            )
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)
        self.assertEqual(proc.returncode, 0, proc.stderr + proc.stdout)
        self.assertEqual(len(requests), 1)
        self.assertEqual(requests[0]["model"], "glm-ocr")
        with zipfile.ZipFile(output) as archive:
            manifest = json.loads(archive.read("manifest.json"))
            content = archive.read("content.md").decode()
        self.assertEqual(manifest["page_count"], 1)
        self.assertEqual(manifest["alignment"][0]["witness"], "glm-ocr")
        self.assertEqual(manifest["spans"][0]["provider_request_id"], "loopback-contract")
        self.assertEqual(manifest["extraction"]["adapter_version"], glm_ocr.ADAPTER_VERSION)
        self.assertIn(text, content)
        report = json.loads(output.with_suffix(".report.json").read_text(encoding="utf-8"))
        self.assertNotIn("loopback-test-only", json.dumps(report))

    def test_cli_default_and_structured_cancel(self) -> None:
        help_result = subprocess.run(
            [sys.executable, str(HPUB / "make_hpub.py"), "--help"],
            check=True,
            capture_output=True,
            text=True,
        )
        self.assertIn("default: marker", help_result.stdout)
        source = self.root / "one.pdf"
        write_pdf(source, 1)
        cancel = self.root / "cancel"
        cancel.write_text("cancel")
        proc = subprocess.run(
            [
                sys.executable,
                str(HPUB / "make_hpub.py"),
                str(source),
                "--out-dir",
                str(self.root / "out"),
                "--extractor",
                "glm-ocr",
                "--cancel-file",
                str(cancel),
            ],
            capture_output=True,
            text=True,
            cwd=HPUB,
        )
        self.assertEqual(proc.returncode, 5)
        result = json.loads(proc.stdout.strip().splitlines()[-1])
        self.assertEqual(result["status"], "error")
        self.assertEqual(result["reason"], "cancelled")
        self.assertEqual(result["stage"], "glm-ocr")


if __name__ == "__main__":
    unittest.main()
