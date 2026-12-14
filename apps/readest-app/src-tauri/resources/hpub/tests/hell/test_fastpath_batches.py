#!/usr/bin/env python3
"""T2.5 unit test (Ruling 3, receipt D1): the fastpath lane's flagged-page
marker call is the P20 wedge site — one monolithic black-box call with no
client-side request timeout (the 800-page Goodfellow book wedged twice at
~17 min, 0% CPU, log frozen). This test pins the fix: flagged pages run in
bounded batches under a per-batch watchdog, a hanging batch retries once on
a fresh connection, and a batch that fails twice DEGRADES (its pages fall
back with a visible record — never a silent loss, I1/I2/I5).

The marker backend is stubbed (no marker, no llama-server, stdlib only):
  - hangs past the batch timeout on every call -> every batch degrades,
    wall time stays bounded (a hang can never stretch the run);
  - hangs once, then answers on the fresh connection -> the retry recovers
    and the batch's pages report as VLM-served;
  - dies loud (raises) -> same bounded degrade path.

Run:  python -m unittest test_fastpath_batches -v   (from this directory)
"""
from __future__ import annotations

import sys
import time
import unittest
from pathlib import Path

_HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(_HERE.parents[1]))  # resources/hpub — make_hpub importable

import make_hpub  # noqa: E402

# Batch knobs shrunk for the test: a "hang" sleeps 30 s, the watchdog fires
# at 0.3 s, so a full degrade path costs ~0.6 s per batch — never 30 s.
HANG_S = 30.0
TIMEOUT_S = 0.3


def _tree_for(batch: list[int]) -> dict:
    """Minimal marker-tree stub: one child per page, marker id convention."""
    return {
        "children": [{"id": f"/page/{i}/Equation/1"} for i in batch],
        "body_font_size": 10.0,
    }


class _HangForever:
    """The D1 wedge signature: the call never returns."""

    def __init__(self) -> None:
        self.calls = 0

    def __call__(self, batch: list[int]):
        self.calls += 1
        time.sleep(HANG_S)
        raise AssertionError("the wedged call returned — the watchdog failed to fire")


class _HangThenAnswer:
    """First attempt per process hangs (wedged connection); every later call
    (the fresh-connection retry) answers immediately."""

    def __init__(self) -> None:
        self.calls = 0

    def __call__(self, batch: list[int]):
        self.calls += 1
        if self.calls == 1:
            time.sleep(HANG_S)
            raise AssertionError("wedged first attempt returned")
        return f"md-for-{batch[0]}", _tree_for(batch), {}


class _DieLoud:
    """Marker dies loud (exception, not a hang) — same bounded degrade path."""

    def __init__(self) -> None:
        self.calls = 0

    def __call__(self, batch: list[int]):
        self.calls += 1
        raise RuntimeError("marker process died")


class TestWatchdog(unittest.TestCase):
    def test_result_passes_through(self):
        box = make_hpub._call_with_watchdog(lambda: ("ok", 1), 5.0, "t")
        self.assertEqual(box, ("ok", 1))

    def test_timeout_raises_batch_timeout(self):
        with self.assertRaises(make_hpub._BatchTimeout):
            make_hpub._call_with_watchdog(lambda: time.sleep(HANG_S), TIMEOUT_S, "t")


class TestFastpathBatches(unittest.TestCase):
    def test_hanging_backend_degrades_every_batch_bounded_wall(self):
        stub = _HangForever()
        t0 = time.monotonic()
        md, tree, images, vlm, degraded = make_hpub.marker_extract_flagged_batched(
            "dummy.pdf", [0, 1, 2, 3, 4, 5], None,
            extract_one=stub, batch_pages=2, timeout_s=TIMEOUT_S,
        )
        wall = time.monotonic() - t0
        # 3 batches x 2 attempts x 0.3 s watchdog ≈ 1.8 s — the 30 s hangs
        # must NOT stretch the run (I1: bounded time or loud death).
        self.assertLess(wall, 6.0, f"degrade path took {wall:.1f}s — unbounded")
        # every batch was tried exactly twice (original + fresh connection)
        self.assertEqual(stub.calls, 6)
        # every page degraded, none silently VLM-served
        self.assertEqual(degraded, {0, 1, 2, 3, 4, 5})
        self.assertEqual(vlm, set())
        self.assertEqual(md, "")
        self.assertEqual(tree["children"], [])
        self.assertEqual(images, {})

    def test_fresh_connection_retry_recovers(self):
        stub = _HangThenAnswer()
        t0 = time.monotonic()
        md, tree, _images, vlm, degraded = make_hpub.marker_extract_flagged_batched(
            "dummy.pdf", [1, 2, 3, 4], None,
            extract_one=stub, batch_pages=2, timeout_s=TIMEOUT_S,
        )
        wall = time.monotonic() - t0
        self.assertLess(wall, 6.0, f"retry path took {wall:.1f}s — unbounded")
        self.assertEqual(stub.calls, 3)  # batch 1 twice, batch 2 once
        self.assertEqual(degraded, set())
        self.assertEqual(vlm, {1, 2, 3, 4})  # marker ids are 0-based page idx
        self.assertEqual(md, "md-for-1\n\nmd-for-3")
        self.assertEqual(len(tree["children"]), 4)

    def test_loud_marker_death_retries_then_degrades(self):
        stub = _DieLoud()
        _md, _tree, _img, vlm, degraded = make_hpub.marker_extract_flagged_batched(
            "dummy.pdf", [7, 8], None,
            extract_one=stub, batch_pages=2, timeout_s=TIMEOUT_S,
        )
        self.assertEqual(stub.calls, 2)  # original + one fresh-connection retry
        self.assertEqual(degraded, {7, 8})
        self.assertEqual(vlm, set())

    def test_single_batch_success_merges_parts(self):
        stub = lambda batch: (f"md-{batch[0]}", _tree_for(batch), {"i.png": b"x"})
        md, tree, images, vlm, degraded = make_hpub.marker_extract_flagged_batched(
            "dummy.pdf", [0, 1, 2], None, extract_one=stub, batch_pages=50, timeout_s=5.0
        )
        self.assertEqual(md, "md-0")
        self.assertEqual(images, {"i.png": b"x"})
        self.assertEqual(vlm, {0, 1, 2})
        self.assertEqual(degraded, set())


if __name__ == "__main__":
    unittest.main()
