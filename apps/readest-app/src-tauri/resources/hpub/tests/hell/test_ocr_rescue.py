#!/usr/bin/env python3
"""T3.1 unit test (Ruling 3, receipt R4): OCR rescue for no-text pages.
Pages with no usable text layer render via pypdfium2 (already in the venv)
and recognize via surya's OCR backend (llama-server). This test stubs the
recognizer (no llama-server needed) and pins the contract:

  - served pages come back with text + per-page confidence, provenance 'ocr'
    flows through splice_witnesses;
  - LOW-confidence pages escalate to the VLM lane (never ship as 'ocr');
  - blank pages (OCR finds nothing) are recorded excluded, not served;
  - a recognize call that hangs past the batch timeout retries once on a
    fresh manager, then the batch escalates — wall time bounded (I1);
  - a machine WITHOUT llama-server rejects loudly, naming the install hint
    (K4/P22) — never a silent degradation.

Run:  python -m unittest test_ocr_rescue -v   (from this directory)
"""
from __future__ import annotations

import contextlib
import io
import json
import sys
import time
import types
import unittest
from pathlib import Path

_HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(_HERE.parents[1]))  # resources/hpub — make_hpub importable

import make_hpub  # noqa: E402

SCANNED_PDF = _HERE / "corpus" / "scanned-4p" / "case.pdf"
HANG_S = 30.0
TIMEOUT_S = 0.3


def _page(blocks):
    """Minimal PageOCRResult stand-in."""
    return types.SimpleNamespace(blocks=blocks)


def _block(html: str, confidence: float):
    return types.SimpleNamespace(
        html=html, confidence=confidence, skipped=False, error=False
    )


class _RecordingRecognize:
    """Answers every image with the same block; records call count."""

    def __init__(self, block=None):
        self.block = block or _block("<p>quill warp quotient prudence talisman</p>", 0.9)
        self.calls = 0
        self.images_seen = []

    def __call__(self, images, manager):
        self.calls += 1
        self.images_seen.append(len(images))
        return [_page([self.block]) for _ in images]


class _HangThenAnswer:
    """First call hangs (wedged); the fresh-connection retry answers."""

    def __init__(self):
        self.calls = 0

    def __call__(self, images, manager):
        self.calls += 1
        if self.calls == 1:
            time.sleep(HANG_S)
            raise AssertionError("wedged first attempt returned")
        return [_page([_block("<p>recovered text quorum anchor</p>", 0.8)]) for _ in images]


class _HangForever:
    def __init__(self):
        self.calls = 0

    def __call__(self, images, manager):
        self.calls += 1
        time.sleep(HANG_S)
        raise AssertionError("wedged call returned")


class TestOcrRescue(unittest.TestCase):
    def test_served_pages_carry_text_and_confidence(self):
        rec = _RecordingRecognize()
        served, escalate, excluded = make_hpub.ocr_rescue_pages(
            str(SCANNED_PDF), [0, 1, 2, 3],
            recognize=rec, batch_pages=2, timeout_s=5.0,
        )
        self.assertEqual(set(served), {0, 1, 2, 3})
        for v in served.values():
            self.assertIn("quill warp quotient", v["text"])
            self.assertAlmostEqual(v["confidence"], 0.9, places=3)
        self.assertEqual(escalate, set())
        self.assertEqual(excluded, set())
        # pypdfium2 really rendered 4 page images, batched 2 + 2
        self.assertEqual(rec.images_seen, [2, 2])

    def test_low_confidence_escalates_to_vlm(self):
        rec = _RecordingRecognize(_block("<p>garbage faint render</p>", 0.2))
        served, escalate, excluded = make_hpub.ocr_rescue_pages(
            str(SCANNED_PDF), [0, 3], recognize=rec, batch_pages=8, timeout_s=5.0
        )
        self.assertEqual(served, {})
        self.assertEqual(escalate, {0, 3})
        self.assertEqual(excluded, set())

    def test_blank_page_recorded_excluded(self):
        rec = _RecordingRecognize(_block("", 1.0))  # no text blocks -> blank
        served, escalate, excluded = make_hpub.ocr_rescue_pages(
            str(SCANNED_PDF), [1], recognize=rec, batch_pages=8, timeout_s=5.0
        )
        self.assertEqual(served, {})
        self.assertEqual(escalate, set())
        self.assertEqual(excluded, {1})

    def test_hanging_recognize_retries_fresh_then_escalates_bounded(self):
        stub = _HangForever()
        t0 = time.monotonic()
        served, escalate, excluded = make_hpub.ocr_rescue_pages(
            str(SCANNED_PDF), [0, 1], recognize=stub,
            batch_pages=2, timeout_s=TIMEOUT_S,
        )
        wall = time.monotonic() - t0
        self.assertLess(wall, 5.0, f"OCR degrade path took {wall:.1f}s — unbounded")
        self.assertEqual(stub.calls, 2)  # original + fresh-connection retry
        self.assertEqual(escalate, {0, 1})  # VLM lane owns them now
        self.assertEqual(served, {})
        self.assertEqual(excluded, set())

    def test_hanging_recognize_recovers_on_retry(self):
        stub = _HangThenAnswer()
        served, escalate, _excluded = make_hpub.ocr_rescue_pages(
            str(SCANNED_PDF), [0, 1], recognize=stub,
            batch_pages=2, timeout_s=TIMEOUT_S,
        )
        self.assertEqual(stub.calls, 2)
        self.assertEqual(set(served), {0, 1})
        self.assertEqual(escalate, set())

    def test_missing_llama_server_rejects_loudly_with_hint(self):
        real = make_hpub._llama_server_binary
        make_hpub._llama_server_binary = lambda: None
        try:
            buf = io.StringIO()
            with contextlib.redirect_stdout(buf):
                with self.assertRaises(SystemExit) as cm:
                    make_hpub.require_ocr_backend()
            self.assertEqual(cm.exception.code, 2)
            result = json.loads(buf.getvalue().strip().splitlines()[-1])
            self.assertEqual(result["status"], "rejected")
            self.assertIn("brew install llama.cpp", result["detail"])
        finally:
            make_hpub._llama_server_binary = real


class TestWitnessProvenance(unittest.TestCase):
    def test_splice_witnesses_routes_ocr_pages(self):
        ocr = {1: "ocr text for page two"}
        texts, src = make_hpub.splice_witnesses(
            3, ["t0", "t1", "t2"], {}, "pdftext", ocr_parts=ocr
        )
        self.assertEqual(src, ["pdftext", "ocr", "pdftext"])
        self.assertEqual(texts[1], "ocr text for page two")
        # VLM still wins over ocr if a page somehow has both
        texts, src = make_hpub.splice_witnesses(
            3, ["t0", "t1", "t2"], {1: "vlm md"}, "pdftext", ocr_parts=ocr
        )
        self.assertEqual(src[1], "vlm")

    def test_excluded_and_degraded_marks_are_visible(self):
        manifests = [
            {
                "alignment": [
                    {"page": 1, "method": "anchored", "confidence": 0.95, "page_class": "prose"},
                    {"page": 2, "method": "anchored", "confidence": 0.97, "page_class": "prose"},
                    {"page": 3, "method": "interpolated", "confidence": 0.4, "page_class": "prose"},
                ]
            }
        ]
        make_hpub._mark_excluded_and_degraded(manifests, excluded={0}, degraded={1, 2})
        al = manifests[0]["alignment"]
        # excluded page: classed visual with a visible record (T3.2, I5)
        self.assertEqual(al[0]["page_class"], "visual")
        self.assertTrue(al[0]["low_text_excluded"])
        # degraded anchor: visible record + capped confidence
        self.assertTrue(al[1]["vlm_degraded"])
        self.assertEqual(al[1]["confidence"], 0.5)
        # interpolated page keeps the exact interpolation invariant untouched
        self.assertTrue(al[2]["vlm_degraded"])
        self.assertEqual(al[2]["confidence"], 0.4)


if __name__ == "__main__":
    unittest.main()
