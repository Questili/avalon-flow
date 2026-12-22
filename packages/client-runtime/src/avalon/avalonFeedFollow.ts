/**
 * Whether the chat feed follows its end, and where the "New messages" pill counts from. As in the
 * coding thread's timeline follow, only the person's own scroll lets go; the list's position
 * reports only bring following back once the person has left the end and returned.
 */
export interface AvalonFeedFollow {
  readonly following: boolean;
  /** Let go, and the list has since reported leaving the end; reaching it again follows. */
  readonly away: boolean;
  /** "Load earlier" is prepending a page; the list keeps the reader's place, even at the end. */
  readonly holding: boolean;
  /** The latest seq the reader has had on screen; later messages from others light the pill. */
  readonly seenSeq: number;
  /** The latest touch began while following the end. */
  readonly grabbedAtEnd: boolean;
}

export type AvalonFeedFollowEvent =
  /** The list's own position report: after a layout, a late measure, a re-pin or a scroll. */
  | { readonly type: "end-check"; readonly isAtEnd: boolean }
  /** The person scrolled away from the end (wheel, touch, key, scrollbar). `seq`: the latest shown. */
  | { readonly type: "navigated"; readonly seq: number }
  /** Rows came on screen; `seq` is the latest they show. */
  | { readonly type: "seen"; readonly seq: number }
  | { readonly type: "page-start" }
  /** `added`: the page brought messages, so the reader now sits above them, not at the end. */
  | { readonly type: "page-settled"; readonly added: boolean }
  /** A touch began; it ends a page's hold without letting go of the end. */
  | { readonly type: "drag-begin" }
  /**
   * The touch that just ended carried the keyboard (iOS interactive dismissal). Its frames read as
   * leaving the end, since the list lowers its offset as the keyboard follows the finger.
   */
  | { readonly type: "keyboard-dragged" }
  | { readonly type: "jump-to-end" }
  /** The chat brings a message it was opened on into view; like a scroll, it lets go of the end. */
  | { readonly type: "land"; readonly seq?: number };

/** What the chat held when it opened counts as seen. */
export const initialAvalonFeedFollow = (latestSeq: number): AvalonFeedFollow => ({
  following: true,
  away: false,
  holding: false,
  seenSeq: latestSeq,
  grabbedAtEnd: true,
});

export const avalonFollowsEnd = (state: AvalonFeedFollow) => state.following && !state.holding;

/**
 * Following, and the list reads off its end: re-pin, since the list skips it during its opening
 * scroll. Not while a finger or the keyboard is `moving` the list: mid-animation the list still
 * counts the keyboard's inset, so a re-pin would throw it back up to where the keyboard ended.
 */
export const avalonRepinsEnd = (state: AvalonFeedFollow, isAtEnd: boolean, moving = false) =>
  !isAtEnd && !moving && avalonFollowsEnd(state);

/** Longest a keyboard move lasts; a finished event that never comes can't hold the re-pin past it. */
export const AVALON_KEYBOARD_SETTLE_MS = 1000;

/** The keyboard is moving: it began at `since` and hasn't said it finished, nor run out of time. */
export const avalonKeyboardMoving = (since: number | null, now: number) =>
  since !== null && now - since < AVALON_KEYBOARD_SETTLE_MS;

/**
 * The reader let go of the end: a drag, or the list moving up with its content unchanged (VoiceOver,
 * a scroll command). Not the keyboard closing, which lowers the offset the same way on iOS.
 */
export const avalonLeftEndByHand = (at: {
  readonly atEnd: boolean;
  readonly dragging: boolean;
  readonly movedUp: boolean;
  readonly keyboardMoving: boolean;
}) => !at.atEnd && (at.dragging || (at.movedUp && !at.keyboardMoving));

/**
 * Whether the reader is at the end. A control that hides there (the round button, "New messages")
 * makes `room` under the last row; reaching that room is arriving, so the room goes before the
 * finger scrolls into it. `released` is the content length when it went: until the list measures
 * the smaller content, the reader still counts as there.
 */
export const avalonFeedAtEnd = (
  list: {
    readonly isAtEnd: boolean;
    readonly distanceFromEnd: number;
    readonly contentLength: number;
  },
  room: number,
  released: number | null,
) => list.isAtEnd || list.distanceFromEnd <= room || list.contentLength === released;

/** Returns `state` itself when nothing changes, so scroll events cost no render. */
export function resolveAvalonFeedFollow(
  state: AvalonFeedFollow,
  event: AvalonFeedFollowEvent,
): AvalonFeedFollow {
  switch (event.type) {
    case "end-check":
      if (state.following) return state;
      if (event.isAtEnd) return state.away ? { ...state, following: true, away: false } : state;
      return state.away ? state : { ...state, away: true };
    case "navigated":
      if (!state.following && !state.holding) return state;
      return {
        ...state,
        following: false,
        away: state.following ? false : state.away,
        holding: false,
        seenSeq: state.following ? Math.max(state.seenSeq, event.seq) : state.seenSeq,
      };
    case "seen":
      return event.seq <= state.seenSeq ? state : { ...state, seenSeq: event.seq };
    case "page-start":
      return state.holding ? state : { ...state, holding: true };
    case "page-settled":
      if (!state.holding) return state;
      return event.added
        ? { ...state, holding: false, following: false, away: true }
        : { ...state, holding: false };
    case "drag-begin": {
      const grabbedAtEnd = state.following;
      return state.holding || grabbedAtEnd !== state.grabbedAtEnd
        ? { ...state, holding: false, grabbedAtEnd }
        : state;
    }
    case "keyboard-dragged":
      return state.grabbedAtEnd && !avalonFollowsEnd(state)
        ? { ...state, following: true, away: false, holding: false }
        : state;
    case "land": {
      const seenSeq = event.seq === undefined ? state.seenSeq : Math.max(state.seenSeq, event.seq);
      return state.following || state.holding || seenSeq !== state.seenSeq
        ? { ...state, following: false, away: false, holding: false, seenSeq }
        : state;
    }
    case "jump-to-end":
      return avalonFollowsEnd(state) && !state.away
        ? state
        : { ...state, following: true, away: false, holding: false };
  }
}
