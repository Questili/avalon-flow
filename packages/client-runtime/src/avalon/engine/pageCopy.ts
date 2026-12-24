import { msg } from "gt-i18n";

/** What the web and the phone say alike here; each renders it with its own `useMessages`. */
export const AVALON_ENGINE_PAGE_COPY = {
  moreIn: (space: string) => msg`Show more in ${{ space }}`,
  countMoreIn: (count: number, space: string) => msg`Show ${{ count }} more in ${{ space }}`,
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
  needsAddress: msg("Enter at least one email address."),
  needsSubject: msg("Add a subject line."),
  sendCardFailed: msg("Couldn't create the send card right now."),
  sendCardReadyReview: (fileName: string) =>
    msg`Send card ready in chat with ${{ fileName }} attached. Review it there and tap Send when you're ready.`,
  createSendCard: msg("Create send card"),
  attachToEmail: msg("Attach to email"),
  justForMe: msg("Just for me"),
  saveCurrentView: msg("Save current view…"),
  viewNameExample: msg("e.g. Late this week"),
  viewForAll: msg("People who can open this list will see this view."),
  onlyOwnersBuild: msg("Only an owner can build Spaces"),
  newSpaceAsk: msg("What do you need to keep track of?"),
  newSpaceDraft: msg("You get a draft to try first."),
  onlyOwnersPublish: msg("Only an owner can publish Spaces, so this opens a chat to propose one."),
  askChiefOfStaff: msg("Ask Chief of staff"),
  takeSpace: msg("Use this Space"),
  liveInAllSpaces: msg("This is live. People who may open it will find it in All Spaces."),
  exportOnlyOpen: msg("It holds only what you can open."),
  sendCardReady: (file: string) =>
    msg`Send card ready in chat with ${{ file }} attached. Tap Send there when you're ready.`,
  alikeNotSaved: msg("This looks like one that's already here. Nothing has been saved yet."),
  goneSentence: msg("This isn't here any more."),
};
