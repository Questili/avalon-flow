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
  due: (when: string) => msg`Due ${{ when }}`,
  dueToday: msg("Due today"),
  dueTodayAt: (time: string) => msg`Due today, ${{ time }}`,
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
  wrongCurrency: (currency: string) => msg`Enter this in ${{ currency }}.`,
  add: msg("Add"),
  save: msg("Save"),
  nothingYet: (many: string) => msg`No ${{ many }} yet`,
  addFirst: msg("Add the first one to start using this Space."),
  noneAdded: msg("They show here once someone adds one."),
  moreDetails: msg("More details"),
  several: msg("Separate them with commas."),
  notNegative: msg("This can't be less than zero."),
};
