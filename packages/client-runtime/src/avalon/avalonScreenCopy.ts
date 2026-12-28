import { msg } from "gt-i18n";

/** What the web and the phone say alike here; each renders it with its own `useMessages`. */
export const AVALON_SCREEN_COPY = {
  logoFailed: msg("The logo didn't upload. Choose it again."),
  lookAtItFirst: msg("Look at it first"),
  deleteThisMessage: msg("Delete this message?"),
  itWasNeverSent: msg("It was never sent."),
  notSentYet: msg("It hasn't been sent yet."),
  takeBackFailed: msg("Couldn't take this message back."),
  takeBackFailedDetail: msg("It may still send. Check its status before trying again."),
  askCardFailed: msg("Couldn't load this card"),
  askNotYours: msg("This is no longer waiting on you."),
  noSpacesYet: msg("No Spaces yet"),
  noSpacesYetLower: msg("No spaces yet"),
  backToChat: msg("Back to chat"),
  letTeamKnowCount: (count: number) => msg`Let the team know (${{ count }})`,
  retryFullText: msg("Retry full text"),
  removeFromSelection: msg("Remove from selection"),
  selectForSharing: msg("Select for sharing"),
  pickADay: msg("Pick a day"),
  practiceRecordsNotice: msg("Practice records: nothing goes live"),
  showOlderMessages: msg("Show older messages"),
};
