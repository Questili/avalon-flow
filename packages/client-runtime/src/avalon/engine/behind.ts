// What a number on a page counts, opened in place of the page's own lists.
import type { AvalonEngineListBlock, AvalonEnginePageView } from "@t3tools/contracts/avalonEngine";
import { useState } from "react";

import type { AvalonBehindLook } from "./lookTypes.ts";

/** One of its lists before the host has said what is in it. */
const unread = ({
  block,
  kind,
  label,
}: AvalonBehindLook["lists"][number]): AvalonEngineListBlock => ({
  _tag: "list",
  id: block,
  label,
  kind,
  views: ["rows"],
  columns: [],
  can: [],
  rows: [],
  count: 0,
  empty: "",
  later: true,
});

export interface AvalonBehindState {
  /** The page to draw: while a number is pressed, its records stand where the page's lists do. */
  readonly page: AvalonEnginePageView;
  readonly pressed: AvalonBehindLook | null;
  /** The pressed number's lists. */
  readonly lists: ReadonlyArray<AvalonEngineListBlock>;
  /** Pressed again, a number lets go. */
  readonly press: (behind: AvalonBehindLook) => void;
  readonly clear: () => void;
}

/** Which number of a page is pressed. Clearing it gives the page its own lists back as they were. */
export function useAvalonBehind(page: AvalonEnginePageView): AvalonBehindState {
  const place = JSON.stringify([page.space.space, page.screen.id, page.about?.row.id]);
  const [held, setHeld] = useState<{
    readonly place: string;
    readonly pressed: AvalonBehindLook;
    readonly lists: ReadonlyArray<AvalonEngineListBlock>;
  } | null>(null);
  const on = held?.place === place ? held : null;
  return {
    page:
      on === null
        ? page
        : { ...page, blocks: [...page.blocks.filter((one) => one._tag !== "list"), ...on.lists] },
    pressed: on?.pressed ?? null,
    lists: on?.lists ?? NONE,
    press: (pressed) =>
      setHeld(
        on?.pressed.key === pressed.key
          ? null
          : { place, pressed, lists: pressed.lists.map(unread) },
      ),
    clear: () => setHeld(null),
  };
}
const NONE: ReadonlyArray<AvalonEngineListBlock> = [];
