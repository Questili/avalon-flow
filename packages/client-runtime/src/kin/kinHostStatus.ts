import type { KinHostStatusRow } from "@t3tools/contracts";
import { mFallback, msg } from "gt-i18n";
import type { M } from "gt-i18n";

import { kinFailure } from "./kinAnswers.ts";
import { KIN_HOST_COPY, kinHostWhen } from "./kinHostCare.ts";
import { kinSentences } from "./kinScreenState.ts";

type Area = KinHostStatusRow["area"];
type State = KinHostStatusRow["state"];

/** The host page's Status part: one set of words on web and phone. */
export const KIN_HOST_STATUS_COPY = {
  title: msg({ context: "heading: how each part of the host computer is doing" })`Status`,
  refresh: msg("Refresh"),
  loading: msg("Reading how each part is doing…"),
  failed: msg("Couldn't read the status of Avalon Flow's computer."),
  refused: msg("Only the owner or a co-owner can see this status."),
  empty: msg("Avalon Flow hasn't reported any status yet."),
  reconnecting: msg("Reconnecting. These are from before the connection dropped."),
  markHandled: msg("Mark as handled"),
  marking: msg("Marking…"),
  markHandledHint: msg(
    "Mark this once you've dealt with the skipped work. A later restart that skips work shows here again.",
  ),
  handled: msg("Marked as handled."),
  alreadyHandled: msg("That restart was already handled or a newer one replaced it."),
  openConnections: msg("Open Connections"),
  /** The developer panel's way to this page. */
  hostLink: msg("Host status"),
} as const;

const AREA_TITLES = {
  memory_online: msg("Online copy of memory"),
  memory_writes: msg("Saving memory"),
  memory_nightly: msg("Nightly memory update"),
  backup: msg("Backups"),
  disk_space: msg("Space"),
  last_restart: msg("Last restart"),
  provider_plan: msg("AI account plans"),
  agents: msg("Agents"),
  connections: msg("Connections"),
} satisfies Record<Area, unknown>;

const STATE_LABELS = {
  ok: msg({ context: "a status: nothing wrong" })`Fine`,
  needs_attention: msg("Needs attention"),
  failing: msg({ context: "a status: not working" })`Failing`,
} satisfies Record<State, unknown>;

const SEVERITY: Readonly<Record<State, number>> = { failing: 0, needs_attention: 1, ok: 2 };

/** The page's control a row needing a person reuses; never a second copy of it. */
export type KinHostStatusControl =
  | "free_space"
  | "back_up"
  | "retry"
  | "open_connections"
  | "mark_handled";

/** What the page can do right now, from its own read of the host. */
export interface KinHostStatusAbilities {
  readonly canFreeSpace: boolean;
  readonly canBackUp: boolean;
  readonly canRetry: boolean;
}

export interface KinHostStatusRowView {
  readonly area: Area;
  readonly title: string;
  readonly state: State;
  readonly stateLabel: string;
  /** The server's own sentence: server text stays English. */
  readonly sentence: string;
  /** What a person can do, in the server's words; null when nothing is theirs to do. */
  readonly action: string | null;
  readonly when: string;
  readonly control: KinHostStatusControl | null;
  /** The restart Mark as handled names. */
  readonly episode: string | null;
  readonly accessibilityLabel: string;
}

export interface KinHostStatusView {
  /** Attention first, then the fine ones; empty when every area is fine. */
  readonly rows: ReadonlyArray<KinHostStatusRowView>;
  /** The one quiet line when every area is fine; null otherwise. */
  readonly allFine: string | null;
  /** With `allFine`: when Avalon Flow last restarted and what it said about it. */
  readonly lastRestart: string | null;
}

function controlFor(row: KinHostStatusRow, can: KinHostStatusAbilities | null) {
  if (row.state === "ok") return null;
  switch (row.area) {
    case "disk_space":
      return can?.canFreeSpace ? "free_space" : null;
    case "backup":
      return can?.canBackUp ? "back_up" : null;
    case "agents":
      return can?.canRetry ? "retry" : null;
    case "connections":
      return "open_connections";
    case "last_restart":
      return row.state === "needs_attention" && row.episode !== undefined ? "mark_handled" : null;
    default:
      return null;
  }
}

/**
 * The Status part from `kin.host.statusList`. `can` is null until the page's own host read lands,
 * so no tap is offered that the page couldn't run.
 */
export function kinHostStatusView(
  rows: ReadonlyArray<KinHostStatusRow>,
  now: number,
  can: KinHostStatusAbilities | null,
  resolve: M = mFallback,
): KinHostStatusView {
  const at = kinHostWhen(now);
  const restart = rows.find((row) => row.area === "last_restart");
  if (rows.length > 0 && rows.every((row) => row.state === "ok")) {
    const checked = rows.reduce((last, row) => (row.checkedAt > last ? row.checkedAt : last), "");
    return {
      rows: [],
      allFine: resolve(msg`Everything is working. Checked ${{ time: at(checked) }}.`),
      lastRestart:
        restart === undefined
          ? null
          : resolve(
              msg`Last restart at ${{ time: at(restart.since) }}: ${{ sentence: restart.sentence }}`,
            ),
    };
  }
  const ordered = rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => SEVERITY[a.row.state] - SEVERITY[b.row.state] || a.index - b.index)
    .map(({ row }) => row);
  return {
    rows: ordered.map((row) => {
      const title = resolve(AREA_TITLES[row.area]);
      const stateLabel = resolve(STATE_LABELS[row.state]);
      const when =
        row.state === "ok"
          ? resolve(msg`Checked ${{ time: at(row.checkedAt) }}`)
          : resolve(msg`Since ${{ since: at(row.since) }}, checked ${{ time: at(row.checkedAt) }}`);
      return {
        area: row.area,
        title,
        state: row.state,
        stateLabel,
        sentence: row.sentence,
        action: row.state === "ok" ? null : row.action,
        when,
        control: controlFor(row, can),
        episode: row.episode ?? null,
        accessibilityLabel: kinSentences([
          title,
          stateLabel,
          row.sentence,
          row.state === "ok" ? null : row.action,
        ]),
      };
    }),
    allFine: null,
    lastRestart: null,
  };
}

/** What the Status part shows when the read failed, said as `kinFailure` says it. */
export function kinHostStatusFailure(cause: unknown, resolve: M = mFallback) {
  const failure = kinFailure(cause, resolve(KIN_HOST_STATUS_COPY.failed));
  return failure.kind === "refused"
    ? { refused: true, retry: false, text: resolve(KIN_HOST_STATUS_COPY.refused) }
    : { refused: false, retry: failure.retry, text: failure.text };
}

/** The line after Mark as handled. */
export const kinRestartHandledLine = (
  result: { readonly cleared: boolean },
  resolve: M = mFallback,
) => resolve(result.cleared ? KIN_HOST_STATUS_COPY.handled : KIN_HOST_STATUS_COPY.alreadyHandled);

/** The label of a row's reused control; the page's own controls keep their own words. */
export function kinHostStatusControlLabel(control: KinHostStatusControl, resolve: M = mFallback) {
  switch (control) {
    case "free_space":
      return KIN_HOST_COPY.freeSpace;
    case "back_up":
      return KIN_HOST_COPY.backUp;
    case "retry":
      return KIN_HOST_COPY.retry;
    case "open_connections":
      return resolve(KIN_HOST_STATUS_COPY.openConnections);
    case "mark_handled":
      return resolve(KIN_HOST_STATUS_COPY.markHandled);
  }
}
