#!/usr/bin/env python3
"""Compare actual encoded frames and timestamps, not a nominal video frame rate."""
import argparse
import json
import subprocess
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from targets import font


def decode(path):
    probe = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-select_streams", "v:0", "-show_frames", "-show_streams",
        "-show_entries", "stream=width,height:frame=best_effort_timestamp_time", "-of", "json", str(path)
    ]))
    w, h = (probe["streams"][0][key] for key in ("width", "height"))
    sw, sh = 168, round(168*h/w)
    data = subprocess.check_output(["ffmpeg", "-v", "error", "-i", str(path), "-an", "-sn",
                                    "-vf", f"scale={sw}:{sh}", "-pix_fmt", "rgb24", "-fps_mode", "passthrough", "-enc_time_base", "demux",
                                    "-f", "rawvideo", "-"])
    frames = np.frombuffer(data, np.uint8).reshape(-1, sh, sw, 3)
    timestamps = np.array([float(f["best_effort_timestamp_time"])*1000 for f in probe["frames"]])
    if len(timestamps) != len(frames) or len(frames) < 2 or np.any(np.diff(timestamps) <= 0):
        raise ValueError("Need at least two decoded frames with matching, increasing timestamps")
    return frames, timestamps - timestamps[0]


def burst(fracs, times, start, end, moving=0.002):
    first = next((i for i in range(start, end+1) if fracs[i] > moving), None)
    if first is None:
        return None
    last = first
    for i in range(first+1, end+1):
        if times[i] - times[last] > 100:
            break
        if fracs[i] > moving:
            last = i
    return first, last, bool(times[end] - times[last] >= 100)


def runs(indices):
    groups = []
    for i in indices:
        if not groups or i > groups[-1][-1]+1:
            groups.append([])
        groups[-1].append(i)
    return groups


def displaced(previous, current, limit=32):
    """Vertical translation when textured content can be matched, otherwise unknown."""
    crop = previous[limit:-limit].astype(np.int16)
    if not crop.size or crop.std() < 4:
        return None
    costs = []
    for shift in range(-limit, limit+1):
        candidate = current[limit+shift:len(current)-limit+shift]
        costs.append(np.abs(crop-candidate).mean())
    best = int(np.argmin(costs))
    if costs[best] > 0.65 * crop.std() or abs(best-limit) == limit:
        return None
    return best-limit


def motion(frames, times, events, safe=(0.075, 0.04), viewport=None, keyboard=None):
    n, h, w, _ = frames.shape
    top, bottom = round(h*safe[0]), h-round(h*safe[1])
    content = frames[:, top:bottom]
    change = np.zeros(content.shape[:3], bool)
    for i in range(1, n):
        change[i] = np.max(np.abs(content[i].astype(np.int16)-content[i-1]), axis=2) > 18
    ordinary = change.mean(axis=(1,2))
    dt = np.diff(times)
    nominal = float(np.median(dt))
    report = {"frames": n, "durationMs": round(float(times[-1]),2),
              "effectiveFps": round(1000*(n-1)/times[-1],2), "medianFrameIntervalMs": round(nominal,2),
              "timestampGaps": [{"atMs": round(float(times[i+1]),2), "intervalMs": round(float(d),2)}
                                for i,d in enumerate(dt) if d > nominal * 1.75],
              "actions": []}
    options = sorted(events, key=lambda ev: ev["tMs"])
    strips = []
    def dominant(i):
        cl = content[i].astype(np.int16)//16
        bins = (cl[:,:,0]*256 + cl[:,:,1]*16 + cl[:,:,2]).ravel()
        return np.bincount(bins).max()/bins.size

    for k, event in enumerate(options):
        ev = dict(event)
        at = ev["tMs"]
        start = max(1, int(np.searchsorted(times, at)))
        end = n-1 if k+1 == len(options) else min(n-1, int(np.searchsorted(times, options[k+1]["tMs"]))-1)
        out = {**ev, "firstResponseMs": None, "settledMs": None}
        report["actions"].append(out)
        if start > end:
            strips.append([])
            continue
        fractions = ordinary
        if ev.get("overlay") and all(ev.get(key) for key in ("referenceWidth","referenceHeight")) and "x" in ev and "y" in ev:
            yy, xx = np.ogrid[top:bottom, :w]
            dx = xx-ev["x"]*w/ev["referenceWidth"]
            dy = yy-ev["y"]*h/ev["referenceHeight"]
            vx = (ev.get("x2", ev["x"])-ev["x"])*w/ev["referenceWidth"]
            vy = (ev.get("y2", ev["y"])-ev["y"])*h/ev["referenceHeight"]
            projection = np.clip((dx*vx+dy*vy)/(vx*vx+vy*vy),0,1) if vx or vy else 0
            away = (dx-vx*projection)**2+(dy-vy*projection)**2 > (30*w/ev["referenceWidth"])**2
            fractions = change[:, away].mean(axis=1)
        active = burst(fractions, times, start, end)
        if not active:
            strips.append([start-1,end])
            continue
        first, last, settled = active
        offset = lambda ix: round(float(times[ix]) - at, 1)
        later = runs(i for i in range(last+1, end+1) if fractions[i] > 0.002)
        out.update(firstResponseMs=offset(first), settledMs=offset(last) if settled else None,
                   settleConfirmed=settled, peakChangePct=round(100*float(max(fractions[first:last+1])),2),
                   stalledFramesAtMs=[offset(i) for i in range(first+1,last) if fractions[i] < 0.0005],
                   baselineDominantColorPct=round(100*dominant(start-1),2),
                   blankFrameCandidates=[{"atMs": offset(i), "dominantColorPct": round(100*dominant(i),2)}
                                         for i in range(first,last+1) if fractions[i] > 0.002 and dominant(i)>0.9])
        jumps = []
        for ids in later:
            ys, xs = np.where(np.any(change[ids], axis=0))
            jumps.append({"fromMs": offset(ids[0]), "toMs": offset(ids[-1]),
                          "peakChangePct": round(100*float(max(fractions[ids])),2),
                          "boxNormalized": [round(float(x),4) for x in
                                            [xs.min()/w,(ys.min()+top)/h,(xs.max()+1)/w,(ys.max()+top+1)/h]]})
        out["lateChanges"] = jumps

        if ev["kind"] in {"scroll", "swipe"}:
            y0, y1 = round(h*0.21), round(h*0.79)
            grey = frames[:,y0:y1,w//8:-w//8,:].mean(axis=3).astype(np.int16)
            offsets = []
            for i in range(first,last+1):
                d = displaced(grey[i-1],grey[i])
                if d is not None:
                    multiplier = viewport[1]/h if viewport else 1
                    offsets.append({"atMs": offset(i), "dy": round(d*multiplier,2),
                                    "dyPerSecond": round(d*multiplier*1000/(times[i]-times[i-1]),2)})
            out["scroll"] = {"matchRate": round(len(offsets)/(last-first+1),2),
                             "units": "pt" if viewport else "analysis px", "samples": offsets,
                             "displacementVariance": round(float(np.var([a["dy"] for a in offsets])),2) if len(offsets)>1 else None,
                             "velocityVariance": round(float(np.var([a["dyPerSecond"] for a in offsets])),2) if len(offsets)>1 else None}

        if ev["kind"] in {"keyboard-open", "keyboard-close"}:
            roi_top = round(h*keyboard[0]) if keyboard else round(h*0.66)
            roi = change[:,max(0,roi_top-top):]
            keys = burst(roi.mean(axis=(1,2)), times, start, end, moving=0.015) if roi.size else None
            out["keyboard"] = {"regionTopFraction": round(roi_top/h,4),
                               "evidence": "measured keyboard region" if keyboard else "lower-third visual proxy",
                               "firstResponseMs": offset(keys[0]) if keys else None,
                               "settledMs": offset(keys[1]) if keys and keys[2] else None}
        strips.append(sorted(set([start-1, *range(first,min(last+1, first+5)),
                                 *np.linspace(first,last,6,dtype=int), min(last+4,end),
                                 *(g[0] for g in later[:2])])))
    return report, strips, ordinary, change, top


def render(out, frames, times, report, strips, fractions, changes, top):
    _, h, w, _ = frames.shape
    for index, picks in enumerate(strips):
        if not picks:
            continue
        action = report["actions"][index]
        cols = min(len(picks),6)
        rows = (len(picks)+cols-1)//cols
        sheet = Image.new("RGB",(cols*(w+6)+6,rows*(h+30)+35),(24,27,29))
        draw = ImageDraw.Draw(sheet)
        draw.text((8,8), f'{action["kind"]}  |  input-relative frame times', fill="white", font=font(14))
        for j,i in enumerate(picks):
            x, y = 6+(j%cols)*(w+6), 32+(j//cols)*(h+30)
            sheet.paste(Image.fromarray(frames[i]), (x,y))
            ys,xs = np.where(changes[i])
            if len(xs):
                draw.rectangle((x+xs.min(),y+top+ys.min(),x+xs.max(),y+top+ys.max()), outline=(255,80,80),width=1)
            draw.text((x+3,y+h+4),f'{times[i]-action["tMs"]:+.0f} ms  •  {fractions[i]:.0%} changed',
                      fill="white",font=font(10))
        sheet.save(out/f"filmstrip-{index+1}.png")
    timeline = Image.new("RGB",(960,150),(247,248,247))
    d = ImageDraw.Draw(timeline)
    d.text((10,8),"Frame-by-frame change  |  actual video timestamps", fill="#252c30",font=font(14))
    scale = 935/max(1,times[-1])
    for t, f in zip(times, fractions):
        x = 10+t*scale
        d.line((x,119,x,119-min(85, 170*f)),fill="#007c78",width=2)
    for action in report["actions"]:
        x = 10+action["tMs"]*scale
        d.line((x,30,x,119),fill="#bf3035",width=2)
    d.text((10,125), f'0 ms   →   {times[-1]:.0f} ms',fill="#252c30",font=font(12))
    timeline.save(out/"timeline.png")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video",type=Path)
    parser.add_argument("out",type=Path)
    parser.add_argument("--telemetry",type=Path)
    parser.add_argument("--extra-events",type=Path, help="JSON array of {kind,tMs,...} on the video timeline")
    parser.add_argument("--metadata",type=Path, help="Capture metadata, including fallback input and viewport")
    args = parser.parse_args()
    meta = json.loads(args.metadata.read_text()) if args.metadata else {}
    explicit = json.loads(args.extra_events.read_text()) if args.extra_events else []
    taps = json.loads(args.telemetry.read_text())["events"] if args.telemetry else []
    events = []
    for ev in taps:
        events.append({**ev, "timingSource": "agent-device-telemetry", "overlay": meta.get("showTouches", True)})
    if fallback := meta.get("event"):
        if events:
            for event in events:
                event["kind"] = fallback["kind"]
        elif not explicit:
            events.append(fallback)
    events.extend({**ev, "timingSource": ev.get("timingSource", "explicit-video-time")} for ev in explicit)
    frames, times = decode(args.video)
    report, strips, fractions, changes, top = motion(frames,times,events,viewport=meta.get("viewport"),
                                                    keyboard=meta.get("keyboardRegion"))
    report["video"] = args.video.name
    args.out.mkdir(exist_ok=True,parents=True)
    (args.out/"motion.json").write_text(json.dumps(report,indent=2)+"\n")
    render(args.out,frames,times,report,strips,fractions,changes,top)
    print(f'{args.out}: {report["frames"]} frames at {report["effectiveFps"]} fps, {len(report["actions"])} action(s)')


if __name__ == "__main__":
    main()
