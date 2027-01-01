import { type M, msg, part, plural } from "gt-i18n";

/** The words the engine's screens say for themselves; everything else comes from the Space. */
export const AVALON_ENGINE_COPY = {
  none: msg("None"),
  pageClosed: msg("Nothing here for you yet"),
  pageClosedAsk: msg("What you can open shows here once there is some."),
  untitled: msg("No name yet"),
  hiddenRecord: msg("A record you can't open"),
  yes: msg({ context: "the value of a yes or no field" })`Yes`,
  no: msg({ context: "the value of a yes or no field" })`No`,
  today: msg("Today"),
  tomorrow: msg("Tomorrow"),
  yesterday: msg("Yesterday"),
  last7Days: msg("Last 7 days"),
  sevenDaysEndingYesterday: msg("7 days ending yesterday"),
  late: msg({ context: "a task or record whose day has passed" })`Late`,
  someHidden: msg("Some hidden"),
  /** Under a count, to someone whose role opens only some records: "of 12 tasks you can open". */
  ofYours: (what: string) => msg`of ${{ what }} you can open`,
  /** The same under an amount or a percentage. */
  fromYours: (what: string) => msg`from ${{ what }} you can open`,
  noDate: msg("No date"),
  lastChanged: msg("Last changed"),
  lastChangedBy: (name: string) => msg`Last changed by ${{ name }}`,
  lastChangedByYou: msg("Last changed by you"),
  typeANumber: msg("Type a number."),
  done: msg("Finished"),
  notDone: msg("Not finished"),
  justNow: msg("Just now"),
  minutesAgo: (count: number) =>
    msg`${plural(
      { count },
      { one: part`${{ count }} minute ago`, other: part`${{ count }} minutes ago` },
    )}`,
  dayAt: (day: string, time: string) => msg`${{ day }}, ${{ time }}`,
  leftOf: (left: string, of: string) => msg`${{ left }} of ${{ of }} left`,
  left: (left: string) => msg`${{ left }} left`,
  daysLate: (count: number) =>
    msg`${plural(
      { count },
      { one: part`${{ count }} day late`, other: part`${{ count }} days late` },
    )}`,
  /** Beside how late it is: "12 days late · due Dec 20". */
  dueOn: (day: string) => msg`due ${{ day }}`,
  dueEarlierToday: (time: string) => msg`due today, ${{ time }}`,
  minutes: (count: number) =>
    msg`${plural(
      { count },
      { one: part`${{ count }} minute`, other: part`${{ count }} minutes` },
    )}`,
  required: msg("Fill this in."),
  mustFill: msg({ context: "a form field that must be filled in" })`Required`,
  mayLeave: msg({ context: "a form field that may be left empty" })`Optional`,
  overtaken: (who: string, now: string) =>
    msg`${{ who }} changed this to ${{ now }} since you opened it. Save again to keep yours.`,
  overtakenBlank: (who: string) =>
    msg`${{ who }} cleared this since you opened it. Save again to keep yours.`,
  overtakenMany: (who: string, now: string) =>
    msg`${{ who }} changed this since you opened it. It says ${{ now }}. Save again to keep yours.`,
  overtakenByYou: msg("You, on another device,"),
  onDay: (label: string, day: string) => msg`${{ label }} ${{ day }}`,
  cantOpen: (name: string) => msg`${{ name }} can't open this, so they won't see it.`,
  cantOpenLinked: (name: string, link: string) =>
    msg`${{ name }} can't open its ${{ link }}, so they won't see this.`,
  needsNone: (name: string, follow: string, none: string) =>
    msg`${{ name }} can't open ${{ follow }} yet, so they see no ${{ none }}.`,
  needsSome: (name: string, follow: string, some: string) =>
    msg`${{ name }} can't open ${{ follow }} yet, so they see only the ${{ some }} that aren't linked to one.`,
  needsBoth: (name: string, follow: string, none: string, some: string) =>
    msg`${{ name }} can't open ${{ follow }} yet, so they see no ${{ none }}, and only the ${{ some }} that aren't linked to one.`,
  needsNoneAll: (follow: string, none: string) =>
    msg`Not everyone can open ${{ follow }} yet, and whoever can't sees no ${{ none }}.`,
  needsSomeAll: (follow: string, some: string) =>
    msg`Not everyone can open ${{ follow }} yet, and whoever can't sees only the ${{ some }} that aren't linked to one.`,
  needsBothAll: (follow: string, none: string, some: string) =>
    msg`Not everyone can open ${{ follow }} yet, and whoever can't sees no ${{ none }}, and only the ${{ some }} that aren't linked to one.`,
  needsAdd: (name: string, follow: string, add: string) =>
    msg`${{ name }} can't open ${{ follow }} yet, so they can't add ${{ add }}.`,
  needsAddAll: (follow: string, add: string) =>
    msg`Not everyone can open ${{ follow }} yet, and whoever can't open them can't add ${{ add }}.`,
  badNumber: msg("Enter a number."),
  badAmount: msg("Enter an amount."),
  badDate: msg("Pick a day."),
  badTime: msg("Pick a day and a time."),
  /** Of a payment's day, or the day an invoice goes out: it can be meant, so it is only asked about. */
  dayAhead: (day: string) => msg`${{ day }} hasn't come yet.`,
  dayBefore: (day: string, title: string, out: string) =>
    msg`${{ day }} is before ${{ title }}, which is dated ${{ out }}.`,
  dayYear: (day: string, year: string, number: string) =>
    msg`${{ day }} is in ${{ year }}, but the number will say ${{ number }}.`,
  countsNow: msg("It counts right away, not from that day."),
  dayAnyway: msg("Use this day anyway?"),
  dayAnywayFor: (count: number, what: string) =>
    msg`Use this day anyway for ${{ count }} ${{ what }}?`,
  changeDay: msg("Change the day"),
  rowsAhead: (count: number, label: string, row: number, day: string) =>
    msg`${plural(
      { count },
      {
        one: part`Row ${{ row }} has a day that hasn't come yet under ${{ label }}: ${{ day }}.`,
        other: part`${{ count }} rows have a day that hasn't come yet under ${{ label }}. The first is row ${{ row }}: ${{ day }}.`,
      },
    )}`,
  kept: (fields: string) => msg`Still as before: ${{ fields }}. Check before you save.`,
  sameOne: msg("It's the same one"),
  keepBoth: msg("Keep both"),
  noCurrency: msg("Choose your country first, or write the currency, like USD 100."),
  wrongCurrency: (currency: string) => msg`Enter this in ${{ currency }}.`,
  add: msg("Add"),
  addNamed: (name: string) => msg`Add “${{ name }}”`,
  save: msg("Save"),
  nothingYet: (many: string) => msg`No ${{ many }} yet`,
  noneAdded: msg("They show here once someone adds one."),
  moreDetails: msg("More details"),
  addDetails: msg("Add details"),
  hasIt: (name: string) => msg`${{ name }} has it`,
  youHaveIt: msg("You have it"),
  /** On what nobody has in hand: "You have it" on a bill reads as having the money. */
  looksAfter: (name: string) => msg`${{ name }} looks after this`,
  youLookAfter: msg("You look after this"),
  addAnother: msg("Save and add another"),
  addedSoFar: (count: number) => msg`Added so far: ${{ count }}`,
  several: msg("Separate them with commas."),
  notNegative: msg("This can't be less than zero."),
  nothingToAdd: msg("Nothing to add"),
  /** The host's own line (`SOME_STAY`), here so that it has a translation. */
  someStay: msg("Some changes stay."),
  /** The host's own line too (`alsoUnmatched`). */
  alsoUnmatched: msg("Also removed the bank match."),
  adds: (what: string) => msg`Adds ${{ what }}.`,
  addsNone: msg("Nothing to add."),
  stillEmpty: (what: string) => msg`Still empty: ${{ what }}.`,
  notNow: msg("This can't be done now."),
  cantUndo: msg("This can't be undone."),
  sharedHistoryNote: msg("Earlier versions stay private."),
};

/** Translates a figure period label when the client carries copy for it. */
export const avalonPeriodLabel = (period: string | undefined, m: M): string | null =>
  period === "Last 7 days"
    ? m(AVALON_ENGINE_COPY.last7Days)
    : period === "7 days ending yesterday"
      ? m(AVALON_ENGINE_COPY.sevenDaysEndingYesterday)
      : (period ?? null);

/** What an Undo says of what is still there: what the host told of, then its one line on the rest. */
export const avalonUndoLeft = (
  { stays, stayed }: { readonly stays?: string | undefined; readonly stayed?: string | undefined },
  m: M,
): string | null =>
  [...(stays === undefined ? [] : [stays]), ...(stayed === undefined ? [] : [m(stayed)])].join(
    " ",
  ) || null;
