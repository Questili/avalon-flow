import { msg } from "gt-i18n";

/** What the web and the phone say alike here; each renders it with its own `useMessages`. */
export const AVALON_ENGINE_MAIL_COPY = {
  onlyWhenTheSubjectHas: msg("Only when the subject has"),
  takesEveryMail: msg("Leave it empty to take every mail from this sender."),
  eachOneBecomes: msg("Each one becomes"),
  showItsMail: msg("Show its mail"),
  whereEachFieldComesFrom: msg("Where each field comes from"),
  currencyWhenUnsaid: msg("Currency of amounts written without one"),
  dayFirst: msg("Day first (DD/MM)"),
  monthFirst: msg("Month first (MM/DD)"),
  tryItOnItsMail: msg("Try it on its mail"),
  newestAsRead: msg("Its newest mail, as read"),
  changedTryAgain: msg("You changed something. Try it again to see how it reads now."),
  noMailToTry: msg(
    "No mail from this sender is in the company's mailboxes yet, so there is nothing to try this on.",
  ),
  saveForLater: msg("Save for later"),
  tryFirst: msg("Try it first. Only what you tried can be turned on."),
  turnOnMailFrom: (address: string) => msg`Turn on mail from ${{ address }}?`,
  turnOnUntried: msg(
    "You haven't seen this work on real mail yet. Each new mail becomes a record on its own, with your rights. One that doesn't read cleanly waits for you.",
  ),
  turnOnTried: msg(
    "Each new mail becomes a record on its own, with your rights. One that doesn't read cleanly, or looks like a record already there, waits for you.",
  ),
  byMeaning: msg({ context: "how a field is read from a mail" })`By meaning`,
  readFromTheMail: msg("Read from the mail"),
  chooseByWords: msg("Choose by words in the mail"),
  alwaysTheSame: msg("Always the same"),
  textOfTheMail: msg("Text of the mail"),
  dateItCame: msg("Date it came"),
  comesAfter: msg("Comes after, such as “Total:”"),
  endsBefore: msg("Ends before, such as “on”"),
  whenItSays: msg("When it says"),
  looksLike: (title: string) =>
    msg`It looks like “${{ title }}”, which is already there. It would wait for you.`,
  intro: msg(
    "Mail from a sender you choose can become records here on its own. You see it done on real mail first.",
  ),
  noSenderYet: msg("No sender yet."),
  addASender: msg("Add a sender"),
  notOnYet: msg({ context: "state, not approved by an owner yet" })`Not on yet`,
  /** A person's own mailbox: what they paid themselves. */
  whatIPaid: msg("What I paid"),
  ownIntro: msg(
    "Paid for the company yourself? Add who sends the receipt or the payment alert. Only that sender's mail is read, and nobody else sees it.",
  ),
  onlyYouSeeSpace: (space: string) => msg`${{ space }}. Only you see this.`,
  alsoThisMonth: msg("Also read this month's mail"),
  alsoThisMonthHint: msg("Mail from this sender since the 1st is read too."),
  /** Picking from a person's own statement. */
  pickFromStatement: msg("Pick from a statement"),
  statementIntro: msg(
    "The company's AI reads the names in its lines, not the amounts. The file isn't kept, and nobody sees what you leave out.",
  ),
  statementKinds: msg("PDF, Excel or CSV, as your bank gives it"),
  readingStatement: msg("Reading the statement…"),
  noPayments: msg("No payments were found in it."),
  noPaymentsDetail: msg("Choose the statement the payments are on."),
  dropStatement: msg("Drop your statement here, or choose it"),
  whichDay: (day: string) => msg`Its days read two ways. Which day is “${{ day }}”?`,
  whichCurrency: msg("Which currency is it in?"),
  refund: msg({ context: "a line of a statement, the shop gave money back" })`Refund`,
  tookOutBefore: msg("You took it out before"),
  addedMeanwhile: msg("Added by now, maybe from another mail"),
  countedMeanwhile: msg(
    "Nothing was added yet. Some of these were added meanwhile, so they are no longer ticked.",
  ),
  alreadyAdded: (count: number) => msg`Already added: ${{ count }}`,
  neverShops: (count: number) => msg`Shops you said never to: ${{ count }}`,
  notPayments: (count: number) => msg`Not payments to a shop: ${{ count }}`,
  showMoreLines: (count: number) => msg`Show ${{ count }} more`,
  addPicked: (count: number, total: string) => msg`Add ${{ count }} (${{ total }})`,
  /** In a bar with little room, beside the total said on the page. */
  addCount: (count: number) => msg`Add ${{ count }}`,
  tickWhatToAdd: msg("Tick what to add"),
  addedAsYours: msg("Added as paid by you and owed back to you."),
  pickedAdded: (count: number) => msg`Added: ${{ count }}`,
  fromStatements: msg("From statements"),
  showPicked: msg("Show what I added"),
  hidePicked: msg("Hide what I added"),
  forgetPickedAsk: msg("Remove this list?"),
  forgetPickedDetail: msg(
    "What you added stays in the Space, but can't be taken out here any more.",
  ),
  takeOutPicked: msg("Its record is removed for everyone."),
  ownMailboxFirst: msg("Connect your own mailbox first, under Settings, Connections."),
  ownNoMailToTry: msg("No mail from this sender is in your mailbox yet."),
  ownTurnOn: msg(
    "You are asked once about each new shop. A yes adds it as paid by you and owed back to you.",
  ),
  ownTurnBackOn: msg("Mail that came while it was paused is read too."),
  forTheCompany: (shop: string) => msg`Did you pay ${{ shop }} for the company?`,
  yesAlways: msg({ context: "button, every payment to this shop is the company's" })`Yes, always`,
  onlyThisOne: msg({ context: "button, only this payment is the company's" })`Only this one`,
  noNever: msg({ context: "button, no payment to this shop is the company's" })`No, never`,
  samePayment: msg({
    context: "button, this mail tells of the payment that is already there",
  })`Same payment`,
  /** Under each sender of one's own, in place of what its mail becomes. */
  asksOnce: msg("You are asked once about each new shop."),
  onlyWithSubject: (subject: string) => msg`Only mail with “${{ subject }}” in its subject.`,
  ownRemoveDetail: msg(
    "Its mail is no longer read. Its mail list and your answers about its shops are deleted. What was added stays.",
  ),
  takeOutAsk: msg("Take this out of the Space?"),
  takeOutDetail: msg(
    "Its record is removed for everyone. This mail can't add it again, but you can add it by hand.",
  ),
  takeOutNever: msg("Its record is removed for everyone, and this shop is left out from now on."),
  takeItOut: msg({ context: "button, takes back the record a mail made" })`Take it out`,
  turnBackOn: msg(
    "Each new mail becomes a record on its own, with your rights. Mail that came while it was paused is read too.",
  ),
};
