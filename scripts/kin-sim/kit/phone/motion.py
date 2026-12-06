#!/usr/bin/env python3
"""Compare actual encoded frames and timestamps, not a nominal video frame rate."""
import argparse
import json
import math
import tempfile
import subprocess
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from targets import ACTIONS, box, font


def decode(path, maximum_width=168, scratch=None):
    probe = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-select_streams", "v:0", "-show_frames", "-show_streams",
        "-show_entries", "stream=width,height:frame=best_effort_timestamp_time", "-of", "json", str(path)
    ]))
    w, h = (probe["streams"][0][key] for key in ("width", "height"))
    sw = min(maximum_width, w)
    sh = round(sw*h/w)
    cmd = ["ffmpeg", "-v", "error", "-i", str(path), "-an", "-sn",
           "-vf", f"scale={sw}:{sh}", "-pix_fmt", "rgb24", "-fps_mode", "passthrough",
           "-enc_time_base", "demux", "-f", "rawvideo", "-"]
    if scratch:
        with scratch.open("wb") as raw:
            subprocess.run(cmd, stdout=raw, check=True)
        frames = np.memmap(scratch, dtype=np.uint8, mode="r").reshape(-1, sh, sw, 3)
    else:
        frames = np.frombuffer(subprocess.check_output(cmd), np.uint8).reshape(-1, sh, sw, 3)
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


def aligned_latency(event, times, start, first, gap_limit):
    at = event["tMs"]
    if any(times[i] - times[i-1] > gap_limit for i in range(start, first+1)):
        return None, "unknown, recorder gap", None
    calibration = event.get("calibration")
    if not calibration or event.get("timingSource") != "device-uptime-aligned-to-video":
        return None, "unknown, no device-to-video clock calibration", None
    overhead = calibration.get("overheadMs")
    error = calibration.get("errorMs")
    if not all(isinstance(x, (int, float)) and math.isfinite(x) and x >= 0 for x in (overhead, error)):
        return None, "unknown, invalid calibration", None
    offset = float(times[first]) - at
    lower = max(0., float(times[first-1]) - at - overhead - error)
    upper = max(0., offset - overhead + error)
    return round(max(0., offset - overhead), 1), "device clock, sampled visual onset", [round(lower, 1), round(upper, 1)]


def late_candidates(content, changes, fractions, times, first, last, end):
    candidates = set(i for i in range(last+1, end+1) if fractions[i] > 0.002)
    # A busy label between two quiet pairs must not bridge the transition to a new body.
    substantial = fractions > 0.005
    continuous = next((group for group in runs(i for i in range(first, end+1) if substantial[i])
                       if len(group) >= 3), [])
    if continuous:
        quiet_from = continuous[-1]+1
        for i in range(quiet_from+2, end-2):
            if times[i]-times[quiet_from-1] < 65 or fractions[i-1] >= 0.005 or fractions[i] < 0.015:
                continue
            mask = changes[i]
            if mask.any() and times[i+2]-times[i] <= 120:
                persistent = (np.max(np.abs(content[i+2].astype(np.int16)-content[i-1]), axis=2) > 18)
                if (persistent & mask).sum() >= 0.55 * mask.sum():
                    candidates.add(i)
    return runs(sorted(candidates))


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
    gap_limit = min(100., max(50., float(np.quantile(dt, 0.20))*2.5))
    report = {"frames": n, "durationMs": round(float(times[-1]),2),
              "effectiveFps": round(1000*(n-1)/times[-1],2), "medianFrameIntervalMs": round(nominal,2),
              "timestampGaps": [{"atMs": round(float(times[i+1]),2), "intervalMs": round(float(d),2)}
                                for i,d in enumerate(dt) if d > gap_limit],
              "recorderGapThresholdMs": round(gap_limit, 2), "actions": []}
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
        out = {**ev, "firstResponseMs": None, "settledMs": None,
               "latencyStatus": "unknown, no qualifying visual change",
               "videoTimingCaveat": "Relative video offsets are not native tap latency."}
        report["actions"].append(out)
        if start > end or at <= times[0]:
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
        if at >= times[start-1] and times[start]-times[start-1] > gap_limit:
            out["latencyStatus"] = "unknown, recorder gap"
        active = burst(fractions, times, start, end)
        if not active:
            strips.append([start-1,end])
            continue
        first, last, settled = active
        offset = lambda ix: round(float(times[ix]) - at, 1)
        later = late_candidates(content, change, fractions, times, first, last, end)
        primary_end = min(last, later[0][0]-1) if later else last
        while primary_end > first and fractions[primary_end] <= 0.002:
            primary_end -= 1
        response, status, bounds = aligned_latency(ev, times, start, first, gap_limit)
        final_change = max([last, *(g[-1] for g in later)])
        final_settle = final_change if times[end]-times[final_change] >= 100 else None
        out.update(firstResponseMs=response, latencyStatus=status, latencyIntervalMs=bounds,
                   firstVisualVideoOffsetMs=offset(first),
                   settledMs=offset(primary_end) if settled else None,
                   baselineFrame=start-1, firstVisualFrame=first, settledFrame=final_settle,
                   upObserved="upVideoMs" in ev,
                   downFrame=next((i for i in range(start, end+1) if times[i] < ev.get("upVideoMs", at)), None),
                   stripFrames=[i for i in range(start-1, end+1) if times[i] <= at+500],
                   finalQuietVideoOffsetMs=offset(final_settle) if final_settle is not None else None,
                   settleConfirmed=settled, peakChangePct=round(100*float(max(fractions[first:last+1])),2),
                   repeatedVisualFramesAtMs=[offset(i) for i in range(first+1,last) if fractions[i] < 0.0005],
                   stalledFramesAtMs=[],
                   nativePresentationFrames=None,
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
            displacement = 0.
            for i in range(start,end+1):
                d = displaced(grey[i-1],grey[i]) if times[i]-times[i-1] <= gap_limit else None
                if d is not None:
                    multiplier = viewport[1]/h if viewport else 1
                    displacement += d*multiplier
                    offsets.append({"atMs": offset(i), "dy": round(d*multiplier,2),
                                    "relativeOffset": round(displacement, 2),
                                    "dyPerSecond": round(d*multiplier*1000/(times[i]-times[i-1]),2)})
            out["scroll"] = {"source": "Video translation estimate; native scroll bounds and rubber-banding unknown",
                             "matchRate": round(len(offsets)/(end-start+1),2),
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
    _, analysis_h, analysis_w = changes.shape
    bottom = math.ceil(analysis_h / (1 - 0.075 - 0.04))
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
                draw.rectangle((x+xs.min()*w/analysis_w,y+(top+ys.min())*h/bottom,
                                x+xs.max()*w/analysis_w,y+(top+ys.max())*h/bottom), outline=(255,80,80),width=1)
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


def axial_order(ax):
    native = (ax or {}).get("data", ax or {})
    return native.get("nodes", []), native.get("viewport", {})


def reach(image, ax, out):
    nodes, viewport = axial_order(ax)
    w, h = image.size
    vw, vh = viewport.get("width", w), viewport.get("height", h)
    yy, xx = np.ogrid[:h,:w]
    for hand in ("left", "right"):
        anchor = 0.03 if hand == "left" else 0.97
        radius = np.hypot((xx/w-anchor)/0.83, (yy/h-0.86)/0.43)
        colors = np.empty((h,w,4), np.uint8)
        colors[radius > 1.25] = (204,67,56,38)
        colors[(radius > 0.78) & (radius <= 1.25)] = (210,155,45,36)
        colors[radius <= 0.78] = (34,170,130,42)
        painted = Image.alpha_composite(image.convert("RGBA"), Image.fromarray(colors))
        d = ImageDraw.Draw(painted)
        for node in nodes:
            r = box(node.get("rect"))
            if not r or node.get("kind") not in ACTIONS or node.get("hittable") is False:
                continue
            d.rectangle((r[0]*w/vw, r[1]*h/vh, r[2]*w/vw, r[3]*h/vh), outline=(251,251,251), width=2)
        d.rectangle((0,0,w,26),fill=(26,30,32,255))
        d.text((8,6), f"{hand.title()} thumb · easy / stretch / far (est.)", font=font(12), fill="white")
        painted.convert("RGB").save(out/f"reach-{hand}.png")


def render_packets(out, frames, times, report, changes, analysis_top, ax):
    nodes, _ = axial_order(ax)
    _, h, w, _ = frames.shape
    content_h, analysis_w = changes.shape[1:]
    analysis_h = math.ceil(content_h / (1 - 0.075 - 0.04))
    for index, action in enumerate(report["actions"]):
        packet = out/f"action-{index+1:02d}"
        packet.mkdir(exist_ok=True)
        offset = lambda i: float(times[i]-action["tMs"])
        for name, key in (("before", "baselineFrame"), ("touch-down", "downFrame"),
                          ("first-visual", "firstVisualFrame"), ("settled", "settledFrame")):
            i = action.get(key)
            if i is not None:
                shot = Image.fromarray(frames[i])
                shot.save(packet/f"{name}.png")
                pose = packet/name
                pose.mkdir(exist_ok=True)
                reach(shot, ax if name == "settled" else None, pose)

        if jumps := action.get("lateChanges"):
            i = int(np.searchsorted(times, action["tMs"]+jumps[0]["fromMs"]-0.051))
            Image.fromarray(frames[max(0,i-1)]).save(packet/"before-late-change.png")
            Image.fromarray(frames[i]).save(packet/"late-change.png")

        ids = action.get("stripFrames", [])
        for start in range(0,len(ids),6):
            subset = ids[start:start+6]
            cols = min(3,len(subset))
            strip = Image.new("RGB",(cols*w,math.ceil(len(subset)/cols)*(h+22)),(26,30,32))
            d = ImageDraw.Draw(strip)
            for j,i in enumerate(subset):
                x,y = j%cols*w, j//cols*(h+22)
                strip.paste(Image.fromarray(frames[i]),(x,y))
                ys,xs = np.where(changes[i])
                if len(xs):
                    d.rectangle((x+xs.min()*w/analysis_w,y+(analysis_top+ys.min())*h/analysis_h,
                                 x+(xs.max()+1)*w/analysis_w,y+(analysis_top+ys.max()+1)*h/analysis_h),
                                outline=(247,97,80),width=2)
                d.text((x+5,y+h+3),f"{offset(i):+.1f} ms · frame {i}",font=font(12),fill="white")
            strip.save(packet/f"frame-diffs-{start//6+1}.png")
        names = [
            f'{i+1}. {n.get("kind", "element")} {n.get("label", "")} {n.get("value") or ""}'.strip() +
            (" [disabled]" if n.get("enabled") is False else "") for i,n in enumerate(nodes)
        ]
        (packet/"a11y-walk.txt").write_text(
            "Settled native AX snapshot order; not spoken VoiceOver order.\n" +
            ("\n".join(names) if names else "No accessibility snapshot provided.") + "\n")
        bits = [action["latencyStatus"] if action["firstResponseMs"] is None else
                f'first response at {action["firstResponseMs"]} ms ({action["latencyIntervalMs"]} ms interval)']
        if action.get("firstVisualVideoOffsetMs") is not None:
            bits.append(f'first visual change at {action["firstVisualVideoOffsetMs"]} ms on the video estimate')
        if action.get("finalQuietVideoOffsetMs") is not None:
            bits.append(f'final quiet begins at {action["finalQuietVideoOffsetMs"]} ms on the video estimate')
        if action.get("lateChanges"):
            bits.append(f'late change {action["lateChanges"][0]["fromMs"]} ms on video')
        (packet/"narration.txt").write_text(action["kind"] + ": " + "; ".join(bits) + ".\n")
        (packet/"timeline.json").write_text(json.dumps(action,indent=2)+"\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video",type=Path)
    parser.add_argument("out",type=Path)
    parser.add_argument("--telemetry",type=Path)
    parser.add_argument("--extra-events",type=Path, help="JSON array of {kind,tMs,...} on the video timeline")
    parser.add_argument("--metadata",type=Path, help="Capture metadata, including fallback input and viewport")
    parser.add_argument("--calibration",type=Path, help="Measured same-run device-uptime to recorder PTS calibration")
    parser.add_argument("--ax",type=Path, help="Native snapshot JSON in device traversal order")
    args = parser.parse_args()
    meta = json.loads(args.metadata.read_text()) if args.metadata else {}
    explicit = json.loads(args.extra_events.read_text()) if args.extra_events else []
    taps = json.loads(args.telemetry.read_text())["events"] if args.telemetry else []
    events = []
    calibration = json.loads(args.calibration.read_text()) if args.calibration else None
    def map_uptime(ev):
        if not calibration or not isinstance(ev.get("deviceUptimeMs"), (int, float)):
            return ev
        bias = calibration["refVideoMs"]-calibration["refDeviceUptimeMs"]
        if ev.get("upDeviceUptimeMs") is not None:
            ev = {**ev, "upVideoMs": ev["upDeviceUptimeMs"] + bias}
        return {**ev, "tMs": ev["deviceUptimeMs"]+bias, "calibration": calibration,
                "timingSource": "device-uptime-aligned-to-video"}
    for ev in taps:
        ev = map_uptime(ev)
        events.append({**ev, "timingSource": ev.get("timingSource", "agent-device-video-estimate"), "overlay": meta.get("showTouches", True)})
    if fallback := meta.get("event"):
        if len(events) == 1 and not explicit:
            events[0]["kind"] = fallback["kind"]
        elif not explicit:
            events.append(fallback)
    events.extend(map_uptime({**ev, "timingSource": ev.get("timingSource", "explicit-video-time")}) for ev in explicit)
    frames, times = decode(args.video)
    report, strips, fractions, changes, top = motion(frames,times,events,viewport=meta.get("viewport"),
                                                    keyboard=meta.get("keyboardRegion"))
    report["video"] = args.video.name
    args.out.mkdir(exist_ok=True,parents=True)
    (args.out/"motion.json").write_text(json.dumps(report,indent=2)+"\n")
    ax_path = args.ax or args.out.parent/"ax.json"
    ax = json.loads(ax_path.read_text()) if ax_path.exists() else None
    with tempfile.TemporaryDirectory(prefix="kin-motion-") as tmp:
        full, full_times = decode(args.video, maximum_width=480, scratch=Path(tmp)/"rgb")
        if not np.array_equal(times, full_times):
            raise ValueError("Review pixels and timing samples disagree")
        render(args.out,full,times,report,strips,fractions,changes,top)
        render_packets(args.out, full, times, report, changes, top, ax)
    print(f'{args.out}: {report["frames"]} frames at {report["effectiveFps"]} fps, {len(report["actions"])} action(s)')


if __name__ == "__main__":
    main()
