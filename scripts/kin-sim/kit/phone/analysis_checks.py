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
    def test_avalon_home_and_pushed_list_title_frames(self):
        def titles(height, back):
            bar = {"index": 2, "kind": "navigation-bar", "role": "RNSStackNavigationBar",
                   "rect": {"x": 0, "y": 62, "width": 402, "height": 54}}

            def child(kind, label, x, h):
                return {"parentIndex": 2, "kind": kind, "label": label,
                        "role": "UILabel" if kind == "text" else "_UIButtonBarButton",
                        "rect": {"x": x, "y": 71, "width": 42, "height": h}}

            nodes = [bar, child("text", "Releases", 70 if back else 16, height),
                     child("text", "Mine · 3", 16, 14.7), child("button", "Search", 220, 36)]
            if back:
                nodes.append(child("button", "Back", 10, 44))
            ax = {"viewport": {"width": 402, "height": 874}, "nodes": nodes}
            result = analyze({"nodes": []}, ax, Image.new("RGB", (402, 874), "white"))
            return [f["text"] for f in result["findings"] if f["kind"] == "small-navigation-title"]

        self.assertEqual(titles(20.7, False), ["Releases"])
        self.assertEqual(titles(25.3, False), [])
        self.assertEqual(titles(25.3, True), [])

    def test_active_search_does_not_compete_with_a_list_search(self):
        rect = {"x": 16, "y": 62, "width": 290, "height": 44}
        nodes = [
            {"index": 2, "kind": "navigation-bar", "role": "RNSStackNavigationBar", "rect": rect},
            {"parentIndex": 2, "kind": "search", "role": "UISearchBarTextField",
             "label": "Search", "rect": rect},
            {"kind": "text-field", "label": "Search tasks", "rect": {**rect, "y": 180}},
            {"kind": "text-field", "label": "Task name", "rect": {**rect, "y": 250}},
        ]
        ax = {"viewport": {"width": 402, "height": 874}, "nodes": nodes}
        result = analyze({"nodes": []}, ax, Image.new("RGB", (402, 874), "white"))
        self.assertEqual([f["text"] for f in result["findings"]
                          if f["kind"] == "duplicate-page-search"], ["Search tasks"])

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
                     "truncation-candidate", "small-ax-frame-hit-unknown"]:
            self.assertIn(kind, r["findingCounts"])
        self.assertNotIn("low-contrast-candidate", r["findingCounts"])  # Blank raster; no corroborating ink.

    def test_recorded_avatar_shape_and_tone_are_not_small_body_copy(self):
        avatar = {"id": 1, "parent": None, "host": "RCTView",
                  "rect": {"x": 8, "y": 10, "width": 18, "height": 18},
                  "style": {"borderRadius": 9, "backgroundColor": "#1d4ed8"}}
        initials = {"id": 2, "parent": 1, "host": "RCTText", "text": "MI",
                    "rect": {"x": 10, "y": 12, "width": 14, "height": 12},
                    "allowFontScaling": False, "numberOfLines": 1,
                    "style": {"fontSize": 8, "color": "#ffffff"}}
        caption = {**initials, "id": 3, "parent": None, "text": "MI",
                   "rect": {"x": 10, "y": 40, "width": 20, "height": 12}}
        ax = {"viewport": {"width": 100, "height": 100}, "nodes": []}
        shot = Image.new("RGB", (100, 100), "white")
        result = analyze({"nodes": [avatar, initials, caption]}, ax, shot)
        self.assertEqual([f["id"] for f in result["findings"] if f["kind"] == "small-text"], [3])
        self.assertEqual(len(result["reviewInput"]["text"]), 1)
        # Same letters and size on a square badge are not an avatar.
        avatar["style"]["borderRadius"] = 0
        result = analyze({"nodes": [avatar, initials, caption]}, ax, shot)
        self.assertEqual([f["id"] for f in result["findings"] if f["kind"] == "small-text"], [2, 3])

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

    def test_review_input_keeps_native_evidence_distinct_from_unknown(self):
        def r(x, y, w, h):
            return dict(x=x, y=y, width=w, height=h)
        def node(ident, parent, rect, **kwargs):
            return dict(id=ident, parent=parent, rect=rect,
                        host=kwargs.pop("host", "RCTView"), style=kwargs.pop("style", {}), **kwargs)
        tree = {"window": {"fontScale": 2}, "nodes": [
            node(0, None, r(0, 0, 180, 200)),
            node(1, 0, r(0, 0, 180, 50), label="Toolbar"),
            node(2, 1, r(8, 14, 70, 18), text="Title", host="RCTText", nativeTag=2,
                 allowFontScaling=False, style={"fontSize": 10, "color": "#000"}),
            node(3, 1, r(90, 2, 24, 24), label="Approve", action=True, role="button", nativeTag=3),
            node(4, 1, r(116, 0, 44, 44), label="Delete", action=True, role="button", nativeTag=4),
            node(5, 4, r(130, 8, 14, 14), host="RNSVGSvgView"),
            node(6, 0, r(0, 50, 180, 70), style={"backgroundColor": "#444"}),
            node(7, 6, r(0, 50, 180, 70), label="Panel",
                 style={"backgroundColor": "#eee", "borderRadius": 12}),
            node(8, 0, r(0, 125, 180, 70), host="RCTScrollView"),
            node(9, 8, r(0, 125, 180, 150), host="RCTText", text="List", style={"fontSize": 13}),
            node(10, 0, r(0, 170, 180, 25), role="toolbar", label="Actions",
                 style={"backgroundColor": "#fff"}),
            node(11, 0, r(0, 195, 100, 20), label="Hidden action", action=True, disabled=True),
        ], "reviewSource": {
            "2": {"textRole": "title"},
            "3": {"pressed": "none", "hover": "none", "focusVisible": "none",
                  "longPress": "none", "primary": True},
            "4": {"pressed": "scale or motion", "hover": "none", "focusVisible": "none",
                  "longPress": "haptic", "destructive": True},
        }}
        report = analyze(tree, {"viewport": {"width": 180, "height": 200}, "nodes": []},
                         Image.new("RGB", (180, 200), "white"))
        review = report["reviewInput"]
        self.assertEqual([c["name"] for c in review["controls"]], ["Approve", "Delete"])
        self.assertEqual([t["size"] for t in review["text"]], [10, 26])
        self.assertEqual(review["text"][0]["heading"], 2)
        self.assertEqual(review["icons"][0]["box"], [130, 8, 14, 14])
        self.assertEqual([f["kind"] for f in review["fills"]],
                         ["square-corner-fill", "opaque-scroll-fill"])
        self.assertEqual([f["pressed"] for f in review["feedback"]], ["none", "scale or motion"])
        self.assertEqual([f["longPress"] for f in review["feedback"]], ["none", "haptic"])

    def test_contrast_ignores_dense_glyph_ink(self):
        pixels = np.full((100, 100, 3), 255, np.uint8)
        pixels[22:38, 12:48] = 160
        tree = {"nodes": [
            {"id": 1, "parent": None, "host": "RCTText", "rect": {"x": 10, "y": 20, "width": 40, "height": 20},
             "text": "Explanation", "style": {"color": "#a0a0a0", "fontSize": 14}},
        ]}
        r = analyze(tree, {"viewport": {"width": 100, "height": 100}, "nodes": []}, Image.fromarray(pixels))
        item = next(f for f in r["findings"] if f["kind"] == "low-contrast-candidate")
        self.assertEqual(item["ratio"], 2.61)
        # Identical Fabric coordinates but no painted glyph at that location.
        blank = analyze(tree, {"viewport": {"width": 100, "height": 100}, "nodes": []},
                        Image.new("RGB", (100, 100), "white"))
        self.assertNotIn("low-contrast-candidate", blank["findingCounts"])
        tree["nodes"][0]["disabled"] = True
        disabled = analyze(tree, {"viewport": {"width": 100, "height": 100}, "nodes": []},
                           Image.fromarray(pixels))
        self.assertNotIn("low-contrast-candidate", disabled["findingCounts"])
        self.assertEqual(disabled["design"]["text"][0]["contrast"]["ratio"], 2.61)

    def test_sheet_excludes_dimmed_background_and_offsets_front_frame(self):
        def r(x, y, width, height):
            return dict(x=x, y=y, width=width, height=height)
        tree = {"safeAreaFrame": {"width": 100}, "safeArea": {"top": 10, "bottom": 5, "left": 0, "right": 0},
                "nodes": [
            {"id": 0, "parent": None, "host": "RCTView", "style": {}, "rect": r(0, 0, 100, 200)},
            {"id": 1, "parent": 0, "host": "RCTView", "style": {}, "rect": r(8, 2, 44, 30),
             "action": True, "label": "Background"},
            {"id": 2, "parent": 0, "host": "RNSSheetHost", "style": {}, "rect": r(0, 0, 100, 100)},
            {"id": 3, "parent": 2, "host": "RCTView", "style": {}, "rect": r(8, 3, 44, 26),
             "action": True, "label": "Front"},
        ]}
        ax = {"viewport": {"width": 100, "height": 200}, "nodes": [
            {"kind": "other", "role": "UIDimmingView", "rect": r(0, 0, 100, 200)},
            {"kind": "button", "role": "_UIGrabber", "label": "Sheet Grabber", "rect": r(28, 101, 44, 16)},
            {"kind": "button", "label": "Front", "rect": r(8, 103, 44, 26)},
        ]}
        got = analyze(tree, ax, Image.new("RGB", (100, 200), "white"))
        self.assertNotIn("target-in-unsafe-band", got["findingCounts"])
        self.assertEqual([t["label"] for t in got["targets"]], ["Front", "Sheet Grabber"])
        self.assertEqual(got["targets"][0]["visibleBox"], [8, 103, 52, 129])

        # A mismatched AX size cannot anchor Fabric coordinates; keep only AX targets.
        ax["nodes"][2]["rect"]["height"] = 36
        unanchored = analyze(tree, ax, Image.new("RGB", (100, 200), "white"))
        self.assertTrue(unanchored["design"]["geometryUnknown"])
        self.assertEqual([t["label"] for t in unanchored["targets"]], ["Sheet Grabber", "Front"])
        self.assertTrue(all(t["hitBox"] is None for t in unanchored["targets"]))


    def test_native_alert_owns_focus_and_excludes_dimmed_fabric(self):
        tree = {"nodes": [{"id": 1, "parent": None, "host": "RCTView", "label": "Background",
                           "action": True, "rect": {"x": 8, "y": 8, "width": 44, "height": 44},
                           "style": {}}]}
        ax = {"viewport": {"width": 100, "height": 200}, "nodes": [
            {"index": 1, "kind": "button", "label": "Background", "ref": "bg",
             "rect": {"x": 8, "y": 8, "width": 44, "height": 44}},
            {"index": 2, "kind": "group", "role": "_UIAlertControllerPhoneTVMacView",
             "rect": {"x": 8, "y": 65, "width": 84, "height": 70}},
            {"index": 3, "parentIndex": 2, "kind": "button", "label": "Cancel", "ref": "cancel",
             "rect": {"x": 18, "y": 90, "width": 60, "height": 44}},
        ]}
        shot = Image.new("RGB", (100, 200), "white")
        self.assertEqual([t["label"] for t in analyze(tree, ax, shot)["targets"]], ["Cancel"])
        ax["nodes"][1]["role"] = "ordinary group"
        self.assertEqual([t["label"] for t in analyze(tree, ax, shot)["targets"]], ["Background", "Cancel"])

    def test_reference_includes_authored_card_and_form_scales_not_adjacent_values(self):
        def layer(ident, y, radius):
            return {"id": ident, "parent": None, "host": "RCTView",
                    "rect": {"x": 10, "y": y, "width": 80, "height": 60},
                    "style": {"borderRadius": radius, "backgroundColor": "#eee"}}
        tree = {"nodes": [layer(1, 10, 20), layer(2, 75, 19)]}
        ax = {"viewport": {"width": 100, "height": 200}, "nodes": []}
        design = analyze(tree, ax, Image.new("RGB", (100, 200), "white"))["design"]
        self.assertEqual({item["value"] for item in design["scales"] if item["scale"] == "radius"}, {19, 20})
        self.assertIn(20, design["tokens"]["radius"])
        self.assertNotIn(19, design["tokens"]["radius"])
        self.assertIn(20, design["tokens"]["gap"])
        self.assertNotIn(19, design["tokens"]["gap"])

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
        event = {"kind": "back", "tMs": 35}
        report, *_ = motion(frames, times, [event])
        json.dumps(report)
        action = report["actions"][0]
        self.assertIsNone(action["firstResponseMs"])
        self.assertIsNone(action["latencyIntervalMs"])
        self.assertEqual(action["latencyStatus"], "unknown, no device-to-video clock calibration")
        self.assertEqual(action["firstVisualVideoOffsetMs"], 25)
        self.assertEqual(action["settledMs"], 145)
        self.assertTrue(action["blankFrameCandidates"])
        self.assertEqual(action["repeatedVisualFramesAtMs"], [45, 105, 125])
        self.assertEqual(action["stalledFramesAtMs"], [])
        self.assertIsNone(action["nativePresentationFrames"])
        self.assertEqual([change["fromMs"] for change in action["lateChanges"]], [465])
        self.assertEqual(report["timestampGaps"], [{"atMs": 280, "intervalMs": 60}])

        # The later recorder gap is outside the calibrated onset interval.
        calibrated = {**event, "timingSource": "device-uptime-aligned-to-video",
                      "calibration": {"overheadMs": 2, "errorMs": 3}}
        measured = motion(frames, times, [calibrated])[0]["actions"][0]
        self.assertEqual(measured["firstResponseMs"], 23)
        self.assertEqual(measured["latencyIntervalMs"], [0, 26])
        self.assertEqual(measured["latencyStatus"], "device clock, sampled visual onset")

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
        self.assertIsNone(action["firstResponseMs"])
        self.assertIsNone(action["latencyIntervalMs"])
        self.assertEqual(action["latencyStatus"], "unknown, no device-to-video clock calibration")
        self.assertEqual(action["firstVisualVideoOffsetMs"], 716.7)
        self.assertTrue(action["settleConfirmed"])
        self.assertGreater(action["peakChangePct"], 4)


if __name__ == "__main__":
    unittest.main()
