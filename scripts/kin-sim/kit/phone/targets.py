#!/usr/bin/env python3
"""Measure visible Fabric hosts with native accessibility and screenshot corroboration."""
import json
import math
import sys
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
from PIL import Image, ImageColor, ImageDraw, ImageFont


ACTIONS = {"button", "link", "switch", "text-field", "textfield", "text-view", "cell", "tab", "slider", "search-field"}
BARS = {"navigation-bar", "tab-bar", "toolbar", "status-bar", "search-bar"}
TEXT_STYLES = ("fontSize", "fontWeight", "fontFamily", "color", "lineHeight")


def box(rect):
    if not rect:
        return None
    x, y, w, h = (rect[k] for k in ("x", "y", "width", "height"))
    return (x, y, x + w, y + h) if w > 0 and h > 0 else None


def bounds(r):
    return [round(x, 2) for x in r] if r else None


def area(r):
    return (r[2] - r[0]) * (r[3] - r[1]) if r else 0


def intersect(a, b):
    if not a or not b:
        return None
    r = max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])
    return r if r[2] > r[0] and r[3] > r[1] else None


def gap(a, b):
    return math.hypot(max(0, a[0] - b[2], b[0] - a[2]), max(0, a[1] - b[3], b[1] - a[3]))


def color(value):
    if isinstance(value, str):
        try:
            return ImageColor.getcolor(value, "RGBA")
        except ValueError:
            return None
    return None


def lum(rgb):
    c = np.asarray(rgb, float) / 255
    c = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    return c @ np.array([0.2126, 0.7152, 0.0722])


def contrast(a, b):
    l1, l2 = sorted((lum(a), lum(b)))
    return round((l2 + 0.05) / (l1 + 0.05), 2)


def font(size):
    try:
        return ImageFont.truetype("/System/Library/Fonts/SFNS.ttf", max(1, size))
    except OSError:
        return ImageFont.load_default(size=max(1, size))


def needed_lines(text, width, size):
    face = font(round(size * 3))
    lines = 0
    for line in text.split("\n"):
        used = 0
        lines += 1
        for word in line.split():
            word_width = face.getlength(word) / 3
            space_width = face.getlength(" ") / 3 if used else 0
            if used and used + space_width + word_width > width:
                used = space_width = 0
                lines += 1
            if word_width > width:
                lines += math.ceil(word_width / width) - 1
                word_width %= width
            used += space_width + word_width
    return lines


def gaps_for(rects):
    edges = [Counter(), Counter()]
    for r in rects:
        edges[0][round(r[0], 1)] += 1
        edges[1][round(r[1], 1)] += 1
    gaps = [Counter(), Counter()]
    for i, a in enumerate(rects):
        for axis in (0, 1):
            cross = 1 - axis
            candidates = [b[axis] - a[axis + 2] for j, b in enumerate(rects) if j != i
                          and b[axis] > a[axis + 2] + 0.25
                          and min(a[cross + 2], b[cross + 2]) > max(a[cross], b[cross])]
            if candidates:
                gaps[axis][round(min(candidates), 1)] += 1
    return {"leftEdges": dict(edges[0]), "topEdges": dict(edges[1]),
            "horizontalGaps": dict(gaps[0]), "verticalGaps": dict(gaps[1])}


def empty_rectangles(viewport, occupied, limit=3):
    # Maximal free rectangles on a conservative four-point raster.
    x0, y0, x1, y1 = viewport
    step = 4
    cols, rows = int((x1 - x0) / step), int((y1 - y0) / step)
    if cols <= 0 or rows <= 0:
        return []
    grid = np.zeros((rows, cols), bool)
    for element in occupied:
        r = intersect(element, viewport)
        if r:
            grid[int((r[1] - y0) / step):math.ceil((r[3] - y0) / step),
                 int((r[0] - x0) / step):math.ceil((r[2] - x0) / step)] = True
    result = []
    for _ in range(limit):
        heights = [0] * cols
        best, position = 0, None
        for y, row in enumerate(grid):
            stack = []
            for x in range(cols + 1):
                h = 0 if x == cols or row[x] else heights[x] + 1
                if x < cols:
                    heights[x] = h
                left = x
                while stack and stack[-1][1] > h:
                    left, height = stack.pop()
                    if (size := (x - left) * height) > best:
                        best, position = size, (left, y + 1 - height, x, y + 1)
                if h and (not stack or stack[-1][1] < h):
                    stack.append((left, h))
        if not position:
            break
        l, t, r, b = position
        grid[t:b, l:r] = True
        result.append({"box": bounds((x0+l*step, y0+t*step, x0+r*step, y0+b*step)),
                       "areaPt2": best * step * step})
    return result


def analyze(tree, ax, shot):
    w, h = (ax["viewport"][key] for key in ("width", "height"))
    screen = (0, 0, w, h)
    safe = tree.get("safeArea")
    safe = safe if safe and tree.get("safeAreaFrame", {}).get("width") == w else None
    body = (safe["left"], safe["top"], w-safe["right"], h-safe["bottom"]) if safe else screen
    keyboard = tree.get("keyboard")
    key_box = box({"x": keyboard["screenX"], "y": keyboard["screenY"], "width": keyboard["width"],
                   "height": keyboard["height"]}) if keyboard else None
    if not key_box and ax.get("keyboard", {}).get("kind") not in (None, "absent"):
        key_box = next((box(n.get("rect")) for n in ax["nodes"] if n.get("kind") == "keyboard"), None)
    ax_tree = {n.get("index"): n for n in ax["nodes"] if "index" in n}

    def system_keyboard_node(n):
        index = n.get("index")
        if not key_box or index is None:
            return False
        while index in ax_tree:
            candidate = ax_tree[index]
            if (candidate.get("kind") == "keyboard" or
                    candidate.get("identifier") in {"SystemInputAssistantView", "inputView", "dictation"}):
                return True
            if candidate.get("label") == "Emoji" and candidate.get("parentIndex") == 0:
                return True
            index = candidate.get("parentIndex")
        return False

    ax_nodes = [n for n in ax["nodes"] if not system_keyboard_node(n)]
    findings = []
    nodes = {n["id"]: n for n in tree["nodes"]}
    children = defaultdict(list)
    for n in nodes.values():
        children[n["parent"]].append(n)
    covered = set()
    for parent, siblings in children.items():
        if parent is None or nodes[parent]["host"] != "RNSStackHost":
            continue
        screens = [n for n in siblings if n["host"] == "RNSStackScreen" and not n.get("hidden")
                   and n.get("activityMode") != "detached" and box(n.get("rect"))]
        if len(screens) > 1:
            top_box = box(screens[-1]["rect"])
            for lower in screens[:-1]:
                lower_box = box(lower["rect"])
                if area(intersect(lower_box, top_box)) >= area(lower_box)*0.99:
                    covered.add(lower["id"])
    visible, layers, targets, texts, occupied = {}, [], [], [], []
    styles = {}
    sx, sy = shot.width / w, shot.height / h
    pixels = np.asarray(shot).astype(np.int16)

    def find(kind, r, **details):
        findings.append({"kind": kind, "box": bounds(r), **details})

    def label(n, r):
        if n.get("label") or n.get("testID"):
            return n.get("label") or n["testID"]
        return next((a.get("label") for a in ax_nodes if a.get("label") and a.get("kind") in ACTIONS
                     and area(intersect(r, box(a.get("rect")))) >= area(r) * 0.9), n["host"])

    def visit(parent, clip, blocked, opacity):
        for n in sorted(children[parent], key=lambda item: item["style"].get("zIndex", 0) or 0):
            s, ident = n["style"], n["id"]
            r = box(n.get("rect"))
            if n.get("hidden") or ident in covered or n.get("activityMode") == "detached" or not clip or s.get("display") == "none":
                continue
            alpha = opacity * s.get("opacity", 1)
            if alpha <= 0.01:
                continue
            shown = intersect(r, clip)
            styles[ident] = {**styles.get(parent, {}), **{k: s[k] for k in TEXT_STYLES if k in s}}
            # Host follows its own box-none rule, children inherit the parent's box-only/none rule.
            disabled_here = blocked or s.get("pointerEvents") in {"none", "box-none"}
            if shown:
                visible[ident] = shown
                bg = color(s.get("backgroundColor"))
                if (bg and bg[3]) or any(s.get(key) for key in ("shadowOpacity", "boxShadow", "elevation", "borderWidth")):
                    layers.append({"id": ident, "parent": parent, "host": n["host"], "box": bounds(shown),
                                   "fill": s.get("backgroundColor"), "opacity": round(alpha, 3),
                                   "zIndex": s.get("zIndex", 0), "borderRadius": s.get("borderRadius"),
                                   "shadow": {k: v for k, v in s.items() if k.startswith("shadow") or k in {"boxShadow", "elevation"}},
                                   "coverage": "rectangular approximation"})
                    if bg and 64 < area(shown) < area(screen) * 0.35:
                        occupied.append(shown)
                if n.get("action") and not n.get("disabled") and not disabled_here:
                    slop = n.get("hitSlop") or {}
                    expanded = (r[0]-slop.get("left", 0), r[1]-slop.get("top", 0),
                                r[2]+slop.get("right", 0), r[3]+slop.get("bottom", 0))
                    parent_box = box(nodes[parent].get("rect")) if parent in nodes else None
                    hit = intersect(expanded, intersect(parent_box, clip) if parent_box else clip)
                    if hit:
                        targets.append({"id": ident, "parent": parent, "label": label(n, r),
                                        "visibleBox": bounds(shown), "hitBox": bounds(hit),
                                        "hitSlop": slop, "source": "fabric-frame-plus-hitSlop-parent-clipped"})
                        occupied.append(shown)
                if n.get("text") and n.get("textContainer") is None:
                    texts.append((n, r, shown, alpha))
                    occupied.append(shown)
                if n.get("input"):
                    occupied.append(shown)
            scroll_clip = "ScrollView" in n["host"] and r
            visit(ident, intersect(clip, r) if r and (scroll_clip or s.get("overflow") in {"hidden", "scroll"}) else clip,
                  blocked or s.get("pointerEvents") in {"none", "box-only"}, alpha)

    visit(None, screen, False, 1)

    bars, native_text = [], []
    for a in ax_nodes:
        kind = a.get("kind")
        raw = box(a.get("rect"))
        r = intersect(raw, screen)
        if not r:
            continue
        if kind in BARS and 8 <= r[3]-r[1] <= h*0.20 and r[2]-r[0] >= w*0.5:
            bars.append({"kind": kind, "label": a.get("label") or a.get("identifier"), "box": bounds(r),
                         "heightPct": round(100 * (r[3]-r[1]) / h, 2)})
            occupied.append(r)
        if kind in ACTIONS and a.get("enabled") is not False and a.get("hittable") is not False:
            if not any(area(intersect(r, t["visibleBox"])) >= 0.85 * min(area(r), area(t["visibleBox"]))
                       and (t["label"] == a.get("label") or area(r) >= 0.6 * area(t["visibleBox"]))
                       and area(r) <= 1.65 * area(t["visibleBox"]) for t in targets):
                targets.append({"id": "ax:" + a.get("ref", str(len(targets))), "parent": "ax:" + str(a.get("parentIndex")),
                                "label": a.get("label") or a.get("identifier") or kind, "visibleBox": bounds(r),
                                "hitBox": None, "source": "accessibility-frame-only"})
                occupied.append(r)
        if kind == "text" and a.get("label"):
            if not any(n.get("text") == a["label"] and area(intersect(r, shown)) >= area(r)*0.7
                       for n, _, shown, _ in texts):
                native_text.append({"label": a["label"], "box": bounds(r), "font": "not exposed by AX"})
                occupied.append(r)

    layers_by_id = {layer["id"]: layer for layer in layers}
    for layer in layers:
        fill = color(layer["fill"])
        if not fill:
            continue
        ancestor = layer["parent"]
        while ancestor is not None:
            underneath = layers_by_id.get(ancestor)
            if underneath and color(underneath["fill"]) is not None:
                if color(underneath["fill"]) == fill and fill[3] == 255 and underneath["opacity"] == layer["opacity"] == 1:
                    find("identical-ancestor-fill", layer["box"], id=layer["id"], underneath=ancestor)
                break
            ancestor = nodes[ancestor]["parent"]
    for i, surface in enumerate(layers):
        fill = color(surface["fill"])
        if not fill or fill[3] != 255 or surface["opacity"] < 1:
            continue
        ancestors = set()
        p = surface["parent"]
        while p is not None:
            ancestors.add(p)
            p = nodes[p]["parent"]
        for underneath in layers[:i]:
            underfill = color(underneath["fill"])
            underbox = underneath["box"]
            if (underneath["id"] not in ancestors and underfill and underfill[3] * underneath["opacity"] < 255
                    and area(intersect(underbox, surface["box"])) >= area(underbox)*0.98):
                find("opaque-over-translucent-fill-candidate", underbox, id=surface["id"], underneath=underneath["id"])

    def text_metrics(n, r, shown, alpha, measured=True):
        text = n["text"]
        style = styles[n["id"]]
        size_known = style.get("fontSize")
        size = size_known or 14
        scale = (tree.get("window") or {}).get("fontScale", 1)
        if n.get("allowFontScaling") is False:
            scale = 1
        elif (cap := n.get("maxFontSizeMultiplier")) and cap >= 1:
            scale = min(scale, cap)
        effective = round(size * scale, 2)
        entry = {**style, "fontSize": size_known, "effectiveSizePtEstimate": effective if size_known else None,
                 "fontWeight": style.get("fontWeight") or "normal", "fontFamily": style.get("fontFamily") or "platform-default"}
        census[json.dumps(entry, sort_keys=True)] += 1
        details = {"id": n["id"], "text": text[:100]}
        if size_known and effective < 12:
            find("small-text", shown, **details, sizePtEstimate=effective)
        if not measured:
            return
        if area(shown) < area(r) - 2:
            find("text-frame-clipped", shown, **details, originalBox=bounds(r))
        if n.get("numberOfLines") and needed_lines(text, r[2]-r[0], effective) > n["numberOfLines"]:
            find("truncation-candidate", shown, **details, numberOfLines=n["numberOfLines"], evidence="estimated glyph widths")
        if safe and area(intersect(shown, body)) < area(shown) - 2:
            find("text-in-unsafe-band", shown, **details)
        if key_box and intersect(shown, key_box):
            find("text-behind-keyboard", shown, **details)
        fg = color(style.get("color"))
        if fg:
            l, t, rr, b = shown
            crop = pixels[int(t*sy):math.ceil(b*sy), int(l*sx):math.ceil(rr*sx)]
            if crop.size:
                samples = crop.reshape(-1, 3)
                bg = np.median(samples, axis=0)
                if np.max(np.abs(bg - fg[:3])) <= 3:
                    bg = None
                if bg is not None:
                    blend = np.array(fg[:3]) * (alpha*fg[3]/255) + bg * (1-alpha*fg[3]/255)
                    ratio = contrast(blend, bg)
                    threshold = 3 if effective >= 24 or (effective >= 18.66 and str(style.get("fontWeight")) in {"bold","700","800","900"}) else 4.5
                    if ratio < threshold:
                        find("low-contrast-candidate", shown, **details, ratio=ratio, threshold=threshold,
                             evidence="declared foreground vs screenshot median background")

    census = Counter()
    for n, r, shown, alpha in texts:
        text_metrics(n, r, shown, alpha)
    for n in nodes.values():
        if n.get("text") and (paragraph := visible.get(n.get("textContainer"))) and n["id"] in styles:
            text_metrics(n, paragraph, paragraph, 1, measured=False)

    siblings = defaultdict(list)
    for t in targets:
        r = t["visibleBox"]
        hit = t["hitBox"]
        y = (r[1]+r[3])/2
        t["reach"] = "hard" if y < h/3 else "stretch" if y < h*0.45 else "easy"
        t["visibleSizePt"] = [round(r[2]-r[0], 2), round(r[3]-r[1], 2)]
        t["hitSizePt"] = [round(hit[2]-hit[0], 2), round(hit[3]-hit[1], 2)] if hit else None
        if not hit or min(t["hitSizePt"]) < 44:
            if min(t["visibleSizePt"]) < 44 or hit:
                find("small-hit-area" if hit else "small-ax-frame-hit-unknown", hit or r, target=t["label"], id=t["id"])
        if safe and area(intersect(r, body)) < area(r) - 2:
            find("target-in-unsafe-band", r, target=t["label"], id=t["id"])
        if key_box and intersect(r, key_box):
            find("target-behind-keyboard", r, target=t["label"], id=t["id"])
        siblings[t["parent"]].append(t)
    button_groups = []
    for parent, group in siblings.items():
        if len(group) > 1:
            button_groups.append({"parent": parent, "labels": [t["label"] for t in group],
                                  "spacing": gaps_for([t["visibleBox"] for t in group])})
        for i, a in enumerate(group):
            for b in group[i+1:]:
                ar, br = a["hitBox"] or a["visibleBox"], b["hitBox"] or b["visibleBox"]
                if min(a["hitSizePt"] or a["visibleSizePt"]) < 44 or min(b["hitSizePt"] or b["visibleSizePt"]) < 44:
                    if gap(ar, br) < 8:
                        find("crowded-targets", ar, targets=[a["label"], b["label"]], gapPt=round(gap(ar, br), 2))

    for i, (n, _, shown, _) in enumerate(texts):
        for m, _, other, _ in texts[i+1:]:
            overlap = intersect(shown, other)
            if overlap and area(overlap) > min(area(shown), area(other))*0.18:
                find("text-frame-overlap-candidate", overlap, ids=[n["id"],m["id"]], texts=[n["text"][:50],m["text"][:50]])
    heights = sorted((bar["box"][1], bar["box"][3]) for bar in bars)
    end, total = 0, 0
    for top, bottom in heights:
        total += max(0, bottom-max(top,end))
        end = max(end,bottom)
    return {
        "version": 1, "surface": "phone", "viewportPoints": [w,h], "theme": tree.get("theme"),
        "fontScale": (tree.get("window") or {}).get("fontScale"), "safeAreaInsetsPt": safe,
        "keyboardBox": bounds(key_box), "reactHosts": len(nodes), "visibleReactHosts": len(visible),
        "occludedStackScreenIds": sorted(covered),
        "typeCensus": [{**json.loads(key), "count": count} for key, count in census.most_common()],
        "nativeTextWithoutStyle": native_text,
        "hierarchy": [{"id": key, "parent": nodes[key]["parent"], "host": nodes[key]["host"],
                       "box": bounds(r)} for key,r in visible.items()],
        "spacing": gaps_for(list(dict.fromkeys(tuple(r) for r in occupied))),
        "targets": targets, "thumbReach": dict(Counter(t["reach"] for t in targets)),
        "buttonGroups": button_groups, "layersPaintOrder": layers,
        "bars": bars, "barsHeightPct": round(100*total/h, 2),
        "systemReservedHeightPct": round(100*(safe["top"]+safe["bottom"])/h, 2) if safe else None,
        "emptyRectangles": empty_rectangles(body, occupied + ([key_box] if key_box else [])),
        "findings": findings, "findingCounts": dict(Counter(f["kind"] for f in findings)),
    }


def annotate(shot, report, path):
    im = shot.copy()
    draw = ImageDraw.Draw(im, "RGBA")
    w, h = report["viewportPoints"]
    sx, sy = im.width/w, im.height/h
    scaled = lambda r: (r[0]*sx, r[1]*sy, r[2]*sx, r[3]*sy)
    draw.rectangle(scaled((0, 0, w, h/3)), fill=(255, 153, 0, 22))
    if safe := report["safeAreaInsetsPt"]:
        draw.rectangle(scaled((0, 0, w, safe["top"])), fill=(220, 35, 52, 46))
        draw.rectangle(scaled((0, h-safe["bottom"], w, h)), fill=(220, 35, 52, 46))
    if keyboard := report["keyboardBox"]:
        draw.rectangle(scaled(keyboard), fill=(60, 116, 191, 40))
    for t in report["targets"]:
        draw.rectangle(scaled(t["hitBox"] or t["visibleBox"]), outline=(0, 141, 126, 255), width=max(1, int(sx)))
    bad = {"small-hit-area", "low-contrast-candidate", "text-frame-clipped", "truncation-candidate", "target-behind-keyboard"}
    flagged = [f for f in report["findings"] if f["box"] and f["kind"] in bad]
    for f in flagged:
        r = scaled(f["box"])
        draw.rectangle(r, outline=(221, 52, 55, 255), width=max(2, int(sx)))
    footer = f'{len(report["targets"])} touch targets  •  {len(flagged)} outlined findings'
    banner = Image.new("RGB", (im.width, im.height + round(28*sy)), (27, 31, 33))
    banner.paste(im)
    ImageDraw.Draw(banner).text((round(10*sx), im.height+round(5*sy)), footer, font=font(round(12*sy)), fill=(255,255,255))
    banner.save(path)


def main():
    tree, ax, shot, out = map(Path, sys.argv[1:])
    image = Image.open(shot).convert("RGB")
    report = analyze(json.loads(tree.read_text()), json.loads(ax.read_text())["data"], image)
    (out / "phone-measurement.json").write_text(json.dumps(report, indent=2) + "\n")
    annotate(image, report, out / "annotated.png")
    print(f"{out}: {report['visibleReactHosts']} visible hosts, {len(report['targets'])} targets, {len(report['findings'])} findings")


if __name__ == "__main__":
    main()
