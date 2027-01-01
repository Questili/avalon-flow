import type { AvalonEnginePeople } from "@t3tools/contracts/avalonEngine";
import { type M, msg, part, plural } from "gt-i18n";

import { formatConjunctionList } from "../../listFormat.ts";
import type { AvalonAdjustMoved } from "./adjustCarry.ts";

/** What the web and the phone say alike here; each renders it with its own `useMessages`. */
export const AVALON_ENGINE_MANAGE_COPY = {
  newerReplaceAsk: msg("Replace what waits?"),
  newerReplaceDetail: msg("Another change to this Space isn't live yet. This takes its place."),
  newerReplace: msg({ context: "verb, puts this in place of the change that waits" })`Replace`,
  updatedForEveryone: msg("Updated for everyone"),
  nameAndIcon: msg("Name and icon"),
  fieldAndButtonLabels: msg("Field and button labels"),
  bringItBack: msg("Bring it back"),
  bringBackDetail: msg(
    "Its records come back with it. If Spaces beside it changed meanwhile, it is checked first and you publish it.",
  ),
  everyoneGetsBack: (role: string) => msg`Everyone on the team gets ${{ role }} back.`,
  bringBackReplaces: msg("The change that is waiting for it now may be replaced."),
  whoCanOpen: msg("Who can open it?"),
  whoCanOpenThese: msg("Who can open these?"),
  onlyOwnersYet: msg(
    "Only owners can open it now. Everyone means the whole team, and whoever joins later.",
  ),
  onlyOwnersYetSeveral: msg(
    "Only owners can open them now. Everyone means the whole team, and whoever joins later.",
  ),
  onlyOwnersForNow: msg("Only owners for now"),
  onlyOwnersOpenThis: msg(
    "Only owners can open this. Changes here are for everyone who uses the Space, not just you.",
  ),
  noAutomations: msg(
    "This Space does nothing by itself. Ask your agent to add something, like telling you when a record is late.",
  ),
  removeThisAutomation: msg("Remove this automation?"),
  removeAutomationDetail: (name: string) =>
    msg`“${{ name }}” stops for good. To stop it for now, switch it off instead.`,
  hasntRunYet: msg("Hasn't run yet"),
  giveEveryoneNeeds: (role: string) => msg`Give everyone what ${{ role }} needs?`,
  takeFromEveryoneDetail: msg(
    "Only those given it by name keep it. The others stop seeing what only it showed them at once. What they added stays.",
  ),
  stillHasIt: msg("They still have it, because everyone does."),
  takeFromOneDetail: msg(
    "They stop seeing what only it showed them at once. What they added stays, and you can give it back.",
  ),
  ownersSeeAll: msg("They see and do everything here."),
  noRoles: msg(
    "This Space has no roles, so only owners can open it. Ask for one to be added to share it.",
  ),
  noRolesInside: msg(
    "Only owners can open it, and none of the Spaces inside it has a role to give.",
  ),
  letThemSeeIt: msg("Let them see it"),
  joinersGetIt: msg("Whoever joins the team gets this too. Agents and guests don't."),
  addTeammate: msg("Add teammate"),
  allOwners: msg("Everyone here is an owner."),
  letSomeoneIn: msg("Let someone in"),
  letEveryoneIn: msg("Let everyone in"),
  letThemOpen: (name: string, space: string) => msg`Let ${{ name }} open ${{ space }}?`,
  letEveryoneOpen: (space: string) => msg`Let everyone open ${{ space }}?`,
  /** To someone who can open it already. */
  letThemDoMore: (name: string, space: string) => msg`Let ${{ name }} do more in ${{ space }}?`,
  letIn: msg({ context: "button, lets the picked person open a Space" })`Let in`,
  chooseRole: msg("Choose what they can do."),
  /** An owner just gave a task to someone who can't open Tasks: over what the role gives. */
  cantOpenTheirTask: (name: string, space: string, role: string) =>
    msg`The task is saved, but ${{ name }} can't open ${{ space }} yet. ${{ role }} access lets them see and update their tasks.`,
  giveAccess: msg({ context: "button, lets the picked people open a Space" })`Give access`,
  notNow: msg({ context: "button, leaves this for later" })`Not now`,
  canNowOpen: (name: string, space: string) => msg`${{ name }} can now open ${{ space }}`,
  as: msg({ context: "over the roles to choose from, for whoever is let in" })`As`,
  oneSpaceAtATime: msg("One Space at a time"),
  pauseDetail: msg(
    "People can still read it. Nothing in it can be changed, by a person or an agent, until an owner turns it back on.",
  ),
  archiveDetailSidebar: msg(
    "It leaves everyone's Spaces and nobody can open it. Its records, versions and roles are kept, and you can bring it back from Archived in the sidebar.",
  ),
  archiveRolesDetailSidebar: msg(
    "It leaves everyone's Spaces, and people with a role lose it until it is back. Its records, versions and roles are kept, and you can bring it back from Archived in the sidebar.",
  ),
  /** The way out of pausing or archiving one with something open in it. */
  keepItRunning: msg({ context: "button, leaves a Space on" })`Keep it running`,
  /** The switch, on until an owner turns it off, when what is still due there can go on elsewhere. */
  keepReminding: msg("Keep reminding people"),
  pauseLetGo: msg({ context: "button, pauses a Space" })`Pause and stop reminders`,
  archiveLetGo: msg({ context: "button, archives a Space" })`Archive and stop reminders`,
  /** On an archived Space: what went with it still open. */
  quietSince: (count: number) =>
    msg`${plural(
      { count },
      {
        one: part`Nobody is reminded of ${{ count }} open thing in it.`,
        other: part`Nobody is reminded of ${{ count }} open things in it.`,
      },
    )}`,
  itIsPaused: msg("It is paused"),
  itIsOn: msg("It is on"),
  pausedDetail: msg("People can read it, but nothing in it can be changed."),
  turnItBackOn: msg("Turn it back on"),
  whatWasDoneHere: msg("What was done here"),
  cantOpenIt: msg("Can't open it"),
  personSpacesDetail: msg("What they can open, and as what."),
  everyoneHasThis: msg(
    "Everyone on the team has this. Take it from everyone where you manage the Space.",
  ),
  takeOutOf: (place: string) => msg`Take out of ${{ place }}`,
  noRoleOpens: (space: string) => msg`No role in ${{ space }} opens them by itself.`,
  whatTheySeeAndDo: msg("What they see and do"),
  thisOpensNothingYet: msg("This opens nothing yet."),
  canOnlyLook: msg("Can only look."),
  /** After the details a role is shown: which records it is shown them of. */
  whichOnes: (which: string) => msg`Which ones: ${{ which }}`,
  /** `details` is how many: "32 details". */
  cantSee: (details: string) => msg`Can't see ${{ details }}`,
  offlineOpensLater: msg("You're offline. This opens when you're back."),
  loadFailed: msg("Couldn't load this"),
  deviceCantManageDetail: msg(
    "This device can't manage Spaces. Use one you signed in as an owner.",
  ),
  offlineReadOnly: msg("You're offline. You can read this, and change it when you're back."),
  deviceReadOnly: msg("This device can only read this."),
  askForAutomation: msg("Ask your agent to add something, like telling you when a record is late."),
  onlyOwnersOpenSpace: (space: string) =>
    msg`${{ space }}. Only owners can open this. Changes here are for everyone who uses the Space, not just you.`,
  deviceCantManage: msg("This device can't manage Spaces"),
  archiveDetailAllSpaces: msg(
    "It leaves everyone's Spaces and nobody can open it. Its records, versions and roles are kept, and you can bring it back from Archived in All Spaces.",
  ),
  archiveRolesDetailAllSpaces: msg(
    "It leaves everyone's Spaces, and people with a role lose it until it is back. Its records, versions and roles are kept, and you can bring it back from Archived in All Spaces.",
  ),
};

const MOVED = {
  by: (name: string) => msg`${{ name }} changed this Space while you were editing.`,
  someone: msg("This Space changed while you were editing."),
  kept: msg("What you typed is kept."),
  both: (now: string) =>
    msg`You both changed the same thing. Live now: ${{ now }}. Saving puts yours in its place.`,
  icon: msg({ context: "in a list of what someone else changed in a Space" })`another icon`,
  replaceTitle: (name: string) => msg`Replace what ${{ name }} changed?`,
  replaceTitleSomeone: msg("Replace what someone else changed?"),
  replaceDetail: (now: string) => msg`Live now: ${{ now }}. Saving puts yours in its place.`,
  replace: msg({ context: "button, saves over what another owner changed" })`Replace`,
  gone: (what: string) => msg`No longer there, so your change to it is gone: ${{ what }}.`,
};
/** What is live where both changed it, as a list: “Orders”, “Ask an owner first” (10,000) and another icon. */
const theirsSays = (theirs: AvalonAdjustMoved["theirs"], locale: string, m: M) =>
  formatConjunctionList(
    [
      ...new Set(
        Object.values(theirs).map((now) => {
          if (now === null) return m(MOVED.icon);
          if (typeof now === "string") return quoted(now, m);
          const figure = now.value.toLocaleString(locale);
          return saysNumber(now.rule, figure) || saysNumber(now.rule, String(now.value))
            ? quoted(now.rule, m)
            : `${quoted(now.rule, m)} (${now.unit === undefined ? figure : `${figure} ${now.unit}`})`;
        }),
      ),
    ],
    locale,
    m,
  );
const saysNumber = (words: string, figure: string) =>
  new RegExp(`(?<![\\d.,])${figure.replaceAll(".", "\\.")}(?!\\d|[.,]\\d)`).test(words);
const quoted = (words: string, m: M) => m(msg({ context: "words people wrote" })`“${{ words }}”`);

/** Asked before a save puts an owner's words over ones that someone else put live meanwhile. */
export const avalonAdjustReplaceAsk = (
  theirs: AvalonAdjustMoved["theirs"],
  by: string | null,
  locale: string,
  m: M,
) => ({
  title: m(by === null ? MOVED.replaceTitleSomeone : MOVED.replaceTitle(by)),
  detail: m(MOVED.replaceDetail(theirsSays(theirs, locale, m))),
  action: m(MOVED.replace),
});

/** Over what an owner typed in a Space's settings, when another version went live meanwhile. */
export function avalonAdjustMovedSays(
  { theirs, gone }: AvalonAdjustMoved,
  /** Who put that version live, where it is known. */
  by: string | null,
  locale: string,
  m: M,
): { readonly title: string; readonly detail: string } {
  return {
    title: m(by === null ? MOVED.someone : MOVED.by(by)),
    detail: [
      m(MOVED.kept),
      ...(Object.keys(theirs).length === 0 ? [] : [m(MOVED.both(theirsSays(theirs, locale, m)))]),
      ...(gone.length === 0
        ? []
        : [
            m(
              MOVED.gone(
                formatConjunctionList(
                  gone.map((one) => quoted(one, m)),
                  locale,
                  m,
                ),
              ),
            ),
          ]),
    ].join(" "),
  };
}

/** What is open in a Space once it is paused or archived, or now, and whether anyone is reminded of it. Null when nothing is. */
export function avalonQuietSays(
  quiet: AvalonEnginePeople["quiet"],
  when: "asking" | "paused",
  locale: string,
  m: M,
): string | null {
  if (quiet === undefined) return null;
  const { count, first } = quiet;
  const more = count - first.length;
  const names = formatConjunctionList(
    more > 0 ? [...first, m(msg({ context: "ends a list of names" })`${{ more }} more`)] : first,
    locale,
    m,
  );
  if (quiet.goesOn === true)
    return m(
      msg`${plural(
        { count },
        {
          one: part`Reminders go on from Promises and dates for ${{ count }} open thing: ${{ names }}.`,
          other: part`Reminders go on from Promises and dates for ${{ count }} open things: ${{ names }}.`,
        },
      )}`,
    );
  return when === "asking"
    ? m(
        msg`${plural(
          { count },
          {
            one: part`Reminders stop for ${{ count }} open thing: ${{ names }}.`,
            other: part`Reminders stop for ${{ count }} open things: ${{ names }}.`,
          },
        )}`,
      )
    : m(
        msg`${plural(
          { count },
          {
            one: part`Nobody is reminded of ${{ count }} open thing here: ${{ names }}.`,
            other: part`Nobody is reminded of ${{ count }} open things here: ${{ names }}.`,
          },
        )}`,
      );
}
