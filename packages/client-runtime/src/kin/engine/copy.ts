import { msg, part, plural } from "gt-i18n";

/** The words the engine's screens say for themselves; everything else comes from the Space. */
export const KIN_ENGINE_COPY = {
  none: msg("None"),
  untitled: msg("No name yet"),
  hiddenRecord: msg("A record you can't open"),
  yes: msg({ context: "the value of a yes or no field" })`Yes`,
  no: msg({ context: "the value of a yes or no field" })`No`,
  today: msg("Today"),
  tomorrow: msg("Tomorrow"),
  yesterday: msg("Yesterday"),
  late: msg({ context: "a task or record whose day has passed" })`Late`,
  done: msg("Finished"),
  notDone: msg("Not finished"),
  dayAt: (day: string, time: string) => msg`${{ day }}, ${{ time }}`,
  leftOf: (left: string, of: string) => msg`${{ left }} of ${{ of }} left`,
  left: (left: string) => msg`${{ left }} left`,
  daysLate: (count: number) =>
    msg`${plural(
      { count },
      { one: part`${{ count }} day late`, other: part`${{ count }} days late` },
    )}`,
  minutes: (count: number) =>
    msg`${plural(
      { count },
      { one: part`${{ count }} minute`, other: part`${{ count }} minutes` },
    )}`,
  required: msg("Fill this in."),
  badNumber: msg("Enter a number."),
  badAmount: msg("Enter an amount."),
  badDate: msg("Pick a day."),
  badTime: msg("Pick a day and a time."),
  sameOne: msg("It's the same one"),
  keepBoth: msg("Keep both"),
  hiddenRule: msg("A rule in this Space doesn't allow this."),
  offline: msg("Needs a connection"),
  waiting: msg("Waiting to send"),
  failed: msg("That didn't go through. Try again."),
  pageFailed: msg("Couldn't load this Space"),
};
