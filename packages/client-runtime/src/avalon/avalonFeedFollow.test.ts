import { describe, expect, it } from "vite-plus/test";

import {
  initialAvalonFeedFollow,
  avalonFeedAtEnd,
  avalonKeyboardMoving,
  avalonLeftEndByHand,
  AVALON_KEYBOARD_SETTLE_MS,
  avalonFollowsEnd,
  avalonRepinsEnd,
  resolveAvalonFeedFollow,
  type AvalonFeedFollow,
  type AvalonFeedFollowEvent,
} from "./avalonFeedFollow.ts";

const run = (
  events: ReadonlyArray<AvalonFeedFollowEvent>,
  from: AvalonFeedFollow = initialAvalonFeedFollow(40),
) => events.reduce(resolveAvalonFeedFollow, from);

const left = { type: "end-check", isAtEnd: false } as const;
const reached = { type: "end-check", isAtEnd: true } as const;
const landed = { type: "land" } as const;
const scrolled = (seq = 40) => ({ type: "navigated", seq }) as const;

describe("resolveAvalonFeedFollow", () => {
  it.each<{ name: string; events: ReadonlyArray<AvalonFeedFollowEvent>; follows: boolean }>([
    // A chat opened fresh follows until the person scrolls; the list's own reports can't let go.
    { name: "opened", events: [], follows: true },
    { name: "a layout or late measure reads off the end", events: [left], follows: true },
    { name: "off the end, then re-pinned", events: [left, reached, left], follows: true },
    {
      name: "a page added nothing",
      events: [{ type: "page-start" }, left, { type: "page-settled", added: false }],
      follows: true,
    },
    { name: "the person scrolled", events: [scrolled()], follows: false },
    { name: "the person scrolled and left the end", events: [scrolled(), left], follows: false },
    {
      name: "the person scrolled back to the end",
      events: [scrolled(), left, reached],
      follows: true,
    },
    // The scroll's own frame can still read the end before the list moves.
    {
      name: "the person scrolled; the list still reads the end",
      events: [scrolled(), reached],
      follows: false,
    },
    { name: "the pill's jump", events: [scrolled(), left, { type: "jump-to-end" }], follows: true },
    {
      name: "a prepended page leaves the reader above",
      events: [{ type: "page-start" }, { type: "page-settled", added: true }],
      follows: false,
    },
    {
      name: "above a prepended page, back at the end",
      events: [{ type: "page-start" }, { type: "page-settled", added: true }, reached],
      follows: true,
    },
    // Opened on a card above the end: the end's re-pin must not take the reader back down.
    { name: "opened on a card", events: [landed], follows: false },
    {
      name: "opened on a card; the list still reads the end",
      events: [landed, reached],
      follows: false,
    },
    {
      name: "opened on a card, then back at the end",
      events: [landed, left, reached],
      follows: true,
    },
  ])("$name → follows $follows", ({ events, follows }) => {
    expect(avalonFollowsEnd(run(events))).toBe(follows);
  });

  it("re-pins a following list that reads off its end, never one the person scrolled away", () => {
    expect(avalonRepinsEnd(run([left]), false)).toBe(true);
    expect(avalonRepinsEnd(run([left]), true)).toBe(false);
    expect(avalonRepinsEnd(run([scrolled()]), false)).toBe(false);
    expect(avalonRepinsEnd(run([{ type: "page-start" }]), false)).toBe(false);
    expect(avalonRepinsEnd(run([left, landed]), false)).toBe(false);
  });

  it("leaves the end to a finger or a moving keyboard, which carry the list there themselves", () => {
    expect(avalonRepinsEnd(run([left]), false, true)).toBe(false);
    expect(avalonRepinsEnd(run([left]), false, false)).toBe(true);
  });

  it("arrives on entering the room a hiding control makes, and stays there until it goes", () => {
    const list = (distanceFromEnd: number, contentLength = 1000) => ({
      isAtEnd: distanceFromEnd === 0,
      distanceFromEnd,
      contentLength,
    });
    expect(avalonFeedAtEnd(list(49), 48, null)).toBe(false);
    expect(avalonFeedAtEnd(list(48), 48, null)).toBe(true);
    // The room is going but not yet measured: the reader is still at the end.
    expect(avalonFeedAtEnd(list(30), 0, 1000)).toBe(true);
    expect(avalonFeedAtEnd(list(30, 952), 0, 1000)).toBe(false);
  });

  it("counts only messages that arrive after the person scrolled away", () => {
    // Opened on seq 40; 41-49 arrive while it follows, then the person scrolls up.
    const away = run([left, scrolled(49), left]);
    expect(away.seenSeq).toBe(49);
    expect(run([{ type: "seen", seq: 12 }], away)).toBe(away);
    expect(run([{ type: "seen", seq: 52 }], away).seenSeq).toBe(52);
    // Opening on a row after a cached backlog catches seenSeq up so held messages don't light the pill.
    expect(run([{ type: "land", seq: 58 }]).seenSeq).toBe(58);
  });

  it("holds the place through a page at the end, and a drag lets go of the hold", () => {
    const loading = run([{ type: "page-start" }]);
    expect(avalonFollowsEnd(loading)).toBe(false);
    expect(avalonFollowsEnd(run([{ type: "drag-begin" }], loading))).toBe(true);
    expect(avalonFollowsEnd(run([scrolled()], loading))).toBe(false);
  });

  it("returns the same state when nothing changes, so scroll events don't re-render", () => {
    const start = initialAvalonFeedFollow(9);
    expect(run([reached], start)).toBe(start);
    expect(run([left], start)).toBe(start);
    expect(run([{ type: "drag-begin" }], start)).toBe(start);
    expect(run([{ type: "jump-to-end" }], start)).toBe(start);
    expect(run([{ type: "seen", seq: 9 }], start)).toBe(start);
    const away = run([scrolled(9), left], start);
    expect(run([left], away)).toBe(away);
    expect(run([scrolled(9)], away)).toBe(away);
  });

  it("counts the keyboard as moving only until it settles, even if its finished event never comes", () => {
    expect(avalonKeyboardMoving(null, 5_000)).toBe(false);
    expect(avalonKeyboardMoving(5_000, 5_000 + 200)).toBe(true);
    expect(avalonKeyboardMoving(5_000, 5_000 + AVALON_KEYBOARD_SETTLE_MS)).toBe(false);
  });

  it("lets go of the end for a finger or a scroll up, never for the keyboard closing", () => {
    const off = { atEnd: false, dragging: false, movedUp: true, keyboardMoving: false };
    expect(avalonLeftEndByHand(off)).toBe(true);
    expect(avalonLeftEndByHand({ ...off, keyboardMoving: true })).toBe(false);
    expect(avalonLeftEndByHand({ ...off, keyboardMoving: true, dragging: true })).toBe(true);
    expect(avalonLeftEndByHand({ ...off, atEnd: true, dragging: true })).toBe(false);
    expect(avalonLeftEndByHand({ ...off, movedUp: false })).toBe(false);
  });

  it("keeps the end through a drag that carried the keyboard closed (iOS), not through a scroll", () => {
    // The finger travels over the list before it reaches the keyboard, and the list lowers its
    // offset as the keyboard follows: every frame reads as the person leaving the end.
    const closing = [{ type: "drag-begin" }, scrolled(41), left] as const;
    const reply = { type: "seen", seq: 42 } as const;
    expect(avalonFollowsEnd(run([...closing, { type: "keyboard-dragged" }]))).toBe(true);
    expect(avalonFollowsEnd(run([...closing, { type: "keyboard-dragged" }, reached, reply]))).toBe(
      true,
    );
    // A drag that reads earlier messages, keyboard open or not, still lets go.
    expect(avalonFollowsEnd(run(closing))).toBe(false);
    // Reading back, then closing the keyboard with a later drag, keeps the reader's place.
    const reading = run([{ type: "drag-begin" }, scrolled(41), left]);
    expect(avalonFollowsEnd(run([...closing, { type: "keyboard-dragged" }], reading))).toBe(false);
  });

  it("re-pins a drag-closed keyboard's list once the keyboard settles, however far the drag scrolled", () => {
    // A long drag: the finger scrolls the list a real distance, then carries the keyboard down.
    const drag: ReadonlyArray<AvalonFeedFollowEvent> = [
      { type: "drag-begin" },
      ...Array.from({ length: 30 }, () => scrolled(41)),
      left,
    ];
    const closed = run([...drag, { type: "keyboard-dragged" }, left]);
    expect(avalonFollowsEnd(closed)).toBe(true);
    // While the keyboard hides, the keyboard list carries the end; once it settles, re-pin.
    expect(avalonRepinsEnd(closed, false, true)).toBe(false);
    expect(avalonRepinsEnd(closed, false, false)).toBe(true);
    // Lifting above the keyboard is a real scroll: no re-pin, and later messages count.
    const read = run(drag);
    expect(avalonRepinsEnd(read, false, false)).toBe(false);
    expect(avalonFollowsEnd(run([{ type: "end-check", isAtEnd: false }], read))).toBe(false);
  });
});
