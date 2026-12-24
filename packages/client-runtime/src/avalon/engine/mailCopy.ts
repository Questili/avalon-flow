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
  turnBackOn: msg(
    "Each new mail becomes a record on its own, with your rights. Mail that came while it was paused is read too.",
  ),
};
