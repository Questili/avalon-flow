const MOVE_MS = 200;
const EASE_OUT = "cubic-bezier(0.22, 1, 0.36, 1)";
/** How long a tick stands before its row goes, however fast the host is. */
const BEAT_MS = 250;
/** How long after a save the page may take to show it. */
const LAND_MS = 3000;

/** The records this person just changed. Nobody else's changes, and no first load, move a row. */
const acted = new Map<string, { readonly leaves: number; until: number }>();

/** Lets the row of `id` close, or open, once the page no longer has it, or has it back. */
export function avalonRowActs(id: string, how: { readonly beat: boolean }): () => void {
  const mine = {
    leaves: performance.now() + (how.beat ? BEAT_MS : 0),
    until: Number.POSITIVE_INFINITY,
  };
  acted.set(id, mine);
  return () => {
    mine.until = performance.now() + LAND_MS;
  };
}

interface Left {
  readonly id: string | undefined;
  readonly node: HTMLElement;
  readonly parent: HTMLElement;
  readonly before: Element | null;
  readonly after: Element | null;
  readonly height: number;
}
let left: Array<Left> = [];
let came: Array<HTMLElement> = [];

const ROW = "[data-avalon-row]";
const idOf = (node: HTMLElement) =>
  node.dataset.avalonRow ?? node.querySelector<HTMLElement>(ROW)?.dataset.avalonRow;

/**
 * A ref for a list's row, and for what heads or holds its rows. When one leaves the page by this
 * person's own hand it goes back where it stood and closes, so what is under it follows.
 */
export function avalonRow(node: HTMLElement | null) {
  if (node === null) return;
  if (expecting()) {
    if (left.length + came.length === 0) queueMicrotask(move);
    came.push(node);
  }
  return () => {
    const parent = node.parentElement;
    if (parent === null || !expecting()) return;
    if (left.length + came.length === 0) queueMicrotask(move);
    left.push({
      id: idOf(node),
      node,
      parent,
      before: node.previousElementSibling,
      after: node.nextElementSibling,
      height: node.getBoundingClientRect().height,
    });
  };
}

function expecting() {
  const now = performance.now();
  for (const [id, one] of acted) if (one.until < now) acted.delete(id);
  return acted.size > 0 && !matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Runs once React has made the change and before it is painted. */
function move() {
  const [gone, added] = [left, came];
  [left, came] = [[], []];
  const now = performance.now();
  const ids = [...gone.map((one) => one.id), ...added.map(idOf)];
  const mine = ids.flatMap((id) => (id === undefined ? [] : (acted.get(id) ?? [])));
  if (mine.length === 0) return;
  // One clock for all of it, so a row that takes the freed place opens as the other closes.
  const timing: KeyframeAnimationOptions = {
    duration: MOVE_MS,
    delay: Math.max(0, ...mine.map((one) => one.leaves - now)),
    easing: EASE_OUT,
    fill: "both",
  };
  for (const one of gone) {
    // Still there: moved by React, or inside a group that was just put back whole.
    if (one.node.isConnected || !one.parent.isConnected) continue;
    if (one.after?.parentElement === one.parent) one.after.before(one.node);
    else if (one.before?.parentElement === one.parent) one.before.after(one.node);
    else one.parent.prepend(one.node);
    close(one.node, one.height, timing);
  }
  for (const node of added) {
    const { parentElement: parent } = node;
    // A list or a lane that is itself new shows its rows at once.
    if (parent === null || [...parent.children].every((one) => added.includes(one as HTMLElement)))
      continue;
    if (getComputedStyle(node).display === "table-row") continue;
    const open = node.animate(
      [shut(node), { height: `${node.offsetHeight}px`, opacity: 1, overflow: "clip" }],
      timing,
    );
    open.onfinish = () => open.cancel();
  }
}

/** No height, and none of the gap its list leaves between rows. */
const shut = (node: HTMLElement): Keyframe => ({
  height: 0,
  minHeight: 0,
  borderBlockWidth: 0,
  marginBottom: `${-(Number.parseFloat(getComputedStyle(node.parentElement!).rowGap) || 0)}px`,
  opacity: 0,
  overflow: "clip",
});

function close(node: HTMLElement, height: number, timing: KeyframeAnimationOptions) {
  node.inert = true;
  for (const one of [node, ...node.querySelectorAll<HTMLElement>(ROW)])
    one.removeAttribute("data-avalon-row");
  if (getComputedStyle(node).display === "table-row") {
    // A table row is as tall as what is in it, so an empty one closes in its place.
    const gap = document.createElement("tr");
    const cell = gap.appendChild(document.createElement("td"));
    cell.colSpan = node.querySelectorAll("td").length;
    cell.style.padding = "0";
    const { delay = 0 } = timing;
    if (delay === 0) node.replaceWith(gap);
    else node.animate([], delay).onfinish = () => node.replaceWith(gap);
    cell.animate([{ height: `${height}px` }, { height: 0 }], timing).onfinish = () => {
      node.remove();
      gap.remove();
    };
    return;
  }
  node.animate(
    [{ height: `${height}px`, opacity: 1, overflow: "clip" }, shut(node)],
    timing,
  ).onfinish = () => node.remove();
}
