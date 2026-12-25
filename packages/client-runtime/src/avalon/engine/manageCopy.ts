import { msg } from "gt-i18n";

/** What the web and the phone say alike here; each renders it with its own `useMessages`. */
export const AVALON_ENGINE_MANAGE_COPY = {
  newerReady: (name: string) => msg`Newer ready-made ${{ name }}`,
  newerDetail: msg("What you changed stays."),
  newerReview: msg({ context: "verb, opens what is new to look at it first" })`Review`,
  newerReplaceAsk: msg("Replace what waits?"),
  newerReplaceDetail: msg("Another change to this Space isn't live yet. This takes its place."),
  newerReplace: msg({ context: "verb, puts this in place of the change that waits" })`Replace`,
  draftWaits: msg("Some changes wait in a draft"),
  draftWaitsDetail: msg(
    "These settings show what is live now. The draft goes live when you publish it.",
  ),
  openTheDraft: msg("Open the draft"),
  updatedRightAway: msg("Updated right away"),
  nameAndIcon: msg("Name and icon"),
  makeDraftAndCheck: msg("Make draft & check"),
  replacesDraft: (name: string) =>
    msg`There is already an unpublished draft of ${{ name }}. Saving these settings replaces it.`,
  fieldAndButtonLabels: msg("Field and button labels"),
  bringItBack: msg("Bring it back"),
  bringBackDetail: msg(
    "Its records come back with it. If Spaces beside it changed meanwhile, it comes back as a draft to check first.",
  ),
  everyoneGetsBack: (role: string) => msg`Everyone on the team gets ${{ role }} back.`,
  bringBackReplaces: msg("If it comes back as a draft, the draft that is waiting now is replaced."),
  whoShouldHave: (name: string) => msg`Who should have ${{ name }}?`,
  whoShouldHaveThese: msg("Who should have these?"),
  onlyOwnersYet: msg(
    "Only owners can open it now. Everyone means the whole team, and whoever joins later.",
  ),
  onlyOwnersYetSeveral: msg(
    "Only owners can open them now. Everyone means the whole team, and whoever joins later.",
  ),
  onlyOwnersForNow: msg("Only owners for now"),
  onlyOwnersSeeThis: msg("Only owners see this."),
  noAutomations: msg(
    "This Space does nothing by itself. Ask your agent to add something, like telling you when a record is late.",
  ),
  removeThisAutomation: msg("Remove this automation?"),
  removeAutomationDetail: (name: string) =>
    msg`“${{ name }}” stops for good. To stop it for now, switch it off instead.`,
  hasntRunYet: msg("Hasn't run yet"),
  giveEveryoneNeeds: (role: string) => msg`Give everyone what ${{ role }} needs?`,
  giveEveryoneRole: (role: string) => msg`Give everyone the role ${{ role }}?`,
  everyoneRoleIn: (space: string) =>
    msg`Everyone on the team now, and whoever joins later. Agents and guests don't get it. In ${{ space }}, this role:`,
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
  nobodyHasThisYet: msg("Nobody has this yet."),
  letThemSeeIt: msg("Let them see it"),
  joinersGetIt: msg("Whoever joins the team gets this too. Agents and guests don't."),
  addTeammate: msg("Add teammate"),
  allOwners: msg("Everyone here is an owner."),
  giveToEveryone: msg("Give to everyone"),
  giveToSomeone: msg("Give to someone"),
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
  itIsPaused: msg("It is paused"),
  itIsOn: msg("It is on"),
  pausedDetail: msg("People can read it, but nothing in it can be changed."),
  turnItBackOn: msg("Turn it back on"),
  whatWasDoneHere: msg("What was done here"),
  goBackBlocked: msg("Nothing has changed for anyone. Fix these first, then go back again."),
  wentBack: (version: number) => msg`Went back to version ${{ version }}.`,
  liveNow: msg("This is what is live now."),
  goBackTo: (version: number) => msg`Go back to version ${{ version }}`,
  goBackToAsk: (version: number) => msg`Go back to version ${{ version }}?`,
  waitingDraftReplaced: msg("The draft that is waiting now will be replaced."),
  makeTheDraft: msg("Make the draft"),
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
  offlineOpensLater: msg("You're offline. This opens when you're back."),
  loadFailed: msg("Couldn't load this"),
  deviceCantManageDetail: msg(
    "This device can't manage Spaces. Use one you signed in as an owner.",
  ),
  offlineReadOnly: msg("You're offline. You can read this, and change it when you're back."),
  deviceReadOnly: msg("This device can only read this."),
  askForAutomation: msg("Ask your agent to add something, like telling you when a record is late."),
  onlyOwnersSeeSpace: (space: string) => msg`${{ space }}. Only owners see this.`,
  deviceCantManage: msg("This device can't manage Spaces"),
  everyoneDetail: msg(
    "Everyone on the team now, and whoever joins later. Agents and guests don't get it.",
  ),
  draftWaitsLiveShown: msg("Some changes wait in a draft. These settings show what is live now."),
  archiveDetailAllSpaces: msg(
    "It leaves everyone's Spaces and nobody can open it. Its records, versions and roles are kept, and you can bring it back from Archived in All Spaces.",
  ),
  archiveRolesDetailAllSpaces: msg(
    "It leaves everyone's Spaces, and people with a role lose it until it is back. Its records, versions and roles are kept, and you can bring it back from Archived in All Spaces.",
  ),
  goBackBlockedVersion: (version: number) =>
    msg`Version ${{ version }} doesn't fit today's records. Nothing has changed for anyone. Fix these first, then go back again.`,
};
