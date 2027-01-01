import type {
  AvalonComputerNotice,
  AvalonHostRatesProblem,
  AvalonHostStatusRow,
} from "@t3tools/contracts/avalonHostCare";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

import { avalonFailure } from "./avalonAnswers.ts";
import { AVALON_HOST_COPY, avalonHostWhen } from "./avalonHostCare.ts";
import { avalonSentences } from "./avalonScreenState.ts";

type Area = AvalonHostStatusRow["area"];
type State = AvalonHostStatusRow["state"];

/** The host page's Status part: one set of words on web and phone. */
export const AVALON_HOST_STATUS_COPY = {
  title: msg({ context: "heading: how each part of the host computer is doing" })`Status`,
  refresh: msg("Refresh"),
  notices: msg("Recent notices"),
  attention: msg("Needs attention"),
  settingsAttention: msg("Settings. Avalon Flow’s computer needs attention."),
  openAgents: msg("Open Agents"),
  loading: msg("Reading how each part is doing…"),
  failed: msg("Couldn't read the status of Avalon Flow's computer."),
  refused: msg("Only owners and teammates who manage company settings can see this status."),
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
  exchange_rates: msg("Exchange rates"),
} satisfies Record<AvalonHostStatusRowView["area"], unknown>;

export const AVALON_HOST_STATE_LABELS = {
  ok: msg({ context: "a status: nothing wrong" })`Fine`,
  needs_attention: msg("Needs attention"),
  failing: msg({ context: "a status: not working" })`Failing`,
} satisfies Record<State, unknown>;

/** Only failing services light the Settings gear dot; milder states stay readable inside Settings. */
export const avalonComputerNeedsAttention = (rows: ReadonlyArray<AvalonHostStatusRow>) =>
  rows.some((row) => row.state === "failing");

/** The page's control a row needing a person reuses; never a second copy of it. */
export type AvalonHostStatusControl =
  | "free_space"
  | "back_up"
  | "retry"
  | "open_connections"
  | "mark_handled";

/** What the page can do right now, from its own read of the host. */
export interface AvalonHostStatusAbilities {
  readonly canFreeSpace: boolean;
  readonly canBackUp: boolean;
  readonly canRetry: boolean;
}

export interface AvalonHostStatusRowView {
  readonly area: Area | "exchange_rates";
  readonly title: string;
  readonly state: State;
  readonly stateLabel: string;
  /** The server's own sentence: server text stays English. */
  readonly sentence: string;
  /** What a person can do, in the server's words; null when nothing is theirs to do. */
  readonly action: string | null;
  readonly when: string;
  readonly control: AvalonHostStatusControl | null;
  /** The restart Mark as handled names. */
  readonly episode: string | null;
  readonly accessibilityLabel: string;
}

export interface AvalonHostStatusView {
  /** Only what needs a person, the worst first. */
  readonly rows: ReadonlyArray<AvalonHostStatusRowView>;
  /** One line when no row is shown; null beside rows, which say it all, or with no report. */
  readonly fine: string | null;
}

type ShownRow = Omit<AvalonHostStatusRow, "area"> & Pick<AvalonHostStatusRowView, "area">;

function controlFor(row: ShownRow, can: AvalonHostStatusAbilities | null) {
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
 * The Status part from `avalon.host.statusList`. `can` is null until the page's own host read lands,
 * so no tap is offered that the page couldn't run. `spaceShown` is the page's own Space section
 * already saying the disk is low or full. `rates` comes with the page's own read.
 */
export function avalonHostStatusView(
  rows: ReadonlyArray<AvalonHostStatusRow>,
  now: number,
  can: AvalonHostStatusAbilities | null,
  resolve: M = mSource,
  spaceShown = false,
  rates: AvalonHostRatesProblem | null = null,
): AvalonHostStatusView {
  const at = avalonHostWhen(now);
  const ratesRow: ReadonlyArray<ShownRow> =
    rates === null ? [] : [{ ...rates, area: "exchange_rates", state: "needs_attention" }];
  const wrong = [...rows, ...ratesRow]
    .filter((row) => row.state !== "ok")
    .sort((a, b) => Number(b.state === "failing") - Number(a.state === "failing"));
  const checked = rows.reduce((last, row) => (row.checkedAt > last ? row.checkedAt : last), "");
  const shown = spaceShown ? wrong.filter((row) => row.area !== "disk_space") : wrong;
  return {
    rows: shown.map((row) => {
      const title = resolve(AREA_TITLES[row.area]);
      const stateLabel = resolve(AVALON_HOST_STATE_LABELS[row.state]);
      return {
        area: row.area,
        title,
        state: row.state,
        stateLabel,
        sentence: row.sentence,
        action: row.action,
        when: resolve(
          msg`Since ${{ since: at(row.since) }}, checked ${{ time: at(row.checkedAt) }}`,
        ),
        control: controlFor(row, can),
        episode: row.episode ?? null,
        accessibilityLabel: avalonSentences([title, stateLabel, row.sentence, row.action]),
      };
    }),
    fine:
      shown.length > 0 || rows.length === 0
        ? null
        : spaceShown
          ? resolve(msg("Space needs attention. Everything else is working."))
          : resolve(msg`Everything is working. Checked ${{ time: at(checked) }}.`),
  };
}

function noticeArea(id: string): Area | null {
  if (id.startsWith(STORED_ID.trouble)) {
    switch (id.split(":").at(-2)) {
      case "space":
        return "disk_space";
      case "backup":
        return "backup";
      case "connection":
        return "connections";
      case "memory":
        return "memory_writes";
      default:
        return "agents";
    }
  }
  if (id.startsWith(STORED_ID.noLead)) return "agents";
  if (id.startsWith(`${STORED_ID.host}low-space:`)) return "disk_space";
  if (id.startsWith(`${STORED_ID.host}backup-failed:`)) return "backup";
  if (id.startsWith(STORED_ID.offline)) return "last_restart";
  if (id.startsWith(STORED_ID.dreamFailed)) return "memory_nightly";
  if (id.startsWith(STORED_ID.memoryWrite)) return "memory_writes";
  if (id.startsWith(STORED_ID.memory)) return "memory_online";
  return null;
}

/** Keep the event's words separate from what the computer says about that area now. */
export function avalonComputerNotices(
  notices: ReadonlyArray<AvalonComputerNotice>,
  rows: ReadonlyArray<AvalonHostStatusRow> | null,
  now: number,
  can: AvalonHostStatusAbilities | null,
  resolve: M = mSource,
) {
  const current = avalonHostStatusView(rows ?? [], now, can, resolve);
  return notices.map((notice) => {
    const id = notice.messageId;
    const area = noticeArea(id);
    const row = rows?.find((item) => item.area === area);
    // An older restart must never offer to mark a newer one handled.
    const active = current.rows.find(
      (item) =>
        item.area === area &&
        (item.control !== "mark_handled" || id === `${STORED_ID.offline}${item.episode}`),
    );
    const title =
      area !== null
        ? resolve(AREA_TITLES[area])
        : id.startsWith(STORED_ID.reminderFailed)
          ? resolve(msg("Reminder"))
          : id.startsWith(STORED_ID.runningSpend)
            ? resolve(msg("Agent usage"))
            : resolve(msg("Computer notice"));
    const state =
      row !== undefined
        ? resolve(AVALON_HOST_STATE_LABELS[row.state])
        : area !== null
          ? resolve(msg("Status unavailable"))
          : notice.waiting
            ? resolve(AVALON_HOST_STATUS_COPY.attention)
            : resolve(msg("For information"));
    return {
      id,
      title,
      body: notice.body,
      when: avalonHostWhen(now)(notice.createdAt),
      status: resolve(msg`Now: ${{ state }}`),
      action: active?.action ?? null,
      active,
      openAgents: id.startsWith(STORED_ID.noLead) && active !== undefined,
    };
  });
}

/** What the Status part shows when the read failed, said as `avalonFailure` says it. */
export function avalonHostStatusFailure(cause: unknown, resolve: M = mSource) {
  const failure = avalonFailure(cause, resolve(AVALON_HOST_STATUS_COPY.failed));
  return failure.kind === "refused"
    ? { refused: true, retry: false, text: resolve(AVALON_HOST_STATUS_COPY.refused) }
    : { refused: false, retry: failure.retry, text: failure.text };
}

/** The line after Mark as handled. */
export const avalonRestartHandledLine = (
  result: { readonly cleared: boolean },
  resolve: M = mSource,
) =>
  resolve(
    result.cleared ? AVALON_HOST_STATUS_COPY.handled : AVALON_HOST_STATUS_COPY.alreadyHandled,
  );

/** The label of a row's reused control; the page's own controls keep their own words. */
export function avalonHostStatusControlLabel(
  control: AvalonHostStatusControl,
  resolve: M = mSource,
) {
  switch (control) {
    case "free_space":
      return AVALON_HOST_COPY.freeSpace;
    case "back_up":
      return AVALON_HOST_COPY.backUp;
    case "retry":
      return AVALON_HOST_COPY.retry;
    case "open_connections":
      return resolve(AVALON_HOST_STATUS_COPY.openConnections);
    case "mark_handled":
      return resolve(AVALON_HOST_STATUS_COPY.markHandled);
  }
}
