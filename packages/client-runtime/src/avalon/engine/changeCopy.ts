import { msg, type M } from "gt-i18n";

/** A change to a live Space, from waiting to undone, said alike on the web and the phone. */
export const AVALON_ENGINE_CHANGE_COPY = {
  waits: msg("A change is waiting"),
  waitsDetail: msg("These settings show what is live now."),
  waitsStopsSaving: msg("Publish or discard the change that is waiting first."),
  review: msg({ context: "button, opens a change to a Space to read and publish it" })`Review`,
  later: msg({ context: "button, puts away a change to a Space, which stays waiting" })`Later`,
  /** While the host tries it on what is there. */
  checking: msg("Checking the new version against your records. Nothing has changed yet."),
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
  /** After an update that can read mail, with the button that opens where. */
  mailNext: (name: string) => msg`${{ name }} can read mail from senders you choose.`,
  mailNextAct: msg({ context: "button, opens where mail senders are picked" })`Choose a sender`,
  by: (name: string) => msg`By ${{ name }}`,
  updated: (name: string) => msg`${{ name }} is updated`,
  asItWas: (name: string) => msg`${{ name }} is as it was`,
  goBack: (version: number) => msg`Go back to version ${{ version }}`,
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
