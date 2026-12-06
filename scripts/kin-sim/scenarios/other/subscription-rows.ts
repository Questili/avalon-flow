import { KinListDefinition, KinWorkListResult } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { fixtureCurrency } from "./fixture-currency.ts";
import { replace } from "./list-variants.ts";
import { hang, readFault } from "./read-faults.ts";
import { subscriptionsMissing } from "./subscriptions.ts";
import type { SimHandle, SimRule, SimScenario } from "./types.local.ts";

const decodeList = Schema.decodeUnknownSync(Schema.toCodecJson(KinListDefinition));
const decodeRows = Schema.decodeUnknownSync(Schema.toCodecJson(KinWorkListResult));
const method = "kin.work.list";
const list = "subscriptions";
const name = "Archive proofing tools";
const longName = "Colour proofing and archival font library for the winter catalogue";
const at = "2026-12-01T10:00:00.000Z";
const due = "2026-12-17T10:00:00.000Z";

function rowsFixture(currency: string, count: number, cancelled = false) {
  const lists = replace("kin.work.lists", {
    lists: [
      decodeList({
        list,
        name: "Subscriptions",
        prefix: "SUB",
        builtIn: false,
        states: ["open", "dropped"],
        stateLabels: {},
        defaultState: "open",
        categories: [],
        fields: [],
        sensitive: true,
        amount: true,
        currency,
        archivedAt: null,
        rev: 1,
        open: cancelled ? 0 : count,
      }),
    ],
  });
  const records = Array.from({ length: count }, (_, i) => ({
    recordId: `sim-subscription-${i + 1}`,
    key: `SUB-${i + 1}`,
    orgId: "kin-default",
    list,
    title: count <= 1 ? name : `${longName} ${i + 1}`,
    state: cancelled ? "dropped" : "open",
    waitingOn: null,
    owner: { _tag: "person", personId: "kin-default-owner" },
    category: null,
    side: "ours",
    dueAt: due,
    dueAllDay: false,
    late: false,
    confirmed: true,
    sensitive: true,
    working: false,
    pullRequest: null,
    rev: 1,
    createdAt: at,
    updatedAt: at,
    closedAt: cancelled ? at : null,
    amount: { currency, minor: 24700 + i * 100 },
    ...(cancelled ? {} : { repeat: { every: "month" } }),
  }));
  const page = decodeRows({ records, total: count, nextCursor: null, seq: 1000, asOf: at });
  return [
    lists,
    { ...replace(method, page), match: { method, payloadContains: { list } } },
  ] as const satisfies ReadonlyArray<SimRule>;
}

function fixtureRows(count: number, cancelled = false, extra: ReadonlyArray<SimRule> = []) {
  return async (sim: SimHandle) => {
    await sim.setRules([...rowsFixture(await fixtureCurrency(sim), count, cancelled), ...extra]);
  };
}

export function subscriptionRows(count: 0 | 1 | 150): SimScenario {
  const kind = count === 0 ? "empty" : count === 1 ? "one" : "huge";
  const suffix = count === 0 ? "" : "." + kind;
  return {
    id: `other.subscriptions.${kind}`,
    title: `Subscriptions: list with ${count} active entries`,
    covers: [
      `web.subscriptions.empty-view-active-length-0${suffix}`,
      ...(count < 150 ? [`web.subscriptions.empty-view-renewing-length-0${suffix}`] : []),
      ...(count === 0 ? ["web.subscriptions.empty-props-lines-length-0"] : []),
      ...(count === 1 ? ["web.subscriptions.status-props-canchange-props-oncancel-undefined"] : []),
    ],
    as: "owner",
    open: subscriptionsMissing.open,
    setup: fixtureRows(count),
    settle: { text: count === 0 ? "Nothing active." : `Active · ${count}` },
  };
}

export const subscriptionsRowsLoading = {
  ...subscriptionRows(0),
  id: "other.subscriptions.rows-loading",
  title: "Subscriptions: list definition known, entries still pending",
  covers: ["web.subscriptions.empty-state-loading-state-records-length-0"],
  setup: async (sim) => {
    const [definition] = rowsFixture(await fixtureCurrency(sim), 0);
    await sim.setRules([
      definition,
      { ...hang(method), match: { method, payloadContains: { list } } },
    ]);
  },
  steps: [{ do: "wait", target: "Add a subscription" }],
  settle: { text: "Loading subscriptions" },
} satisfies SimScenario;

export const subscriptionCancelled = {
  ...subscriptionRows(1),
  id: "other.subscriptions.cancelled",
  title: "Subscriptions: a cancelled entry has a restore action",
  covers: ["web.subscriptions.role-props-canchange-props-onundo-undefined"],
  setup: fixtureRows(1, true),
  settle: { text: "Not cancelled" },
} satisfies SimScenario;

export const subscriptionCancelRefused = {
  ...subscriptionRows(1),
  id: "other.subscriptions.cancel-refused",
  title: "Subscriptions: cancelling an entry is refused",
  covers: ["web.subscriptions.banner-error"],
  setup: fixtureRows(1, false, [readFault("kin.work.update", "refused")]),
  steps: [{ do: "tap", target: `Mark cancelled: ${name}` }],
  settle: { text: "You cannot read this part of the studio." },
} satisfies SimScenario;

export const subscriptionCancelPending = {
  ...subscriptionRows(1),
  id: "other.subscriptions.cancel-pending",
  title: "Subscriptions: a cancellation stays in flight",
  covers: ["web.subscriptions.pending-cancel"],
  setup: fixtureRows(1, false, [hang("kin.work.update")]),
  steps: [{ do: "tap", target: `Mark cancelled: ${name}` }],
  settle: { text: "Cancel" },
} satisfies SimScenario;

export const subscriptionUndoPending = {
  ...subscriptionCancelled,
  id: "other.subscriptions.undo-pending",
  title: "Subscriptions: restoring a cancelled subscription stays in flight",
  covers: ["web.subscriptions.pending-kin-subscriptions-undocancel"],
  setup: fixtureRows(1, true, [hang("kin.work.update")]),
  steps: [{ do: "tap", target: "Not cancelled" }],
} satisfies SimScenario;

export const subscriptionCancelSucceeded = {
  ...subscriptionRows(1),
  id: "other.subscriptions.cancelled-notice",
  title: "Subscriptions: a completed cancellation offers Undo",
  covers: ["web.subscriptions.banner-success"],
  async setup(sim) {
    const currency = await fixtureCurrency(sim);
    const [definition, before] = rowsFixture(currency, 1);
    const [, after] = rowsFixture(currency, 1, true);
    const [cancelled] = decodeRows(
      after.action.kind === "replace" ? after.action.value : null,
    ).records;
    if (cancelled === undefined) throw new Error("Expected a cancelled subscription fixture");
    const update = "kin.work.update";
    await sim.setRules([
      definition,
      { ...before, id: "other.subscription-before-cancel", times: 2 },
      after,
      {
        ...replace(update, {
          ...cancelled,
          notes: "",
          source: { chatId: null, messageId: null },
          assignedBy: null,
          assignedAt: null,
          createdBy: { _tag: "system" },
          links: [],
          changes: [],
        }),
        match: { method: update, payloadContains: { key: cancelled.key, state: "dropped" } },
      },
    ]);
  },
  steps: [{ do: "tap", target: `Mark cancelled: ${name}` }],
  settle: { text: `Marked ${name} cancelled.` },
} satisfies SimScenario;
