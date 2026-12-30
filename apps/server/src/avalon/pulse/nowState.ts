import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { formatAvalonWhen, AVALON_TEXT_LOCALE } from "@t3tools/contracts/avalonWhen";
import type { AvalonRecordId } from "@t3tools/contracts/avalonWork";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { oneLine } from "../text.ts";
import { markShown } from "../spaceEngine/build/outside.ts";
import {
  isRowDone,
  recordTitle,
  resolveRecordForViewer,
  whoFor,
} from "../spaceEngine/service/chatRefs.ts";
import { stageLabels } from "../spaceEngine/service/shapes.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { githubRef, readGithubLinkSets } from "../triggers/deferralGithub.ts";

const CONNECTION_LIMIT = 30;
const connectionStates = {
  active: "signed in",
  needs_sign_in: "needs signing in again",
  needs_review: "needs a look in Settings › Connections",
  error: "needs a look in Settings › Connections",
};

export interface NowState {
  readonly at: string;
  readonly lines: ReadonlyArray<string>;
}

/** Every line is a connection that works, or one its owner paused: nothing here to tell. */
export const nowSettled = (now: NowState) =>
  now.lines.every((line) => /: (?:signed in|paused)$/.test(line));

export const RoutineHasNowState = Context.Reference("t3/avalon/pulse/nowState/RoutineHasNowState", {
  defaultValue: () => false,
});

export const readNowState = Effect.fn("AvalonNowState.read")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly owner: AvalonPersonId;
  readonly at: number;
  readonly zone: string;
  readonly links: ReadonlyArray<string>;
  readonly wakeupId?: string;
  readonly pulseRecords?: ReadonlyArray<AvalonRecordId>;
}) {
  const { orgId, owner } = input;
  const sql = yield* SqlClient.SqlClient;
  const connections = yield* sql<{
    label: string;
    account: string | null;
    state: keyof typeof connectionStates;
    pausedAt: number | null;
    total: number;
  }>`SELECT label, account_label AS account, state, paused_at AS "pausedAt",
      COUNT(*) OVER () AS total
    FROM avalon_connections WHERE org_id = ${orgId} AND removed_at IS NULL
      AND (person_id IS NULL OR person_id = ${owner})
    ORDER BY label, connection_id LIMIT ${CONNECTION_LIMIT}`;
  const lines = connections.map(({ label, account, state, pausedAt }) => {
    const name = oneLine(label);
    const address = oneLine(account ?? "");
    const subject = address === "" || address === name ? name : `${name} (${address})`;
    return `${subject}: ${pausedAt === null ? connectionStates[state] : "paused"}`;
  });
  const more = (connections[0]?.total ?? 0) - connections.length;
  if (more > 0) lines.push(`and ${more} more connections`);

  const store = yield* spaceStore();
  const company = yield* store.company(orgId);
  const who = yield* whoFor(orgId, owner);
  const records: Array<string> = [];
  const shown: Array<string> = [];
  for (const link of new Set(input.links)) {
    const record = githubRef(link)
      ? undefined
      : yield* resolveRecordForViewer(orgId, who, link, company);
    if (record === undefined) continue;
    const { cKind, row } = record;
    const stage = stageLabels(cKind).find((one) => one.id === row.stage)?.label;
    const state = stage ?? (isRowDone(cKind, row) ? "done" : "open");
    shown.push(row.id);
    records.push(`${row.id} ${oneLine(recordTitle(cKind, row))}: ${state}`);
  }
  if (input.wakeupId !== undefined)
    yield* markShown({ orgId, wakeupId: input.wakeupId }, store, who, shown);
  const pulls: Array<string> = [];
  for (const id of input.pulseRecords ?? []) {
    const row = yield* store.record(orgId, who, id);
    for (const cell of Object.values(row?.cells ?? {}))
      for (const value of Array.isArray(cell) ? cell : [cell])
        if (typeof value === "string" && githubRef(value) !== undefined) pulls.push(value);
  }
  const refs = new Map<string, { link: string; name: string }>();
  for (const link of [...input.links, ...pulls]) {
    const ref = githubRef(link);
    if (ref === undefined) continue;
    const name = `${ref.repo}#${ref.number}`;
    if (!refs.has(name.toLowerCase())) refs.set(name.toLowerCase(), { link, name });
  }
  const github = [...refs.values()];
  if (github.length > 0) {
    const states = yield* readGithubLinkSets(
      orgId,
      github.map(({ link }) => [link]),
    );
    for (const [index, { link, name }] of github.entries()) {
      const state = states[index]?.[0];
      if (state === undefined) {
        lines.push(`${link}: Avalon Flow couldn't check it now`);
        continue;
      }
      const author = state.author === undefined ? "" : ` by ${state.author}`;
      const assigned =
        state.assignees.length === 0 ? "" : `, assigned to ${state.assignees.join(", ")}`;
      lines.push(`${name}${author}: ${state.state}${assigned}`);
    }
  }
  lines.push(...records);
  return {
    at: formatAvalonWhen(input.at, "dayTime", { zone: input.zone, locale: AVALON_TEXT_LOCALE }),
    lines,
  } satisfies NowState;
});
