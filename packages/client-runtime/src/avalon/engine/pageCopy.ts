import { msg } from "gt-i18n";

/** What the web and the phone say alike here; each renders it with its own `useMessages`. */
export const AVALON_ENGINE_PAGE_COPY = {
  moreIn: (space: string) => msg`Show more in ${{ space }}`,
  countMoreIn: (count: number, space: string) => msg`Show ${{ count }} more in ${{ space }}`,
  alsoIn: (space: string) => msg`More in ${{ space }}`,
  allChanges: msg("All changes"),
  /** In a Space's menu: the totals its page doesn't start with. */
  allTotals: msg("All totals"),
  narrowSearch: msg("Add a word to narrow Space results."),
  thisIsLive: msg("This is live"),
  goBackToOf: (version: number, name: string) =>
    msg`Go back to version ${{ version }} of ${{ name }}?`,
  needsAConnection: msg("Needs a connection."),
  exportZip: msg(
    "One ZIP file with a spreadsheet for each kind of record. It holds only what you can open.",
  ),
  exportSheet: msg("One spreadsheet. It holds only what you can open."),
  changeOneOfTheseFirst: msg("Change one of these first"),
  alikeOpen: msg(
    "This looks like one that's already here. If it's the same, open that one instead.",
  ),
  alikeChoose: msg(
    "This looks like one that's already here. If it's the same, choose that one instead.",
  ),
  noChangesRecordedYet: msg("No changes recorded yet."),
  startedWith: (count: number) => msg`What it started with (${{ count }})`,
  needsWait: msg("What needs it waits until it is connected."),
  gone: msg("This isn't here any more"),
  goneDetail: msg("It was removed, or it's no longer shared with you."),
  pausedReadOnly: msg("This Space is paused. You can read it, but nothing can be changed."),
  pdfFailed: msg("Couldn't prepare this PDF right now."),
  emailFailed: msg("Couldn't start the email right now."),
  email: msg("Email"),
  justForMe: msg("Just for me"),
  /** Over the ways to see a list: list, board, calendar. */
  viewAs: msg("View as"),
  saveCurrentView: msg("Save current view…"),
  viewNameExample: msg("e.g. Late this week"),
  viewForAll: msg("People who can open this list will see this view."),
  removeViewTitle: (name: string) => msg`Remove “${{ name }}”?`,
  removeSharedViewMessage: (space: string) => msg`This removes it for everyone in ${{ space }}.`,
  removeViewConfirm: msg("Remove"),
  searchChip: (text: string) => msg`Search: “${{ text }}”`,
  onlyOwnersBuild: msg("Only an owner can build Spaces"),
  newSpaceAsk: msg("What do you need to keep track of?"),
  liveInAllSpaces: msg("This is live. People who may open it will find it in All Spaces."),
  exportOnlyOpen: msg("It holds only what you can open."),
  alikeNotSaved: msg("This looks like one that's already here. Nothing has been saved yet."),
  goneSentence: msg("This isn't here any more."),
};
