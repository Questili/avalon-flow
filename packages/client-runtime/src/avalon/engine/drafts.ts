import type { AvalonEngineDraftView } from "@t3tools/contracts/avalonEngine";
import type { AvalonEngineDraftPulse } from "@t3tools/contracts/avalonEngineBuild";
import { msg, type M } from "gt-i18n";
import { useEffect, useEffectEvent, useRef } from "react";

/** A Space nobody uses yet: where they are listed, and on each. */
export const AVALON_NOT_LIVE_YET = msg({ context: "a Space nobody uses yet" })`Not live yet`;

/** The role a draft or a ready-made Space is looked at in until another is picked. */
export const AVALON_DRAFT_OWNER = "__owner__";

/**
 * Hears what someone else does to a draft that is open here. `saved` says its text changed, and not
 * only its check or that it went live.
 */
export function useAvalonDraftMoves(
  pulse: AvalonEngineDraftPulse | null,
  moved: (pulse: AvalonEngineDraftPulse, saved: boolean) => void,
) {
  const last = useRef<AvalonEngineDraftPulse | null>(null);
  const tell = useEffectEvent(moved);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reacts to the host's live word of a draft others are working on
  useEffect(() => {
    if (pulse === null) return;
    const before = last.current;
    last.current = pulse;
    if (before === null) return;
    const saved = before.rev !== pulse.rev;
    if (
      saved ||
      before.checking !== pulse.checking ||
      before.live !== pulse.live ||
      before.hasCard !== pulse.hasCard
    )
      tell(pulse, saved);
  }, [pulse]);
}

/** Once a draft open here is gone, reads again what is listed, so it isn't there either. */
export function useAvalonDraftGone(gone: boolean, refreshShown: () => void) {
  const refresh = useEffectEvent(refreshShown);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reacts to the host's word that someone else discarded it
  useEffect(() => {
    if (gone) refresh();
  }, [gone]);
}

const COPY = {
  changedBy: (name: string) => msg`${{ name }} changed this. The sample records started again.`,
  changed: msg("This was changed. The sample records started again."),
  newSpace: (clean: string) =>
    msg({
      context: "chat box carrying the user's words for a new Space",
    })`I'd like a new Space to keep track of: ${{ clean }}`,
  changeDraft: (space: string) =>
    msg({
      context: "chat box, the person finishes the sentence",
    })`In the "${{ space }}" Space, which isn't live yet, please change `,
  changeLive: (space: string) =>
    msg({
      context: "chat box, the person finishes the sentence",
    })`In the "${{ space }}" Space, please change `,
  fix: (space: string) =>
    msg`The change waiting in "${{ space }}" doesn't work yet. Please fix it, then ask me to publish it.`,
} as const;

/** Throwing a draft away, asked once, and what anyone else looking at it reads then. */
export const AVALON_DRAFT_DISCARD = {
  action: msg({ context: "button, throws a Space's draft away" })`Discard`,
  title: msg("Discard this Space?"),
  detail: msg("This can't be undone."),
  /** For one that would change a live Space. */
  titleChanges: msg("Discard this change?"),
  gone: msg("This was discarded"),
} as const;

/** Said over a draft that someone else changed while it was open here. */
export const avalonDraftChanged = (m: M, pulse: AvalonEngineDraftPulse) =>
  m(pulse.savedBy === null ? COPY.changed : COPY.changedBy(pulse.savedBy.name));

/** Its last check found a fault, which an agent fixes: a person only needs to know that it waits. */
export const avalonDraftIsWrong = (
  draft: Pick<AvalonEngineDraftView, "card" | "problems" | "report">,
) =>
  draft.card === null &&
  (draft.problems.length > 0 || (draft.report !== undefined && draft.report.result !== "passed"));
export const AVALON_DRAFT_WRONG = msg("This doesn't work yet.");
/** Hands it to an agent, who reads the report itself. */
export const avalonDraftFixAsk = (m: M, name: string): string => m(COPY.fix(name));

/** What asks for a new Space, in the person's own words. */
export const avalonNewSpaceAsk = (m: M, words: string): string => m(COPY.newSpace(words.trim()));
/** Starts the chat that changes how a Space works, which the person finishes. */
export const avalonChangeRulesAsk = (m: M, name: string, draft: boolean): string =>
  m(draft ? COPY.changeDraft(name) : COPY.changeLive(name));
