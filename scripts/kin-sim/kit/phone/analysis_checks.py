"""Pure analysis checks, called by the repository test runner."""
from pathlib import Path
import json
import unittest

import numpy as np
from PIL import Image

from motion import decode, displaced, motion
from targets import analyze, contrast, empty_rectangles

FIXTURES = Path(__file__).with_name("fixtures")


class ScreenTest(unittest.TestCase):
    def test_native_hit_slop_and_visual_findings(self):
        tree = json.loads((FIXTURES / "tree.json").read_text())
        shot = Image.new("RGB", (200, 400), "white")
        ax = {"viewport": {"width": 100, "height": 200}, "nodes": [
            {"kind": "toolbar", "rect": {"x": 0, "y": 0, "width": 100, "height": 200}},
            {"kind": "navigation-bar", "rect": {"x": 0, "y": 10, "width": 100, "height": 25}},
            {"kind": "button", "label": "Native", "ref": "e3",
             "rect": {"x": 75, "y": 15, "width": 20, "height": 20}},
        ]}
        r = analyze(tree, ax, shot)
        targets = {t["label"]: t for t in r["targets"]}
        self.assertEqual(targets["Open"]["visibleSizePt"], [28, 31])
        self.assertEqual(targets["Open"]["hitSizePt"], [44, 46])
        self.assertEqual(targets["Open"]["hitBox"], [5, 5, 49, 51])
        self.assertIsNone(targets["Native"]["hitBox"])
        self.assertEqual(r["barsHeightPct"], 12.5)
        self.assertEqual(r["typeCensus"][0]["fontSize"], 10)
        for kind in ["target-in-unsafe-band", "target-behind-keyboard", "identical-ancestor-fill",
                     "truncation-candidate", "low-contrast-candidate", "small-ax-frame-hit-unknown"]:
            self.assertIn(kind, r["findingCounts"])

    def test_top_native_stack_screen_owns_visible_content(self):
        r = {"x": 0, "y": 0, "width": 100, "height": 200}
        nodes = [
            {"id": 0, "parent": None, "host": "RNSStackHost", "rect": r, "style": {}},
            {"id": 1, "parent": 0, "host": "RNSStackScreen", "rect": r, "style": {}},
            {"id": 2, "parent": 1, "host": "RCTView", "rect": r, "style": {}, "action": True},
            {"id": 3, "parent": 0, "host": "RNSStackScreen", "rect": r, "style": {}},
            {"id": 4, "parent": 0, "host": "RNSStackScreen", "rect": r, "style": {}, "activityMode": "detached"},
        ]
        report = analyze({"nodes": nodes}, {"viewport": {"width": 100, "height": 200}, "nodes": []},
                         Image.new("RGB", (100, 200), "white"))
        self.assertEqual(report["occludedStackScreenIds"], [1])
        self.assertEqual([n["id"] for n in report["hierarchy"]], [0, 3])
        self.assertEqual(report["targets"], [])

    def test_empty_rectangle_excludes_occupancy(self):
        self.assertEqual(empty_rectangles((0, 0, 40, 40), [(0, 0, 40, 20)], 1),
                         [{"box": [0, 20, 40, 40], "areaPt2": 800}])
        self.assertEqual(contrast((0, 0, 0), (255, 255, 255)), 21)


class MotionTest(unittest.TestCase):
    def test_timestamps_separate_delayed_shift_and_recording_gap(self):
        frames = np.zeros((30, 40, 30, 3), np.uint8)
        frames[:3, 9:20] = 205
        frames[5:, 5:20] = 240
        frames[6:9, 8:15] = 170
        frames[23:, 22:] = 180
        times = np.arange(30, dtype=float)*20
        times[12:] += 40
        report, *_ = motion(frames, times, [{"kind": "back", "tMs": 35}])
        json.dumps(report)
        action = report["actions"][0]
        self.assertEqual(action["firstResponseMs"], 25)
        self.assertEqual(action["settledMs"], 145)
        self.assertTrue(action["blankFrameCandidates"])
        self.assertTrue(action["stalledFramesAtMs"])
        self.assertEqual(len(action["lateChanges"]), 1)
        self.assertEqual(report["timestampGaps"], [{"atMs": 280, "intervalMs": 60}])

    def test_translation_and_real_recorded_fixture(self):
        rng = np.random.default_rng(18)
        previous = rng.integers(0, 255, (100, 38), dtype=np.int16)
        self.assertEqual(displaced(previous, np.roll(previous, 7, axis=0)), 7)
        self.assertIsNone(displaced(np.zeros_like(previous), previous))
        frames, times = decode(FIXTURES / "chat-open.mp4")
        report, *_ = motion(frames, times, [{"kind":"tap", "tMs":50}], viewport=[402,874])
        self.assertGreater(report["frames"], 70)
        self.assertAlmostEqual(report["effectiveFps"], 30, places=1)
        action = report["actions"][0]
        self.assertIsNotNone(action["firstResponseMs"])
        self.assertTrue(action["settleConfirmed"])
        self.assertGreater(action["peakChangePct"], 4)


if __name__ == "__main__":
    unittest.main()
