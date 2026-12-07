"""Locate an invented media-picker tile by two adjacent blocks beneath a broad color bar."""
import sys
from PIL import Image


def color(value):
    return tuple(bytes.fromhex(value))


def same(one, two):
    return max(abs(a - b) for a, b in zip(one, two)) <= 5


def run_centers(row, wanted, minimum):
    start = None
    for x, actual in enumerate((*row, None)):
        if actual is not None and same(actual, wanted):
            if start is None:
                start = x
        elif start is not None:
            if x - start >= minimum:
                yield (start + x) // 2
            start = None


def locate(image, left, right, header):
    width, height = image.size
    photo_width = width // 3
    xs = [list(image.crop((0, y, width, y + 1)).getdata()) for y in range(height)]
    pairs = []
    for y in range(140, height - 45, 3):
        left_centers = list(run_centers(xs[y], left, photo_width // 6))
        if not left_centers:
            continue
        right_centers = list(run_centers(xs[y], right, photo_width // 6))
        for a in left_centers:
            if not any(photo_width // 4 <= b - a <= photo_width * 3 // 4 for b in right_centers):
                continue
            if any(
                same(xs[above][a], header) and same(xs[above][a + photo_width // 3], header)
                for above in range(max(0, y - photo_width), y - 20, 3)
                if a + photo_width // 3 < width
            ):
                pairs.append((a, y))
    if len(pairs) < 5:
        return None
    x = pairs[len(pairs) // 2][0]
    y = pairs[len(pairs) // 2][1]
    if any(abs(other_x - x) > 12 or abs(other_y - y) > photo_width for other_x, other_y in pairs):
        return None
    return x, y


with Image.open(sys.argv[1]) as source:
    point = locate(source.convert("RGB"), *(color(value) for value in sys.argv[2:5]))
if point is None:
    sys.exit("Could not identify exactly one invented swatch; did not choose any photo")
print(*point)
