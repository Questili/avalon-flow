#!/usr/bin/env python3
"""Measure visible Fabric hosts with native accessibility and screenshot corroboration."""
import json
import math
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path
from functools import lru_cache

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


def perimeter_background(pixels, rect, sx, sy):
    l, t, r, b = rect
    crop = pixels[max(0, round(t*sy)):round(b*sy), max(0, round(l*sx)):round(r*sx)]
    if min(crop.shape[:2], default=0) < 4:
        return None
    depth = max(1, round(min(crop.shape[:2]) * .08))
    border = np.concatenate((crop[:depth].reshape(-1, 3), crop[-depth:].reshape(-1, 3),
                             crop[depth:-depth, :depth].reshape(-1, 3),
                             crop[depth:-depth, -depth:].reshape(-1, 3)))
    # Avoid inventing an intermediate colour across mixed surfaces.
    bins, counts = np.unique(border // 8, axis=0, return_counts=True)
    winner = int(counts.argmax())
    if counts[winner] / len(border) < .7:
        return None
    return np.median(border[np.all(border // 8 == bins[winner], axis=1)], axis=0)


def painted_ink(pixels, rect, sx, sy, ink, background):
    left, top, right, bottom = rect
    crop = pixels[max(0, round(top*sy)):round(bottom*sy), max(0, round(left*sx)):round(right*sx)]
    if min(crop.shape[:2], default=0) < 4 or np.max(np.abs(ink-background)) < 8:
        return False
    distance_to_ink = np.max(np.abs(crop-ink), axis=2)
    distance_to_background = np.max(np.abs(crop-background), axis=2)
    return np.count_nonzero((distance_to_ink <= 18) & (distance_to_background >= 5)
                            & (distance_to_ink < distance_to_background)) >= 3


def front_sheet(nodes, ax_nodes):
    modal_hosts = {"RNSSheetHost", "RCTModalHostView", "RNSModalScreen"}
    grabber = next((a for a in ax_nodes if a.get("role") == "_UIGrabber" and box(a.get("rect"))), None)
    dimming = any(a.get("role") == "UIDimmingView" or a.get("identifier") == "PopoverDismissRegion"
                  for a in ax_nodes)
    def visible_chain(n):
        while n:
            if n.get("hidden") or n.get("activityMode") == "detached" or n["style"].get("display") == "none":
                return False
            n = nodes.get(n.get("parent"))
        return True

    modal = next((n for n in reversed(list(nodes.values()))
                  if visible_chain(n) and (n.get("modal") or
                      n["host"] in modal_hosts and (dimming or grabber or n["host"] == "RCTModalHostView"))), None)
    if not modal:
        return None, None, None
    root = modal["id"]
    def descendant(n):
        while n:
            if n["id"] == root:
                return True
            n = nodes.get(n.get("parent"))
        return False

    # Native sheet views can report sheet-local coordinates. Only use absolute
    # geometry after matching a unique named AX anchor to its Fabric host.
    if modal["host"] == "RNSSheetHost":
        axis = []
        for n in nodes.values():
            name, r = n.get("label") or n.get("text"), box(n.get("rect"))
            if not name or not r or not descendant(n):
                continue
            matches = [a for a in ax_nodes if a.get("label") == name and a.get("hittable") is not False]
            if len(matches) != 1 or not (b := box(matches[0].get("rect"))):
                continue
            if abs(r[0]-b[0]) <= 3 and abs((r[3]-r[1])-(b[3]-b[1])) <= 4:
                offset = b[1]-r[1]
                if not grabber or abs((box(grabber["rect"])[1] + 12) - offset) < 50:
                    axis.append(round(offset))
        offset, count = Counter(axis).most_common(1)[0] if axis else (None, 0)
        if count < len(axis) / 2:
            offset = None
    else:
        offset = 0
    floor = box(grabber["rect"])[1] if grabber else None
    return root, offset, floor


REPO = Path(__file__).resolve().parents[4]
MOBILE = REPO / "apps/mobile"


@lru_cache(maxsize=1)
def token_reference():
    css = (MOBILE / "global.css").read_text()
    tailwind_theme = MOBILE / "node_modules/tailwindcss/theme.css"
    tailwind = tailwind_theme.read_text() if tailwind_theme.is_file() else ""
    metro = (MOBILE / "metro.config.js").read_text()
    rem = re.search(r"polyfills:\s*\{\s*rem:\s*([.0-9]+)", metro)
    rem = float(rem[1]) if rem else None
    def sizes(source, name, unit):
        return {float(n) for n in re.findall(r"^\s*--" + name + r":\s*([.0-9]+)" + unit + r"\s*;", source, re.M)}
    spacing = sizes(tailwind, "spacing", "rem")
    utilities = {rem * step * index / 2 for step in spacing for index in range(1, 97)} if rem else set()
    forms = (MOBILE / "src/features/chats/connections/KinConnectionFormScreens.tsx").read_text()
    form_gaps = {float(n) for n in re.findall(r"contentContainerStyle=\{\{[^}]*\bgap:\s*([.0-9]+)", forms)}
    rhythm = sorted(utilities)
    authored = set()
    for path in ("components/ui/FormSection.tsx", "features/chats/components/KinMessageBubble.tsx"):
        primitive = (MOBILE / "src" / path).read_text()
        authored.update(float(n) for n in re.findall(r"rounded-\[([.0-9]+)px\]", primitive))
    radii = sorted(authored | ({rem * step for step in sizes(tailwind, "radius-[a-z0-9]+", "rem")} if rem else set()))
    return {"spacing": rhythm, "gap": sorted(utilities | form_gaps), "radius": [*radii, "pill"],
            "type": sorted(sizes(css, "text-[a-z0-9]+", "px")),
            "weight": sorted({400, *map(int, re.findall(r"font-weight:\s*(\d+);", css))})}


@lru_cache(maxsize=1)
def initials_tones():
    faces = (REPO / "packages/client-runtime/src/kin/kinFaces.ts").read_text()
    tones = faces.split("export const KIN_INITIALS_TONES = [", 1)[-1].split("] as const", 1)[0]
    return set(re.findall(r'"(#[0-9a-f]{6})"', tones))


def rgb(value):
    c = color(value)
    return "#%02x%02x%02x" % tuple(c[:3]) if c and c[3] == 255 else None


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
    alert = next((n for n in reversed(ax_nodes)
                  if str(n.get("role")).startswith("_UIAlertController") and box(n.get("rect"))), None)
    if alert is not None:
        # UIKit alerts own the front plane. Dimmed React content is not a text sample.
        def alert_branch(n):
            index = n.get("index")
            seen = set()
            while index in ax_tree and index not in seen:
                if index == alert.get("index"):
                    return True
                seen.add(index)
                index = ax_tree[index].get("parentIndex")
            return False
        ax_nodes = [n for n in ax_nodes if alert_branch(n)]
    findings = []
    nodes = {n["id"]: n for n in tree["nodes"]}
    source = tree.get("reviewSource", {})
    nodes = {ident: {**n, "modal": n.get("modal") or source.get(str(n.get("nativeTag")), {}).get("modal")}
             for ident, n in nodes.items()}
    children = defaultdict(list)
    for n in nodes.values():
        children[n["parent"]].append(n)
    tones = initials_tones()
    def avatar_initial(n):
        if n.get("allowFontScaling") is not False or n.get("numberOfLines") != 1:
            return False
        if not 1 <= len(n.get("text", "").strip()) <= 3:
            return False
        p = nodes.get(n["parent"])
        if not p or not (r := box(p.get("rect"))) or len(children[p["id"]]) != 1:
            return False
        style = p["style"]
        w0, h0 = r[2] - r[0], r[3] - r[1]
        return (abs(w0 - h0) <= 1 and abs((style.get("borderRadius") or 0) * 2 - w0) <= 1
                and rgb(style.get("backgroundColor")) in tones)

    avatar_text = {n["id"] for n in nodes.values() if avatar_initial(n)}
    avatar_shells = {nodes[ident]["parent"] for ident in avatar_text}

    front, modal_offset, modal_floor = front_sheet(nodes, ax_nodes) if alert is None else (None, None, None)
    if front is not None:
        def front_branch(n):
            while n:
                if n["id"] == front:
                    return True
                n = nodes.get(n.get("parent"))
            return False
        nodes = {key: {**n, "parent": None if key == front else n["parent"]}
                 for key, n in nodes.items() if front_branch(n)}
        if nodes[front]["host"] == "RNSSheetHost":
            # The host's own rect is in the presenting screen's space.
            nodes[front] = {**nodes[front], "rect": None}
        if modal_offset is not None and modal_offset != 0:
            for n in nodes.values():
                if n.get("rect"):
                    n["rect"] = {**n["rect"], "y": n["rect"]["y"] + modal_offset}
        if modal_offset is None:
            safe, body = None, screen
        ax_nodes = [n for n in ax_nodes if n.get("hittable") is not False and
                    (not modal_floor or (box(n.get("rect")) or (0, 0))[1] >= modal_floor - 2)]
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
    review_text = []
    sx, sy = shot.width / w, shot.height / h
    pixels = np.asarray(shot).astype(np.int16)

    def find(kind, r, **details):
        findings.append({"kind": kind, "box": bounds(r), **details})

    def label(n, r):
        if n.get("label") or n.get("text"):
            return n.get("label") or n["text"]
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

    if alert is None:
        visit(None, screen, False, 1)
    if front is not None and modal_offset is None:
        # Local sheet frames cannot be joined to screen-space AX targets.
        targets.clear()

    # UIKit paints the title outside Fabric. A 21 pt title measures about 25 pt high;
    # the default Home label is only 20.7 pt. Measure the frame, not an inferred font.
    for bar in ax_nodes:
        if bar.get("role") != "RNSStackNavigationBar" or "index" not in bar:
            continue
        direct = [n for n in ax_nodes if n.get("parentIndex") == bar["index"]
                  and intersect(box(n.get("rect")), screen)]
        searches = [n for n in direct if n.get("role") == "UISearchBarTextField" or
                    (n.get("kind") == "button" and n.get("label") == "Search")]
        if not searches:
            continue
        for n in searches[1:]:
            find("duplicate-header-search", box(n["rect"]), text=n.get("label"))
        for n in ax_nodes:
            if (n.get("parentIndex") != bar["index"] and n.get("hittable") is not False
                    and n.get("kind") in {"search", "text-field", "textfield"}
                    and (n.get("label") or "").startswith("Search ")
                    and intersect(box(n.get("rect")), screen)):
                find("duplicate-page-search", box(n["rect"]), text=n["label"])
        labels = [n for n in direct if n.get("role") == "UILabel" and n.get("label")]
        if labels:
            # Subtitles (for example, a client count) intentionally use smaller text.
            title = max(labels, key=lambda n: n["rect"]["height"])
            height = title["rect"]["height"]
            if height < 24:
                find("small-navigation-title", box(title["rect"]), text=title["label"],
                     evidence=f"Title frame is {height:.1f} pt high; expected at least 24 pt.")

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

    def review_node(n, r, name=None, default_role="region"):
        ident = n.get("id")
        facts = source.get(str(n.get("nativeTag")), {})
        role = n.get("role") or default_role
        name = name or n.get("label") or n.get("text")
        if not name and ident in nodes:
            queue = list(children[ident])
            while queue:
                child = queue.pop(0)
                if child["id"] not in visible:
                    continue
                name = child.get("label") or child.get("text")
                if name:
                    break
                queue.extend(children[child["id"]])
        return {"name": " ".join(str(name or "").split())[:100], "role": role,
                "box": bounds((r[0], r[1], r[2]-r[0], r[3]-r[1])),
                "primary": facts.get("primary", False), "destructive": facts.get("destructive", False)}

    def ancestors(n):
        while n:
            yield n
            n = nodes.get(n.get("parent"))

    def is_scroll_content(n):
        return any("ScrollView" in p["host"] for p in ancestors(nodes.get(n.get("parent"))))

    contrasts = {}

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
        if size_known and n["id"] not in avatar_text:
            role = source.get(str(n.get("nativeTag")), {}).get("textRole")
            heading = {"display": 1, "largeTitle": 1, "title": 2, "headline": 3}.get(role)
            if not heading and n.get("role") in {"header", "heading"}:
                heading = 2
            element = review_node(n, shown, text, "text")
            if heading:
                element["role"] = f"heading level {heading}"
            face = font(round(effective * 3))
            _, top, _, bottom = face.getbbox("H", anchor="ls")
            element["capHeight"] = round((bottom - top) / 3, 1)
            if measured and needed_lines(text, r[2]-r[0], effective) == 1:
                ascent, descent = face.getmetrics()
                element["baseline"] = round((r[1] + r[3]) / 2 + (ascent - descent) / 6, 1)
            review_text.append((n, {"element": element, "size": effective, "baseSize": size_known,
                "weight": entry["fontWeight"], "color": style.get("color", "unknown"),
                **({"heading": heading} if heading else {}),
                "badge": role == "micro" and bool((n.get("testID") or "").lower().find("badge") >= 0)}))

        if size_known and effective < 12 and n["id"] not in avatar_text:
            find("small-text", shown, **details, sizePtEstimate=effective)
        if not measured:
            return
        scroll_content = is_scroll_content(n)
        # Content clipped by an ordinary scrolling edge is not a text-size break.
        if not scroll_content and area(shown) < area(r) - 2:
            find("text-frame-clipped", shown, **details, originalBox=bounds(r))
        if n.get("numberOfLines") and needed_lines(text, r[2]-r[0], effective) > n["numberOfLines"]:
            find("truncation-candidate", shown, **details, numberOfLines=n["numberOfLines"], evidence="estimated glyph widths")
        if safe and not scroll_content and area(intersect(shown, body)) < area(shown) - 2:
            find("text-in-unsafe-band", shown, **details)
        if key_box and (front is None or modal_offset is not None) and intersect(shown, key_box):
            find("text-behind-keyboard", shown, **details)
        fg = color(style.get("color"))
        bg = perimeter_background(pixels, shown, sx, sy) if fg and (front is None or modal_offset is not None) else None
        if bg is not None:
            blend = np.array(fg[:3]) * (alpha*fg[3]/255) + bg * (1-alpha*fg[3]/255)
            if not painted_ink(pixels, shown, sx, sy, blend, bg):
                return
            ratio = contrast(blend, bg)
            threshold = 3 if effective >= 24 or (effective >= 18.66 and str(style.get("fontWeight")) in {"bold","700","800","900"}) else 4.5
            contrasts[n["id"]] = {"ratio": ratio, "minimum": threshold}
            if ratio < threshold and not any(p.get("disabled") for p in ancestors(n)):
                find("low-contrast-candidate", shown, **details, ratio=ratio, threshold=threshold,
                     evidence="declared foreground corroborated by local raster ink; background from the perimeter")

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
        native_control = t["source"] == "accessibility-frame-only"
        fabric = nodes.get(t["id"])
        if (safe and (native_control or (fabric and not is_scroll_content(fabric))) and
                area(intersect(r, body)) < area(r) - 2):
            find("target-in-unsafe-band", r, target=t["label"], id=t["id"])
        if key_box and (front is None or modal_offset is not None) and intersect(r, key_box):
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

    body_texts = [item for item in texts if item[0]["id"] not in avatar_text]
    for i, (n, _, shown, _) in enumerate(body_texts):
        for m, _, other, _ in body_texts[i+1:]:
            overlap = intersect(shown, other)
            if overlap and area(overlap) > min(area(shown), area(other))*0.18:
                find("text-frame-overlap-candidate", overlap, ids=[n["id"],m["id"]], texts=[n["text"][:50],m["text"][:50]])
    heights = sorted((bar["box"][1], bar["box"][3]) for bar in bars)
    end, total = 0, 0
    for top, bottom in heights:
        total += max(0, bottom-max(top,end))
        end = max(end,bottom)
    text_by_id = {n["id"]: t["element"] for n, t in review_text if n.get("textContainer") is None}
    target_by_id, feedback = {}, []
    for t in targets:
        ident, r = t["id"], t["visibleBox"]
        n = nodes.get(ident, {})
        name = t["label"] if t["label"] not in {n.get("host"), n.get("testID")} else None
        element = review_node(n, r, name, "text input" if n.get("input") else "control")
        if not n:
            element["role"] = next((a.get("kind") for a in ax_nodes
                if "ax:" + a.get("ref", "") == ident), None) or "control"
        facts = source.get(str(n.get("nativeTag")), {})
        element["control"] = True
        element["iconOnly"] = not any(c["id"] in text_by_id for c in children[ident]) and not n.get("input")
        target_by_id[ident] = element
        feedback.append({"element": element, "inferred": True, "pressed": facts.get("pressed", "unknown"),
                         "hover": facts.get("hover", "not applicable"),
                         "focusVisible": facts.get("focusVisible", "not applicable"),
                         "longPress": facts.get("longPress", "unknown" if "onLongPress" in n.get("onPressLike", []) else None),
                         "evidence": (facts["evidence"] if facts.get("evidence", "").startswith("Inferred from source") else
                                      "Inferred from source (not observed): " + facts.get("evidence", "Native host feedback not exposed"))})

    def representative(n):
        ident = n["id"]
        if ident in target_by_id:
            return target_by_id[ident]
        if ident in text_by_id:
            return text_by_id[ident]
        if n.get("disabled") and n.get("role") == "button":
            return {**review_node(n, visible[ident]), "control": True}
        kids = [c for c in children[ident] if c["id"] in visible]
        if len(kids) == 1 and not color(n["style"].get("backgroundColor")):
            return representative(kids[0])
        return review_node(n, visible[ident])

    review_rows, review_groups, icons, fills = [], [], [], []
    for ident, r in visible.items():
        n = nodes[ident]
        kids = [c for c in children[ident] if c["id"] in visible and c["style"].get("position") != "absolute"
                and c["id"] not in avatar_text | avatar_shells]
        members = [representative(c) for c in kids]
        if len(members) > 1:
            parent = review_node(n, r)
            review_rows.append({"parent": parent, "members": members})
            review_groups.append({"parent": parent, "members": [m for m in members if m.get("control") and
                m["role"] in {"button", "control", "link"}]})
        if ("SymbolView" in n["host"] or "SymbolModule" in n["host"] or n["host"] in {"RNSVGSvgView", "RNSVGSvgViewAndroid", "RNSVGSvgViewIOS"}):
            parent_target = target_by_id.get(n["parent"], {})
            icons.append(review_node(n, r, parent_target.get("name"), "icon"))

    scrolls = [(ident, shown) for ident, shown in visible.items() if "ScrollView" in nodes[ident]["host"]
               and any((b := box(c.get("rect"))) and b[3] > shown[3] + 2 for c in children[ident])]
    for layer in layers:
        ident, r = layer["id"], layer["box"]
        n = nodes[ident]
        if not (fill := color(layer["fill"])) or fill[3] < 255 or layer["opacity"] < 1:
            continue
        native_bar = next((b for b in bars if b["kind"] != "status-bar" and
                           area(intersect(b["box"], r)) >= 0.98 * max(area(r), area(b["box"]))), None)
        is_sheet = n.get("role") == "dialog" and r[3] >= h - 3 and (r[3]-r[1]) < h * 0.8
        is_bar = native_bar or n.get("role") == "toolbar"
        if (is_sheet or is_bar) and any(key != ident and area(intersect(shown, r)) >= area(r) * .5
                                        for key, shown in scrolls):
            fills.append({"kind": "opaque-scroll-fill",
                          "element": review_node(n, r, (native_bar or {}).get("label"), "toolbar" if is_bar else "sheet"),
                          "detail": "solid bar or sheet overlaps a scroll viewport; check whether the background should show through"})
        outer = layers_by_id.get(n["parent"])
        radius = layer.get("borderRadius") or 0
        if (outer and 4 <= radius < min(r[2]-r[0], r[3]-r[1]) / 2 and not ident in target_by_id
                and not outer.get("borderRadius") and fill != color(outer["fill"])
                and sum(abs(a-b) for a,b in zip(r, outer["box"])) <= 4):
            fills.append({"kind": "square-corner-fill", "element": review_node(n, r),
                          "detail": f"{radius} pt rounded surface sits in an equally sized square, differently painted wrapper"})

    for f in findings:
        ident = f.get("id")
        if f.get("box") and ident in nodes:
            f["reviewElement"] = review_node(nodes[ident], f["box"], f.get("target") or f.get("text"))
        elif ident in target_by_id:
            f["reviewElement"] = target_by_id[ident]

    review = {"siblingSets": review_rows, "groupSets": review_groups,
              "text": [t for _, t in review_text], "controls": list(target_by_id.values()),
              "icons": icons, "feedback": feedback, "fills": fills}
    def to_box(r):
        return [r[0], r[1], round(r[2]-r[0], 2), round(r[3]-r[1], 2)]

    def element_for(n, r, role, name=None):
        ident = n.get("testID") or n.get("label") or n.get("text") or name
        key = f"{role}:{ident}" if ident else f"frame:{n.get('id', role)}"
        return {"key": key, "name": str(ident or role)[:100], "box": to_box(r)}

    scales, design_text, design_controls, design_regions, skeleton, colour_uses = [], [], [], [], [], []
    def use(element, scale, value, inventory_only=False):
        if value not in (0, None, "", "none"):
            scales.append({**element, "scale": scale, "value": value, "inventoryOnly": inventory_only})

    token_names = defaultdict(list)
    appearance = tree.get("theme")
    for tone in tones:
        token_names[tone].append("avatar-initials")
    palette = json.loads((MOBILE / "generated-uniwind-default-theme-variables.json").read_text()).get(appearance, {})
    for token, value in palette.items():
        if c := rgb(value):
            token_names[c].append(token)

    def design_facts(n):
        return source.get(str(n.get("nativeTag")), {})

    blocked_description_ids = {ident for n in nodes.values() if n.get("disabled")
                               for ident in str(design_facts(n).get("describedBy") or "").split()}
    for n, r, shown, _ in texts:
        ident = n["id"]
        text = n["text"]
        row = next((parent for parent in ancestors(nodes.get(n["parent"])) if parent.get("action")
                    or parent.get("role") in {"row", "listitem"}), None)
        facts = design_facts(n)
        s = styles[ident]
        size = s.get("fontSize")
        element = element_for(n, shown, "text")
        face = next((t for node, t in review_text if node["id"] == ident), {})
        effective = face.get("size")
        disabled_notice = next((p for p in ancestors(nodes.get(n["parent"])) if p.get("disabled")), None)
        desc = (n.get("testID") in blocked_description_ids or facts.get("textRole") == "disabledExplanation" or
                bool(disabled_notice and len(text.strip()) >= 20 and
                     text.rstrip().endswith((".", "!", "?", "。", "！", "？")) and
                     text.strip() == (disabled_notice.get("label") or "").strip()))
        t = {**element, "full": text, "disabledExplanation": desc,
             "evidence": "native-estimate", "prose": False}
        if ident in avatar_text:
            use(element, "palette", rgb(s.get("color")))
            continue
        if effective:
            t["font"] = effective
            use(element, "type", size)
            weight = str(face.get("weight", "normal"))
            use(element, "weight", int(weight) if weight.isdigit() else {"normal": 400, "bold": 700}.get(weight))
        if ident in contrasts:
            t["contrast"] = contrasts[ident]
        use(element, "palette", rgb(s.get("color")))
        # Non-Latin shaping and attributed runs require native line measurements.
        plain = text.isascii() and not any(c.get("textContainer") == ident for c in children[ident])
        if plain and size and effective and r[2]-r[0] >= 12:
            measure = font(round(effective * 3))
            capacity = 3*(r[2]-r[0])
            limit = n.get("numberOfLines")
            if isinstance(limit, int) and limit > 1 and needed_lines(text, r[2]-r[0], effective) > limit:
                t["clip"] = "ellipsised" if n.get("ellipsizeMode") != "clip" else "clipped"
            if limit == 1 and n.get("ellipsizeMode") in (None, "tail") and measure.getlength(text) > capacity:
                end = 0
                for index in range(1, min(len(text), 512)):
                    if measure.getlength(text[:index] + "…") > capacity:
                        break
                    end = index
                t["clip"] = "ellipsised"
                if end > 0 and row:
                    t.update(row=str(row["id"]), siblings=str(row["parent"]), visible=text[:end].rstrip() + "…")
            if len(text) >= 50 and not row and not n.get("numberOfLines") and facts.get("textRole") in {"body", "footnote"}:
                lines = [""]
                for word in text.split():
                    line = (lines[-1] + " " + word).strip()
                    if lines[-1] and measure.getlength(line) > capacity:
                        lines.append(word)
                    else:
                        lines[-1] = line
                t.update(prose=True, lines=lines)
        design_text.append(t)

    def surface_fill_ratio(r):
        l, t, rr, b = r
        if (front is not None and modal_offset is None) or l < 6 or t < 6 or rr >= w-6 or b >= h-6 or rr-l < 80 or b-t < 60:
            return None
        pairs = []
        for part in (.35, .5, .65):
            xx, yy = l+(rr-l)*part, t+(b-t)*part
            for ix, iy, ox, oy in ((xx, t+5, xx, t-5), (l+5, yy, l-5, yy), (rr-5, yy, rr+5, yy)):
                pairs.append(contrast(pixels[round(iy*sy), round(ix*sx)], pixels[round(oy*sy), round(ox*sx)]))
        return float(np.median(pairs))

    layer_ids = set(layers_by_id)
    for ident, r in visible.items():
        n = nodes[ident]
        facts = design_facts(n)
        s = {**n["style"], **facts.get("fields", {})}
        element = element_for(n, r, n.get("role") or n["host"])
        if facts.get("skeleton") and (ident in layer_ids or n.get("testID")):
            skeleton.append(element)
        if n.get("role") in {"header", "dialog", "alert"} or n.get("testID"):
            surface_ratio = surface_fill_ratio(r) if ident in layer_ids and n.get("role") != "header" else None
            design_regions.append({**element, **({"fillRatio": surface_ratio} if surface_ratio else {})})
        if ident in layer_ids or n.get("action"):
            for key in ("backgroundColor", "borderColor"):
                use(element, "palette", rgb(s.get(key)))
            for radius in set(s.get(key) for key in ("borderRadius", "borderTopLeftRadius", "borderTopRightRadius",
                              "borderBottomLeftRadius", "borderBottomRightRadius")):
                if isinstance(radius, (int, float)):
                    use(element, "radius", "pill" if radius >= min(r[2]-r[0], r[3]-r[1])/2 else radius)
            for value in set(s.get(key) for key in ("padding", "paddingHorizontal", "paddingVertical", "paddingTop",
                             "paddingRight", "paddingBottom", "paddingLeft", "gap", "rowGap", "columnGap")):
                if isinstance(value, (int, float)) and value >= 2:
                    use(element, "spacing", value)
            shadow = layers_by_id.get(ident, {}).get("shadow") or {}
            if shadow:
                use(element, "elevation", json.dumps(shadow, sort_keys=True, separators=(",", ":")))
        if len(children[ident]) > 1:
            for value in {s.get("gap"), s.get("rowGap"), s.get("columnGap")}:
                if isinstance(value, (int, float)) and value > 0:
                    use(element, "gap", value)
        if "Symbol" in n["host"] or "SvgView" in n["host"]:
            size = round(max(r[2]-r[0], r[3]-r[1]), 1)
            use(element, "icon-size", size, size > 48 and not any(p.get("action") for p in ancestors(n)))
            view_width = facts.get("svgWidth") or 0
            strokes = {design_facts(c).get("strokeWidth") for c in children[ident]}
            if view_width > 0:
                for stroke in strokes:
                    if stroke:
                        use(element, "icon-stroke", round(24 * stroke / view_width, 2))

    def docked(n):
        for p in ancestors(n):
            if "ScrollView" in p["host"]:
                return False
            if p["style"].get("position") == "absolute" and (b := box(p.get("rect"))):
                if b[3]-b[1] <= 100 and (b[3] >= h-74 or b[1] <= 74):
                    return True
        return False

    for target in targets:
        n = nodes.get(target["id"], {})
        r = target["visibleBox"]
        label = target["label"]
        element = {**element_for(n, r, "control", label), "name": label}
        f = design_facts(n)
        design_controls.append({**element, "enabled": True,
              "evidence": "fabric-props" if n else "accessibility-frame",
              "docked": docked(n),
              "focused": bool(n.get("input") and key_box and any(a.get("focused") and a.get("label") == label for a in ax_nodes))})
        bg = rgb(n.get("style", {}).get("backgroundColor"))
        if bg and (bg == rgb(palette.get("--color-danger")) or bg == rgb(palette.get("--color-primary"))):
            danger = bg == rgb(palette.get("--color-danger"))
            intentional = f.get("destructive") or re.search(r"\b(delete|remove|discard|revoke|disconnect|retire|end access)\b", label, re.I)
            colour_uses.append({**element, "ink": bg, "family": "danger" if danger else "accent",
                 "intent": "danger" if intentional else "selected" if f.get("selected") else
                           "primary" if f.get("primary") else "unknown" if not f else "neutral"})

    design = {"version": 1, "surface": "phone", "width": w, "height": h,
              "fontScale": (tree.get("window") or {}).get("fontScale"), "theme": appearance,
              "scales": scales, "text": design_text, "controls": design_controls, "colour": colour_uses,
              "regions": design_regions, "skeleton": skeleton,
              "geometryUnknown": front is not None and modal_offset is None,
              "tokens": {**token_reference(), "palette": list(token_names) if appearance else []},
              "tokenNames": dict(token_names),
              "unavailable": ["Native font layout, symbol weight and hit dispatch are not exposed by Fabric",
                              "Palette reference is the bundled default; custom themes need a separately supplied reference",
                              "Native elevations and icon measurements are inventories without an approved scale",
                              "Avatar initials with matching circular source tones are not body text",
                              "Native contrast needs local raster ink near the declared foreground; rejection is unknown, not a pass",
                              "Clipping against an ordinary scroll boundary is not a text-size break"] +
                             (["UIKit alert: AX positions only; background Fabric layout not used"] if alert is not None else []) +
                             (["No absolute front-sheet AX anchor"] if front is not None and modal_offset is None else []) +
                             (["Keyboard bounds not supplied"] if not key_box else [])}
    if safe:
        design["safe"] = to_box(body)
    if key_box and (front is None or modal_offset is not None):
        design["keyboard"] = to_box(key_box)
    return {
        "version": 1, "surface": "phone", "viewportPoints": [w,h], "theme": tree.get("theme"),
        "reviewInput": review, "design": design,
        "fontScale": (tree.get("window") or {}).get("fontScale"), "safeAreaInsetsPt": safe,
        "keyboardBox": bounds(key_box), "reactHosts": len(nodes), "visibleReactHosts": len(visible),
        "occludedStackScreenIds": sorted(covered), "frontSheetId": front, "sheetOffsetPt": modal_offset,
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
