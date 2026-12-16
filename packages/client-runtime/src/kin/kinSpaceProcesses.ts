import type {
  KinSpaceOpenedRecord,
  KinRecord,
  KinProjectRow,
  KinSpaceShapeInput,
  KinSpaceShapeResult,
  KinSpaceView,
} from "@t3tools/contracts";
import { mFallback, msg, type M } from "gt-i18n";

import { KIN_CHECK_CONNECTION, kinWonConflictName } from "./kinAnswers.ts";
import type { KinListOutcome } from "./kinLists.ts";

/**
 * A space's workflows as its home shows them: what each does, how it last went, and the few
 * buttons a person may press. People set workflows up by asking their Chief in chat; the screen
 * only turns them on, pauses them, runs them by hand, answers their reviews, retries a failed
 * step, stops waiting runs and removes them (the Chief can bring a removed one back).
 */
export type KinSpaceProcess = NonNullable<KinSpaceView["processes"]>[number];
type ProcessAction = NonNullable<KinSpaceShapeInput["processAction"]>;
export type KinSpaceProcessVerb = ProcessAction["action"];

export type KinWorkProcessRow =
  | Pick<KinRecord, "key" | "rev" | "sensitive" | "sensitiveInherited" | "confirmed" | "shared">
  | Pick<KinProjectRow, "key" | "rev" | "sensitive" | "sensitiveInherited">;

export type KinProcessRecord =
  | KinSpaceOpenedRecord
  | {
      readonly list: KinSpaceOpenedRecord["list"];
      readonly row: KinWorkProcessRow;
    };

export function kinSpaceRecordButtons(
  processes: KinSpaceView["processes"],
  opened: KinProcessRecord,
) {
  const { row } = opened;
  if (row.sensitive || ("sensitiveInherited" in row && row.sensitiveInherited)) return [];
  if ("confirmed" in row && (!row.confirmed || !row.shared)) return [];
  return (
    processes?.filter(
      (process) =>
        process.recordList === opened.list &&
        process.status === "active" &&
        !process.otherMaker &&
        !process.listArchived,
    ) ?? []
  );
}

export const KIN_SPACE_PROCESS_COPY = {
  section: msg("Workflows"),
  draft: msg("Not on yet"),
  active: msg("On"),
  paused: msg("Paused"),
  details: msg("Workflow steps"),
  listArchived: msg("This workflow is paused because its list is archived."),
  hideSteps: msg("Hide steps"),
  latest: msg("Last time"),
  askChief: msg("Ask your Chief in chat to set up or change a workflow."),
  maker: msg("Created by"),
  turnOn: msg("Turn on"),
  resume: msg("Resume"),
  pause: msg("Pause"),
  run: msg("Run now"),
  approve: msg("Approve"),
  decline: msg("Decline"),
  retry: msg("Retry step"),
  stop: msg("Stop pending runs"),
  remove: msg("Remove"),
  review: msg("Waiting for your review"),
  confirmTurnOn: msg("Turn on this workflow?"),
  confirmResume: msg("Resume this workflow?"),
  confirmApprove: msg("Approve this step?"),
  confirmDecline: msg("Decline this step?"),
  confirmApproveDetail: msg("The workflow carries on from here."),
  confirmDeclineDetail: msg("The workflow stops this time and nothing more is done."),
  confirmStop: msg("Stop pending runs?"),
  confirmStopDetail: msg(
    "Waiting runs and failed steps stop, and nothing more is done for them. It stays paused.",
  ),
  confirmRemove: msg("Remove this workflow?"),
  confirmRemoveDetail: msg(
    "It leaves this Space and any waiting runs stop. Its history is kept, and your Chief can bring it back.",
  ),
  cancel: msg("Cancel"),
  started: msg("Started"),
  retrying: msg("Trying that step again"),
  removed: msg("Workflow removed. Ask your Chief to bring it back."),
  removeOtherDetail: msg("Pending runs will stop. The workflow history will be kept."),
  removedOther: msg("Workflow removed."),
} as const;

const otherPerson = msg(
  "Someone else already has a rule for won deals turned on. Ask them to change it.",
);
const reopened = msg("The deal was reopened before the task was made.");
const unavailable = msg("The deal is no longer available for this task.");

export function kinSpaceProcessMessage(text: string, resolve: M = mFallback) {
  if (text === reopened || text === unavailable || text === otherPerson) return resolve(text);
  const name = kinWonConflictName(text);
  return name ? resolve(msg`A Won rule is already on. Change “${{ name }}” instead.`) : text;
}

type Copy = (typeof KIN_SPACE_PROCESS_COPY)[keyof typeof KIN_SPACE_PROCESS_COPY];

export interface KinSpaceProcessButton {
  readonly action: KinSpaceProcessVerb;
  readonly label: Copy;
  /** Asked again in a dialog before sending; the dialog shows `confirm.detail` in full. */
  readonly confirm: {
    readonly title: Copy;
    readonly detail: "summary" | "question";
    readonly note?: Copy;
  } | null;
  readonly primary: boolean;
}

const c = KIN_SPACE_PROCESS_COPY;

export const kinSpaceRecordStarted = (process: KinSpaceProcess, resolve: M) =>
  `${resolve(c.started)} · ${resolve(c.section)} → ${process.name}`;

/** The buttons a workflow offers in its current state; a pending review comes first. */
export function kinSpaceProcessButtons(process: KinSpaceProcess): readonly KinSpaceProcessButton[] {
  const pause: KinSpaceProcessButton = {
    action: "pause",
    label: c.pause,
    confirm: null,
    primary: false,
  };
  const review: KinSpaceProcessButton[] = process.review
    ? [
        {
          action: "approve",
          label: c.approve,
          confirm: { title: c.confirmApprove, detail: "question", note: c.confirmApproveDetail },
          primary: true,
        },
        {
          action: "decline",
          label: c.decline,
          confirm: { title: c.confirmDecline, detail: "question", note: c.confirmDeclineDetail },
          primary: false,
        },
      ]
    : [];
  const remove: KinSpaceProcessButton = {
    action: "remove",
    label: c.remove,
    confirm: {
      title: c.confirmRemove,
      detail: "summary",
      note: process.canRemoveOther ? c.removeOtherDetail : c.confirmRemoveDetail,
    },
    primary: false,
  };
  if (process.otherMaker !== undefined) {
    if (process.status === "active") return [pause];
    return process.canRemoveOther ? [remove] : [];
  }
  switch (process.status) {
    case "draft":
      return [
        ...review,
        {
          action: "activate",
          label: c.turnOn,
          confirm: { title: c.confirmTurnOn, detail: "summary" },
          primary: !process.review,
        },
        remove,
      ];
    case "paused": {
      const buttons: KinSpaceProcessButton[] = [
        ...review,
        {
          action: "activate",
          label: c.resume,
          confirm: { title: c.confirmResume, detail: "summary" },
          primary: !process.review,
        },
        ...(process.pending || process.canStopFailed
          ? [
              {
                action: "stop" as const,
                label: c.stop,
                confirm: {
                  title: c.confirmStop,
                  detail: "summary" as const,
                  note: c.confirmStopDetail,
                },
                primary: false,
              },
            ]
          : []),
        remove,
      ];
      return process.listArchived
        ? buttons.filter((button) => button.action !== "activate")
        : buttons;
    }
    case "active": {
      const first = !process.review && !process.retry;
      return [
        ...review,
        ...(process.retry
          ? [{ action: "retry" as const, label: c.retry, confirm: null, primary: !process.review }]
          : []),
        ...(process.manual
          ? [{ action: "run" as const, label: c.run, confirm: null, primary: first }]
          : []),
        pause,
      ];
    }
  }
}

export const kinSpaceProcessStatus = (process: KinSpaceProcess) => c[process.status];

/** One press as sent: approving or declining names the run under review, a retry its failed step. */
export function kinSpaceProcessAction(
  process: KinSpaceProcess,
  action: KinSpaceProcessVerb,
  requestId: string,
): ProcessAction {
  const run =
    action === "approve" || action === "decline"
      ? process.review?.run
      : action === "retry"
        ? process.retry
        : undefined;
  return {
    id: process.id,
    rev: process.rev,
    action,
    requestId,
    ...(run === undefined ? {} : { run }),
    // The host keeps a yes to Only me tasks even if the list was shared while this was open.
    ...(action === "activate" && process.onlyMe ? { onlyMe: true as const } : {}),
  };
}

/**
 * Request ids that survive an uncertain send. The same press on the same version of a workflow
 * reuses its id until the host gives a definite answer, so a retry can't run anything twice.
 */
export function kinSpaceProcessRequests(newId: () => string) {
  const ids = new Map<string, string>();
  let recent: { key: string; id: string; at: number } | undefined;
  const intent = (
    process: KinSpaceProcess,
    action: KinSpaceProcessVerb,
    record?: ProcessAction["record"],
  ) =>
    record
      ? JSON.stringify([process.id, process.rev, action, record.key, record.rev])
      : JSON.stringify([
          process.id,
          process.rev,
          action,
          process.review?.run ?? null,
          process.retry ?? null,
        ]);
  return {
    idFor: (
      process: KinSpaceProcess,
      action: KinSpaceProcessVerb,
      record?: ProcessAction["record"],
    ) => {
      const key = intent(process, action, record);
      // A local host can acknowledge the first tap before the second tap lands.
      if (record && recent?.key === key && performance.now() - recent.at < 750) return recent.id;
      const known = ids.get(key);
      if (known !== undefined) return known;
      const id = newId();
      ids.set(key, id);
      return id;
    },
    settle: (
      process: KinSpaceProcess,
      action: KinSpaceProcessVerb,
      record?: ProcessAction["record"],
    ) => {
      const key = intent(process, action, record);
      const id = ids.get(key);
      if (record && id) recent = { key, id, at: performance.now() };
      ids.delete(key);
    },
  };
}

/**
 * What a press came to: done, or the problem to show (null: no answer came, so the connection).
 * `uncertain` keeps the request id for a retry; a definite answer starts the next press afresh.
 */
export function kinSpaceProcessOutcome(
  out: KinListOutcome<KinSpaceShapeResult> | null,
):
  | { readonly done: true }
  | { readonly done: false; readonly problem: string | null; readonly uncertain: boolean } {
  if (out === null) return { done: false, problem: null, uncertain: true };
  if (!out.ok)
    return { done: false, problem: out.problem, uncertain: !out.changed && out.retry !== false };
  if (out.value.ok) return { done: true };
  return { done: false, problem: out.value.errors[0]?.message ?? null, uncertain: false };
}

export type KinSpaceProcessRequests = ReturnType<typeof kinSpaceProcessRequests>;

export const kinSpaceProcessKey = (process: KinSpaceProcess): string =>
  `${process.id}:${process.rev}:${process.review?.run ?? ""}:${process.retry ?? ""}`;

/** Runs one workflow action, settling its request id only once the host gives a definite answer. */
export async function runKinSpaceProcessAction(
  process: KinSpaceProcess,
  action: KinSpaceProcessVerb,
  requests: KinSpaceProcessRequests,
  send: {
    readonly shape: (
      input: Pick<KinSpaceShapeInput, "processAction">,
    ) => Promise<KinListOutcome<KinSpaceShapeResult>>;
  },
  resolve: M = mFallback,
  record?: ProcessAction["record"],
): Promise<{ readonly done: true } | { readonly done: false; readonly problem: string }> {
  const out = await send
    .shape({
      processAction: {
        ...kinSpaceProcessAction(process, action, requests.idFor(process, action, record)),
        ...(record ? { record: { key: record.key, rev: record.rev } } : {}),
      },
    })
    .catch(() => null);
  const result = kinSpaceProcessOutcome(out);
  if (result.done || !result.uncertain) requests.settle(process, action, record);
  return result.done
    ? { done: true }
    : { done: false, problem: result.problem ?? resolve(KIN_CHECK_CONNECTION) };
}
