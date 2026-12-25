import { msg, type M } from "gt-i18n";

/** A change to a live Space, from waiting to undone, said alike on the web and the phone. */
export const AVALON_ENGINE_CHANGE_COPY = {
  waits: msg("A change is waiting"),
  waitsDetail: msg("These settings show what is live now."),
  waitsStopsSaving: msg("Publish or discard the change that is waiting first."),
  review: msg({ context: "button, opens a change to a Space to read and publish it" })`Review`,
  later: msg({ context: "button, puts away a change to a Space, which stays waiting" })`Later`,
  title: msg("Publish this change?"),
  checking: msg("Checking it first. You can leave, and it carries on."),
  unfinished: msg("The check didn't finish, so nothing has changed."),
  checkAgain: msg("Check again"),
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
