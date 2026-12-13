// oxlint-disable effecttsgo/node-builtin-import -- replays a local recorder fixture.
import * as NodeChildProcess from "node:child_process";
import { expect, it } from "vite-plus/test";
import { needs } from "../kit/needs.ts";

const run = (program: string) =>
  JSON.parse(
    NodeChildProcess.execFileSync("python3", ["-B", "-c", program], {
      encoding: "utf8",
      cwd: new URL("../kit/phone/", import.meta.url),
    }),
  ) as unknown;

it("finds the recorded chat-body jump that the old continuous-burst algorithm missed", (ctx) => {
  needs(ctx, "python-imaging", "ffmpeg");
  expect(
    run(`
import json
from pathlib import Path
from motion import burst, decode, motion
frames, times = decode(Path("fixtures/chat-open.mp4"))
meta = {"kind":"tap", "tMs":600}
r, _, frac, _, _ = motion(frames, times, [meta])
action = r["actions"][0]
first, last, _ = burst(frac, times, 18, len(times)-1)
legacy_late = [i for i in range(last+1, len(times)) if frac[i] > .002]
still = frames.copy()
still[37:] = still[36]
control = motion(still, times, [meta])[0]["actions"][0]
print(json.dumps({
  "legacy": legacy_late,
  "fixed": action["lateChanges"],
  "withoutPop": control["lateChanges"],
  "latency": action["firstResponseMs"],
}))
  `),
  ).toMatchObject({
    legacy: [],
    fixed: [{ fromMs: 633.3, peakChangePct: expect.any(Number) }],
    withoutPop: [],
    latency: null,
  });
});

it("will not report latency across a 640 ms recorder gap even with device-clock calibration", (ctx) => {
  needs(ctx, "python-imaging", "ffmpeg");
  expect(
    run(`
import json
import numpy as np
from pathlib import Path
from motion import decode, motion
frames, _ = decode(Path("fixtures/chat-open.mp4"))
f = frames[[20,21,22,23,24,25,26,27]]
event = {"kind":"tap","tMs":338,"timingSource":"device-uptime-aligned-to-video",
         "calibration":{"overheadMs":2,"errorMs":3}}
gap = motion(f, np.array([0., 16., 32., 672., 688., 704., 720., 736.]), [event])[0]["actions"][0]
control = motion(f, np.arange(8, dtype=float)*16., [{**event,"tMs":34}])[0]["actions"][0]
print(json.dumps({"gap":gap,"control":control}))
  `),
  ).toMatchObject({
    gap: { firstResponseMs: null, latencyStatus: "unknown, recorder gap" },
    control: { firstResponseMs: 12, latencyIntervalMs: [0, 15] },
  });
});

it("writes both mirrored thumb overlays and bounds the maps to the original viewport", (ctx) => {
  needs(ctx, "python-imaging", "ffmpeg");
  expect(
    run(`
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from PIL import Image
from motion import reach
with TemporaryDirectory() as d:
    out = Path(d)
    reach(Image.new("RGB", (100,200), "white"), {"nodes": []}, out)
    left, right = (Image.open(out/f"reach-{hand}.png") for hand in ("left","right"))
    print(json.dumps({"size":left.size, "different":left.getpixel((12,170)) != right.getpixel((12,170))}))
  `),
  ).toEqual({ size: [100, 200], different: true });
});
