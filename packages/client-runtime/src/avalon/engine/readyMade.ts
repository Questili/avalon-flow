import type { AvalonEngineDraftCard } from "@t3tools/contracts/avalonEngine";
import type { AvalonEngineStarter } from "@t3tools/contracts/avalonEngineBuild";
import { msg } from "gt-i18n";

import { AVALON_NOT_LIVE_YET } from "./drafts.ts";

export const AVALON_READY_MADE_COPY = {
  newSpace: msg("New Space"),
  add: msg("Add"),
  adding: msg({ context: "a ready-made Space is being added" })`Adding`,
  /** In the box for a Space of their own: one thing any group might keep. */
  askExample: msg("For example, equipment and who has it"),
  /** Between that box and the ready-made ones. */
  orReady: msg("Or add a ready-made one"),
  send: msg("Ask Chief of staff"),
  open: msg("Open"),
  draft: AVALON_NOT_LIVE_YET,
  archived: msg({ context: "state of a Space put away" })`Archived`,
  notAdded: msg("This Space wasn't added. Choose it again in New Space."),
  comesWith: (names: string) => msg`Comes with ${{ names }}.`,
  hostOlder: msg("Update Avalon Flow on your company's computer first."),
  /** True as well where the company has some, none of them open to this person. */
  ownersAdd: msg("You have no Spaces yet. An owner can open one to you."),
} as const;

/**
 * What a New Space can start from: the ready-made ones not in use, and with `drafts` everything
 * already being built. One in use is never offered again.
 */
export function avalonReadyMade(
  starters: ReadonlyArray<AvalonEngineStarter>,
  drafts: ReadonlyArray<AvalonEngineDraftCard> = [],
) {
  const offered = starters.filter((one) => one.status !== "live");
  // One nobody changed is added from its own row, so its leftover draft isn't listed as well.
  const listedDrafts = drafts.filter(
    (draft) => !offered.some((one) => one.space === draft.draftId),
  );
  return { drafts: listedDrafts, offered };
}
