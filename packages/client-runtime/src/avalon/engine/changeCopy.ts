import type { AvalonEngineDraftView } from "@t3tools/contracts/avalonEngine";
import { msg, type M } from "gt-i18n";
import { AVALON_READ_COPY, avalonFailure } from "../avalonAnswers.ts";
import type { AvalonWorkReadState } from "../avalonWorkForms.ts";

/** A change to a live Space, from waiting to undone, said alike on the web and the phone. */
export const AVALON_ENGINE_CHANGE_COPY = {
  reviewDraft: msg("Review draft"),
  discardDraft: msg("Discard draft"),
  reviewUpdate: msg("Review update"),
  keep: msg("Keep current version"),
  workOut: msg("Work out with an agent"),
  offer: (name: string) => msg`Update ${{ name }}?`,
  automatic: (name: string) => msg`${{ name }} updated`,
  waitsStopsSaving: msg("Review the pending change first."),
  review: msg({ context: "button, opens a change to a Space to read and publish it" })`Review`,
  /** While the host tries it on what is there. */
  checking: msg("Checking your records…"),
  checkingNew: msg("Checking that it works."),
  wrong: msg("This change doesn't work yet. Nothing has changed."),
  changesIn: (name: string) => msg`What changes in ${{ name }}`,
  publishNew: (name: string) => msg`Publish ${{ name }}?`,
  /** Over what is removed, moved, kept as theirs or in need of a look. */
  goes: msg("What you have now"),
  who: msg("Who can see or do what"),
  itself: msg("What it does by itself"),
  inYourName: msg("What it does in your name"),
  all: msg({ context: "row that opens everything a change does" })`All changes`,
  update: (name: string) =>
    msg({ context: "button, puts a change to a Space live" })`Update ${{ name }}`,
  publish: msg({ context: "button, puts a new Space live" })`Publish`,
  why: msg("Why this change (optional)"),
  sayWhy: msg({ context: "menu row, opens a box for why a Space is changed" })`Add a note`,
  /** It isn't what they read any more: this is how it is now. */
  moved: msg("This changed while you were reading. Here is how it is now."),
  by: (name: string) => msg`By ${{ name }}`,
  updated: (name: string) => msg`${{ name }} is updated`,
  asItWas: (name: string) => msg`${{ name }} is as it was`,
  goBack: (version: number) => msg`Go back to version ${{ version }}`,
  /** Under the question, before any of it happens. */
  goBackForAll: (name: string) =>
    msg`This changes ${{ name }} at once for everyone who uses it. What people wrote in it is kept.`,
  goBackUndoes: msg("These changes go away"),
  goBackRedoes: msg("These changes come back"),
  goBackWaits: msg(
    "Another change is waiting. It isn't part of this and keeps waiting, so read it again before you publish it.",
  ),
  goingBack: (version: number) =>
    msg`Going back to version ${{ version }}. You can leave, and it carries on.`,
  wentBack: (version: number) => msg`Went back to version ${{ version }}.`,
  wentBackMore: (count: number) => msg`And ${{ count }} more, listed with this version.`,
  /** Above who would see what was written while they couldn't. */
  goBackAnyway: msg("Go back anyway?"),
  goOn: msg({ context: "button, goes back to an earlier version of a Space" })`Go back`,
  sameAsLive: msg("This is what is live now."),
};

const SAID_AT_ONCE = 3;
/** What going back changed for people, worst first, for the notice that says it is done. */
export const avalonWentBackSays = (m: M, says: ReadonlyArray<string>) => {
  const more = says.length - SAID_AT_ONCE;
  return [
    ...says.slice(0, SAID_AT_ONCE),
    ...(more > 0 ? [m(AVALON_ENGINE_CHANGE_COPY.wentBackMore(more))] : []),
  ].join(" ");
};

export function avalonUpdateAsk(
  m: M,
  name: string,
  conflicts?: AvalonEngineDraftView["conflicts"],
) {
  const stays = conflicts?.stays.join(", ");
  const leaves = conflicts?.leaves.join(", ");
  return [
    m(msg`Please adapt the update for “${{ name }}” to our workflow.`),
    stays && m(msg`Kept as is: ${{ stays }}.`),
    leaves && m(msg`Left out of the update: ${{ leaves }}.`),
  ]
    .filter(Boolean)
    .join(" ");
}

export function avalonSpaceOrigin(m: M, readyMade: boolean | undefined) {
  return readyMade === undefined ? undefined : readyMade ? m(msg("Ready-made")) : m(msg("Custom"));
}

export function avalonUpdateConflicts(view: AvalonEngineDraftView) {
  const { conflicts } = view;
  return view.starterUpdate === true &&
    conflicts &&
    (conflicts.stays.length || conflicts.leaves.length)
    ? conflicts
    : undefined;
}

export function avalonOfferProblem(m: M, read: AvalonWorkReadState<unknown>) {
  if (read._tag === "failed")
    return avalonFailure(read.cause, m(AVALON_ENGINE_CHANGE_COPY.wrong), undefined, m).text;
  return read._tag === "ready" || read._tag === "loading" ? null : m(AVALON_READ_COPY.refused);
}

export function avalonCheckProblem(m: M, view: AvalonEngineDraftView) {
  return (
    view.problems[0]?.say ??
    view.report?.problems[0]?.say ??
    view.report?.unchecked[0] ??
    m(AVALON_ENGINE_CHANGE_COPY.wrong)
  );
}
