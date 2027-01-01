import type {
  AvalonEngineSourceLine,
  AvalonEngineSyncWhy,
} from "@t3tools/contracts/avalonEngineSync";
import { msg, type M } from "gt-i18n";

/** What the web and the phone say alike of a Space kept up to date by a connected app. */
export const AVALON_ENGINE_SYNC_COPY = {
  tab: msg({ context: "tab, an app that fills a Space" })`From an app`,
  tabShort: msg({ context: "short tab, an app that fills a Space" })`App`,
  intro: msg(
    "A connected app can fill this Space and keep it up to date. What comes from it is changed there, not here.",
  ),
  goneDetail: msg("This app no longer fills anything here."),
  setUp: msg("Set up"),
  noApps: msg("No app is connected yet. Connect one in Settings first."),
  noLists: (label: string) =>
    msg`Nothing in ${{ label }} can be read on its own yet. In its connection, set a read-only tool to Allowed.`,
  app: msg({ context: "label, the connected app to read from" })`App`,
  list: msg({ context: "label, which of an app's lists to read" })`List`,
  fills: msg({ context: "label, which records an app fills" })`Fills`,
  pickOne: msg("Pick one"),
  showRows: msg("Show what it has"),
  found: (count: number, more: boolean) =>
    more ? msg`${{ count }} rows and more` : msg`${{ count }} rows`,
  noRows: msg("It has no rows now, so its fields can't be shown yet."),
  eachField: msg("Where each field comes from"),
  ownId: msg("What tells two rows apart"),
  ownIdHint: msg("Its own number or code there. It must never change or be used twice."),
  address: msg("Link to each one there"),
  leftOut: msg({ context: "a field the app doesn't fill" })`Not from the app`,
  none: msg({ context: "no link to each record" })`None`,
  needed: (label: string) => msg`${{ label }} (needed)`,
  howOften: msg("How often"),
  minutes: (count: number) => msg`Every ${{ count }} minutes`,
  hourly: msg("Every hour"),
  hours: (count: number) => msg`Every ${{ count }} hours`,
  daily: msg("Once a day"),
  putAway: (count: number) =>
    count === 1
      ? msg("The record here now is put away when the first rows arrive. You can bring it back.")
      : msg`The ${{ count }} records here now are put away when the first rows arrive. You can bring them back.`,
  everyoneSees: (space: string, label: string) =>
    msg`Whoever can open ${{ space }} sees these, even if they can't use ${{ label }}.`,
  start: msg({ context: "button, starts filling a Space from an app" })`Start`,
  save: msg("Save"),
  tryAgain: msg("You changed what is read. Show what it has again."),
  on: msg({ context: "state, an app keeps this up to date" })`On`,
  paused: msg({ context: "state, an app isn't read for now" })`Paused`,
  ended: msg({ context: "state, an app no longer fills this" })`Disconnected`,
  readNow: msg("Read now"),
  reading: msg("Reading…"),
  change: msg("Change"),
  goOn: msg("Turn on again"),
  setUpAgain: msg("Set up again"),
  disconnect: msg("Disconnect"),
  disconnectTitle: (label: string) => msg`Stop ${{ label }} filling this?`,
  disconnectDetail: msg(
    "The records stay, and people can change all of them. They are no longer kept up to date.",
  ),
  takeOut: msg("Take it all out"),
  takeOutTitle: (label: string) => msg`Take out what came from ${{ label }}?`,
  takeOutDetail: (away: number) =>
    away === 0
      ? msg("Its records leave this Space.")
      : away === 1
        ? msg("Its records leave this Space, and the one that was put away comes back.")
        : msg`Its records leave this Space, and the ${{ away }} that were put away come back.`,
  kept: (count: number) => msg`${{ count }} records`,
  lastRead: (added: number, changed: number, gone: number) =>
    msg`Last time: ${{ added }} new, ${{ changed }} changed, ${{ gone }} gone`,
  differ: (count: number) =>
    count === 1
      ? msg("1 row isn't here as it is there.")
      : msg`${{ count }} rows aren't here as they are there.`,
  link: msg("Link to the app"),
  linkHint: msg("Shown on the Space's page to whoever opens it."),
  linkName: msg({ context: "label, the name of an app" })`Name`,
  linkUrl: msg("Web address"),
  removeLink: msg("Remove link"),
  linkMoved: (
    link: { readonly name: string; readonly url: string } | undefined,
    moved: "both" | "beside",
  ) =>
    link === undefined
      ? msg("This link was removed while you were typing. Saving adds yours.")
      : moved === "beside"
        ? msg("This link changed while you were typing. What you typed is kept.")
        : msg`This link changed while you were typing. It is now ${{ name: link.name }}, ${{ url: link.url }}. Saving puts yours in its place.`,
  open: (name: string) => msg`Open ${{ name }}`,
  openRecord: (label: string) => msg`Open in ${{ label }}`,
  changeThere: (fields: string, label: string) =>
    msg`Changed in ${{ label }}, not here: ${{ fields }}.`,
} as const;

/** Minutes an owner can choose between. */
export const AVALON_SYNC_TIMES = [15, 30, 60, 360, 1440] as const;
export const avalonSyncEvery = (every: number) =>
  every === 1440
    ? AVALON_ENGINE_SYNC_COPY.daily
    : every === 60
      ? AVALON_ENGINE_SYNC_COPY.hourly
      : every % 60 === 0
        ? AVALON_ENGINE_SYNC_COPY.hours(every / 60)
        : AVALON_ENGINE_SYNC_COPY.minutes(every);

export const avalonSyncWhy = (why: AvalonEngineSyncWhy, label: string) => {
  switch (why) {
    case "disconnected":
      return msg`${{ label }} is no longer connected.`;
    case "connection_paused":
      return msg`The connection to ${{ label }} is paused.`;
    case "signed_out":
      return msg`${{ label }} needs someone to sign in again.`;
    case "key_refused":
      return msg`${{ label }} didn't accept its key.`;
    case "tool_gone":
      return msg`${{ label }} no longer has this list.`;
    case "tool_changed":
      return msg`${{ label }} changed this list. An owner has to allow it again.`;
    case "not_allowed":
      return msg`This list of ${{ label }} isn't set to Allowed in its connection.`;
    case "unreachable":
      return msg`${{ label }} can't be reached.`;
    case "busy":
      return msg`${{ label }} is busy and asked to wait.`;
    case "refused":
      return msg`${{ label }} couldn't give its list.`;
    case "answer":
      return msg`What ${{ label }} sent isn't a list that can be read.`;
    case "too_many":
      return msg`${{ label }} has more rows than a Space can keep.`;
    case "partial":
      return msg`${{ label }} gave only part of its list, so what is gone there may still be here.`;
    case "space_paused":
      return msg("This Space is paused.");
    case "space_changed":
      return msg("This Space changed. An owner has to set this up again.");
    case "owner_left":
      return msg(
        "Whoever set this up can't manage Spaces any more. An owner has to turn it on again.",
      );
    case "failed":
      return msg("Something went wrong here. It is tried again by itself.");
  }
};

/** Past its time by this much, it isn't shown as current, whatever was last heard. */
const LATE_MS = 10 * 60_000;

export interface AvalonSourceShown {
  readonly syncId: string;
  readonly tone: "plain" | "late";
  readonly text: string;
  /** Whether asking for it now can help. */
  readonly canRead: boolean;
  readonly reading: boolean;
}

/** Where a Space's records come from and how new they are, one line for each that differs. */
export const avalonSourceLines = (
  lines: ReadonlyArray<AvalonEngineSourceLine>,
  now: number,
  when: (at: number) => string,
  m: M,
): ReadonlyArray<AvalonSourceShown> => {
  const stands = lines.map((line) => ({
    ...line,
    state:
      line.state === "current" && line.nextAt !== undefined && now > line.nextAt + LATE_MS
        ? ("late" as const)
        : line.state,
  }));
  const groups = [
    ...Map.groupBy(stands, (one) => `${one.label}\0${one.state}\0${one.why ?? ""}`).values(),
  ];
  return groups.map((group) => {
    // Of several alike the oldest speaks, so none is said to be newer than it is.
    const line = group.reduce((a, b) => ((b.readAt ?? 0) < (a.readAt ?? 0) ? b : a));
    const { label, state, readAt } = line;
    const why = line.why === undefined ? null : m(avalonSyncWhy(line.why, label));
    const at = readAt === undefined ? null : when(readAt);
    const isReading = group.some((one) => one.reading === true);
    const isLate = state === "late" || (state === "first" && why !== null);
    const last = at === null ? m(msg("Nothing was read yet.")) : m(msg`Last read ${{ at }}.`);
    const said =
      state === "ended"
        ? `${m(msg`No longer kept up to date by ${{ label }}.`)} ${last}`
        : state === "paused"
          ? `${m(msg`Not kept up to date for now: reading ${{ label }} is paused.`)} ${last}`
          : isLate
            ? `${why ?? m(msg`Not up to date with ${{ label }}.`)} ${last}`
            : at === null
              ? m(msg`Reading ${{ label }} for the first time…`)
              : m(msg`From ${{ label }}, read ${{ at }}`);
    const differ = group.reduce((all, one) => all + one.leftCount, 0);
    const kinds = groups.length === 1 ? "" : `${group.map((one) => one.kindLabel).join(", ")}: `;
    return {
      syncId: line.syncId,
      tone: state === "current" || (state === "first" && !isLate) ? "plain" : "late",
      text: `${kinds}${said}${differ === 0 ? "" : ` ${/[.…]$/.test(said) ? "" : "· "}${m(AVALON_ENGINE_SYNC_COPY.differ(differ))}`}`,
      canRead: state === "current" || state === "late" || state === "first",
      reading: isReading,
    };
  });
};
