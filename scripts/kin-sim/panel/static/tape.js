// The tape timeline: three lanes (requests, stream items, answers) and a playhead; click or drag
// to seek.
import { formatSpan } from "./logic.js";

const LANES = { request: 0, item: 1, exit: 2 };

export function createTimeline({ onSeek }) {
  const canvas = document.getElementById("timeline");
  let entries = [];
  let at = 0;
  let end = 0;

  const colors = () => {
    const style = getComputedStyle(document.documentElement);
    return {
      request: style.getPropertyValue("--accent").trim(),
      item: style.getPropertyValue("--muted").trim(),
      exit: style.getPropertyValue("--live").trim(),
      line: style.getPropertyValue("--line").trim(),
      head: style.getPropertyValue("--fault").trim(),
    };
  };

  function draw() {
    const ratio = window.devicePixelRatio || 1;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width === 0) return;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    const context = canvas.getContext("2d");
    context.scale(ratio, ratio);
    context.clearRect(0, 0, width, height);
    const palette = colors();
    const laneHeight = height / 3;
    context.fillStyle = palette.line;
    for (let lane = 1; lane < 3; lane++) context.fillRect(0, lane * laneHeight, width, 1);
    if (entries.length === 0) return;
    const x = (t) => 6 + (end === 0 ? 0 : (t / end) * (width - 12));
    for (const entry of entries) {
      const lane = LANES[entry.kind];
      if (lane === undefined) continue;
      context.globalAlpha = entry.t <= at ? 1 : 0.45;
      context.fillStyle = palette[entry.kind];
      context.fillRect(Math.round(x(entry.t)) - 1, lane * laneHeight + 6, 2, laneHeight - 12);
    }
    context.globalAlpha = 1;
    context.fillStyle = palette.head;
    context.fillRect(Math.round(x(at)) - 1, 0, 2, height);
  }

  const seekFrom = (event) => {
    if (entries.length === 0) return;
    const rect = canvas.getBoundingClientRect();
    const share = Math.max(0, Math.min(1, (event.clientX - rect.left - 6) / (rect.width - 12)));
    at = Math.round(share * end);
    draw();
    return at;
  };

  let dragging = false;
  canvas.addEventListener("pointerdown", (event) => {
    if (entries.length === 0) return;
    dragging = true;
    canvas.setPointerCapture(event.pointerId);
    seekFrom(event);
  });
  canvas.addEventListener("pointermove", (event) => {
    if (dragging) seekFrom(event);
  });
  canvas.addEventListener("pointerup", (event) => {
    if (!dragging) return;
    dragging = false;
    const t = seekFrom(event);
    if (t !== undefined) onSeek(t);
  });
  new ResizeObserver(draw).observe(canvas);

  return {
    set(nextEntries, nextAt) {
      entries = nextEntries;
      end = entries.at(-1)?.t ?? 0;
      at = nextAt ?? 0;
      draw();
    },
    setAt(nextAt) {
      if (dragging) return;
      at = nextAt;
      draw();
    },
    label: () => (entries.length === 0 ? "" : `${formatSpan(at)} / ${formatSpan(end)}`),
    redraw: draw,
  };
}
