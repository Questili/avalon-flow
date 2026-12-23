import { cutText, plural } from "../text.ts";
import { pauseMailRulesFor } from "../arrivals/ruleLifecycle.ts";
import {
  AvalonCardAsker,
  AvalonChatError,
  AvalonChatId,
  type AvalonChoiceOutcome,
  AvalonEventId,
  AvalonMessageId,
  type AvalonOrgId,
  AvalonPersonId,
  AvalonWidgetId,
  AVALON_SCOPE_COMPANY,
  avalonPrivateScopeId,
  STORED_ID,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { DAY_MS } from "../durations.ts";
import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "../lead/orgLeads.ts";
import { noticeHolder } from "../pulse/holderNotice.ts";
import {
  editablePersonFields,
  everyRow,
  isRowDone,
  kindCountLabel,
  systemWho,
  whoFor,
} from "../spaceEngine/service/chatRefs.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { EVERYONE } from "../spaceEngine/store/held.ts";
import type { C, CKind } from "../spaceEngine/lang.ts";
import type { Cmd, RawRow } from "../spaceEngine/types.ts";
import { ScopedMemoryStore } from "../storage/ScopedMemoryStore.ts";
import { sharedChatOf } from "../triggers/deferralOrigin.ts";
import { scheduleState } from "../triggers/scheduleLive.ts";
import type { LeaverPlan } from "../widgets/cardPlans.ts";
import { isOwnerLevelSql } from "./AvalonAccess.ts";
import * as Handovers from "./AvalonHandovers.ts";

/*
 * When someone who holds open records in any Space leaves: one card for the owner level, in the
 * owner's chat with the Chief of staff, with "Give them to…" one person or "Leave them as they
 * are". The owner or any co-owner answers it once. Everything said here is Avalon Flow's own words.
 */

const LEAVER_OWNERS_ONLY = new AvalonChatError({
  reason: "not_allowed",
  message: "Only an owner can hand over what someone who left looked after.",
});

/** One option per person who could take them, and Leave: a choice card holds eight. */
const RECEIVERS_SHOWN = 7;
const LABEL_MAX = 80;
const LEAVE = "Leave them as they are";
/** The longest a host ask may live (`AvalonAsks.open`); one that runs out comes back (`leaverCardsAgain`). */
const ASK_LIFE_MS = 30 * DAY_MS;

type KindHeld = {
  readonly space: string;
  readonly kind: string;
  readonly label: string;
  readonly count: number;
};

type LeaverRecord = {
  readonly space: string;
  readonly kind: string;
  readonly cKind: CKind;
  readonly row: RawRow;
  readonly patch: Readonly<Record<string, unknown>>;
};

/** "4 deals, 2 clients and 5 tasks": only the kinds there are, named from each Space's `words`. */
const heldText = (held: ReadonlyArray<KindHeld>) => {
  const parts = held.filter((one) => one.count > 0).map((one) => one.label);
  return parts.length < 2
    ? (parts[0] ?? "nothing open")
    : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
};
const recordCount = (held: ReadonlyArray<KindHeld>) =>
  held.reduce((sum, one) => sum + one.count, 0);

const summarizeHeld = (
  c: C,
  records: ReadonlyArray<Pick<LeaverRecord, "space" | "kind">>,
): ReadonlyArray<KindHeld> => {
  const counts = new Map<string, { space: string; kind: string; count: number }>();
  for (const rec of records) {
    const entry = counts.get(rec.kind) ?? { space: rec.space, kind: rec.kind, count: 0 };
    entry.count += 1;
    counts.set(rec.kind, entry);
  }
  return [...counts.values()]
    .toSorted((a, b) => a.space.localeCompare(b.space) || a.kind.localeCompare(b.kind))
    .map((entry) => ({
      ...entry,
      label: kindCountLabel(c, entry.kind, entry.count),
    }));
};

/** Every unfinished record in a running Space that names `personId` in a field people can change. */
const findLeaverRecords = Effect.fn("AvalonLeaver.findRecords")(function* (
  orgId: AvalonOrgId,
  fromPersonId: string,
  toPersonId?: string,
) {
  const store = yield* spaceStore();
  const company = yield* store.company(orgId);
  const found = new Map<string, LeaverRecord>();
  for (const cKind of Object.values(company.c.kinds)) {
    if (company.paused.has(cKind.space) || cKind.d.posted) continue;
    for (const field of editablePersonFields(cKind)) {
      const rows = yield* everyRow(orgId, systemWho(), {
        kind: cKind.name,
        filters: [{ name: field.name, is: [fromPersonId] }],
      });
      for (const row of rows) {
        if (isRowDone(cKind, row)) continue;
        const value = row.cells[field.name];
        const given =
          toPersonId === undefined
            ? {}
            : {
                [field.name]: Array.isArray(value)
                  ? [...new Set(value.map((one) => (one === fromPersonId ? toPersonId : one)))]
                  : toPersonId,
              };
        found.set(row.id, {
          space: cKind.space,
          kind: cKind.name,
          cKind,
          row,
          patch: { ...found.get(row.id)?.patch, ...given },
        });
      }
    }
  }
  return { company, records: [...found.values()] };
});

/** Hands over every unfinished record held by `from` across every live Space to `to`. */
export const handOverLeaverSpaces = Effect.fn("AvalonLeaver.handOverSpaces")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly by: AvalonPersonId;
  readonly from: AvalonPersonId;
  readonly to: AvalonPersonId;
}) {
  const store = yield* spaceStore();
  const { company, records } = yield* findLeaverRecords(input.orgId, input.from, input.to);
  if (records.length === 0) {
    return { moved: [], given: [], left: [] } satisfies Record<string, ReadonlyArray<KindHeld>>;
  }
  const actor = yield* whoFor(input.orgId, input.by);
  const commands: ReadonlyArray<Cmd> = records.map((rec) => ({
    do: "edit",
    id: rec.row.id,
    rev: rec.row.rev,
    with: rec.patch,
  }));
  const batchId = `leaver-handover:${input.from}:${input.to}:${yield* Clock.currentTimeMillis}`;
  const batch = yield* store.act(input.orgId, actor, {
    requestId: batchId,
    via: "leaver",
    commands,
  });

  let succeeded: ReadonlyArray<LeaverRecord> = [];
  if ("ok" in batch) {
    succeeded = records;
  } else {
    // If one record hits a Space rule (for example a unique constraint), still hand over every other record.
    const each: Array<LeaverRecord> = [];
    for (const rec of records) {
      const outcome = yield* store.act(input.orgId, actor, {
        requestId: `${batchId}:${rec.row.id}`,
        via: "leaver",
        commands: [{ do: "edit", id: rec.row.id, rev: rec.row.rev, with: rec.patch }],
      });
      if ("ok" in outcome) each.push(rec);
    }
    succeeded = each;
  }

  const toWho = yield* whoFor(input.orgId, input.to);
  const open = yield* store.titles(
    input.orgId,
    toWho,
    succeeded.map((rec) => rec.row.id),
  );
  return {
    moved: summarizeHeld(company.c, succeeded),
    given: summarizeHeld(
      company.c,
      succeeded.filter((rec) => open.has(rec.row.id)),
    ),
    /** What a rule of its Space kept in the leaver's name. */
    left: summarizeHeld(
      company.c,
      records.filter((rec) => !succeeded.includes(rec)),
    ),
  };
});

/** The card's button and the line under it, for each answer. */
export const leaverShown = (plan: Pick<LeaverPlan, "personName" | "to">) =>
  plan.to === null
    ? {
        label: LEAVE,
        line: `They stay in ${plan.personName}'s name, and are ${plan.personName}'s again if ${plan.personName} comes back`,
      }
    : {
        label: cutText(`Give them to ${plan.to.name}`, LABEL_MAX),
        line: `${plan.to.name} looks after every one from now on, and is told once`,
      };

/**
 * In the removal's transaction: when `gone` looked after anything in any live Space, one card for
 * the owner level. A card that can't be posted is logged and never fails the removal. `expired`
 * counts this removal's asks that ran out, so the card offered again has a key of its own.
 */
export const leaverCards = Effect.fn("AvalonLeaver.cards")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly gone: { readonly personId: AvalonPersonId; readonly displayName: string };
  readonly removedAt: number;
  readonly expired?: number;
}) {
  const { orgId, gone, removedAt } = input;
  const { company, records } = yield* findLeaverRecords(orgId, gone.personId);
  const held = summarizeHeld(company.c, records);
  if (recordCount(held) === 0) return;
  const sql = yield* SqlClient.SqlClient;
  const lead = yield* liveLead(sql, orgId, { prefer: CHIEF_OF_STAFF_DOMAIN });
  if (lead === undefined) return;
  const spaces = [...new Set(records.map((rec) => rec.space))];
  // Active teammates who can hold them: owner-level or holding a role in one of those Spaces.
  const receivers = yield* sql<{ personId: string; name: string }>`SELECT p.person_id AS
      "personId", p.display_name AS name FROM avalon_people p
    WHERE p.org_id = ${orgId} AND p.removed_at IS NULL AND p.person_id != ${gone.personId}
      AND (${sql.literal(isOwnerLevelSql("p"))}
        OR EXISTS (SELECT 1 FROM avalon_engine_roles r
          WHERE r.org_id = p.org_id AND r.person IN (p.person_id, ${EVERYONE})
            AND r.space IN ${sql.in(spaces)}))
    ORDER BY (SELECT COUNT(DISTINCT r.space) FROM avalon_engine_roles r
        WHERE r.org_id = p.org_id AND r.person IN (p.person_id, ${EVERYONE})
          AND r.space IN ${sql.in(spaces)}) DESC,
      CASE WHEN ${sql.literal(isOwnerLevelSql("p"))} THEN 0 ELSE 1 END,
      p.display_name, p.person_id`;
  const shown = receivers.slice(0, RECEIVERS_SHOWN);
  const plans = [...shown.map((one) => ({ personId: one.personId, name: one.name })), null].map(
    (to) =>
      ({
        kind: "leaver",
        personId: gone.personId,
        personName: gone.displayName,
        removedAt,
        to,
      }) satisfies LeaverPlan,
  );
  const words = plans.map(leaverShown);
  const more = receivers.length - shown.length;
  const detail = [
    `Until someone chooses, they stay in ${gone.displayName}'s name and can still be found.`,
    ...(more > 0 && recordCount(held) > 0
      ? [
          `${plural(more, "more person", "more people")} could take them; to give one to them, change who looks after it on its page.`,
        ]
      : []),
  ].join(" ");
  yield* (yield* AvalonChatService)
    .openHostAsk({
      source: "host",
      orgId,
      agentId: lead.agentId,
      to: { level: "owner" },
      about: [gone.displayName],
      clientId: `${STORED_ID.leaver}${gone.personId}:${removedAt}${input.expired ? `:${input.expired}` : ""}`,
      expiresAt: (yield* Clock.currentTimeMillis) + ASK_LIFE_MS,
      render: () => ({
        question: cutText(
          `${gone.displayName} left the team and looked after ${heldText(held)}. Who takes them?`,
          240,
        ),
        detail,
        options: words.map((one) => ({ label: one.label, kind: undefined })),
        plans: plans.map((plan, i) => ({ plan, label: words[i]!.label, line: words[i]!.line })),
        extras: { whileOpen: detail },
      }),
    })
    .pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Avalon couldn't ask who takes what a leaver looked after", { cause }),
      ),
    );
});

/**
 * In the pulse: a removal whose last ask ran out unanswered, while the person is still gone, is
 * asked again (`leaverCards` posts nothing once they hold nothing). A dismissed or answered ask
 * is not asked again.
 */
export const leaverCardsAgain = Effect.fn("AvalonLeaver.cardsAgain")(function* (
  orgId: AvalonOrgId,
) {
  const chat = yield* Effect.serviceOption(AvalonChatService);
  if (Option.isNone(chat)) return;
  const sql = yield* SqlClient.SqlClient;
  const asks = sql`SELECT a.serial, a.ending FROM avalon_asks a
    WHERE a.org_id = p.org_id AND a.widget_id IN (SELECT c.widget_id FROM avalon_card_plans c
      WHERE c.org_id = p.org_id AND json_extract(c.plan_json, '$.kind') = 'leaver'
        AND json_extract(c.plan_json, '$.personId') = p.person_id
        AND json_extract(c.plan_json, '$.removedAt') = p.removed_at)`;
  const rows = yield* sql<{
    personId: string;
    displayName: string;
    removedAt: number;
    expired: number;
  }>`SELECT p.person_id AS "personId", p.display_name AS "displayName",
      p.removed_at AS "removedAt",
      (SELECT COUNT(*) FROM (${asks}) WHERE ending = 'expired') AS expired
    FROM avalon_people p
    WHERE p.org_id = ${orgId} AND p.removed_at IS NOT NULL
      AND (SELECT ending FROM (${asks}) ORDER BY serial DESC LIMIT 1) = 'expired'
    ORDER BY p.person_id`;
  for (const row of rows)
    yield* leaverCards({
      orgId,
      gone: { personId: AvalonPersonId.make(row.personId), displayName: row.displayName },
      removedAt: row.removedAt,
      expired: row.expired,
    }).pipe(Effect.provideService(AvalonChatService, chat.value));
});

/** Every open card about `personId`'s leaving; `removedAt` limits it to that removal's. */
const openCards = Effect.fn("AvalonLeaver.openCards")(function* (
  orgId: AvalonOrgId,
  personId: string,
  removedAt?: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ widgetId: string }>`SELECT DISTINCT p.widget_id AS "widgetId"
    FROM avalon_card_plans p JOIN avalon_widgets w ON w.org_id = p.org_id AND w.widget_id = p.widget_id
    WHERE p.org_id = ${orgId} AND json_extract(p.plan_json, '$.kind') = 'leaver'
      AND json_extract(p.plan_json, '$.personId') = ${personId} AND w.closed_at IS NULL
      ${removedAt === undefined ? sql`` : sql`AND json_extract(p.plan_json, '$.removedAt') = ${removedAt}`}
    ORDER BY p.widget_id`;
  return rows.map((row) => AvalonWidgetId.make(row.widgetId));
});

type CardChat = Pick<AvalonChatService["Service"], "closeReplaced">;
type BackChat = Pick<AvalonChatService["Service"], "closeReplaced" | "mootAsks">;

/** Back with a new link: an unanswered card about their leaving closes, saying so. */
export const leaverBack = Effect.fn("AvalonLeaver.back")(function* (
  orgId: AvalonOrgId,
  gone: { readonly personId: AvalonPersonId; readonly displayName: string },
  chat: BackChat,
) {
  const name = gone.displayName;
  yield* chat.mootAsks({
    orgId,
    reason: {
      kind: "record",
      key: name,
      state: "back on the team",
      text: `No longer needed: ${name} is back on the team.`,
    },
  });
  for (const widgetId of yield* openCards(orgId, gone.personId))
    yield* chat.closeReplaced({
      orgId,
      widgetId,
      outcome: {
        title: "Back on the team",
        text: `${name} came back, so what ${name} looked after is ${name}'s again.`,
      },
    });
});

/**
 * A tap on the card, in the tap's transaction: the owner level only, and only while that removal
 * stands. Give moves every open record across every Space and tells whoever takes them once; Leave
 * changes nothing. Either closes every other copy with what was chosen.
 */
export const runLeaver = Effect.fn("AvalonLeaver.run")(function* (
  tap: {
    readonly orgId: AvalonOrgId;
    readonly widget: { readonly widgetId: string };
    readonly personId: AvalonPersonId;
  },
  plan: LeaverPlan,
  chat: CardChat,
) {
  const { orgId } = tap;
  const sql = yield* SqlClient.SqlClient;
  if (!(yield* Handovers.holds(orgId, tap.personId, "people"))) return yield* LEAVER_OWNERS_ONLY;
  const gone = plan.personName;
  const [me] = yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_people
    WHERE org_id = ${orgId} AND person_id = ${tap.personId}`;
  const byName = me?.name ?? "Someone";
  const [now] = yield* sql<{ removedAt: number | null }>`SELECT removed_at AS "removedAt"
    FROM avalon_people WHERE org_id = ${orgId} AND person_id = ${plan.personId}`;
  const settle = Effect.fn("AvalonLeaver.settle")(function* (
    mine: AvalonChoiceOutcome,
    others: AvalonChoiceOutcome,
  ) {
    for (const widgetId of yield* openCards(orgId, plan.personId, plan.removedAt))
      if (widgetId !== tap.widget.widgetId)
        yield* chat.closeReplaced({ orgId, widgetId, outcome: others });
    return mine;
  });
  if (now?.removedAt !== plan.removedAt) {
    const back = {
      title: "Nothing changed",
      text: `${gone} is back on the team, so what ${gone} looked after stays ${gone}'s.`,
    };
    return yield* settle(back, back);
  }
  if (plan.to === null) {
    const { company, records } = yield* findLeaverRecords(orgId, plan.personId);
    const held = summarizeHeld(company.c, records);
    const text =
      recordCount(held) === 0
        ? `Nothing open is left in ${gone}'s name.`
        : `${heldText(held)} stay in ${gone}'s name. If ${gone} comes back with a new link, they are ${gone}'s again.`;
    return yield* settle(
      { title: "Left as they are", text },
      { title: "Left as they are", text: `${byName} left them as they are. ${text}` },
    );
  }
  const to = AvalonPersonId.make(plan.to.personId);
  const {
    moved: held,
    given,
    left,
  } = yield* handOverLeaverSpaces({
    orgId,
    by: tap.personId,
    from: AvalonPersonId.make(plan.personId),
    to,
  });
  const [named] = yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_people
    WHERE org_id = ${orgId} AND person_id = ${to}`;
  const toName = named?.name ?? plan.to.name;
  const kept =
    recordCount(left) === 0
      ? ""
      : ` ${heldText(left)} couldn't be changed by the rules of their Space, so they stay in ${gone}'s name.`;
  if (recordCount(held) === 0 && kept !== "") {
    const none = { title: "Nothing moved", text: kept.trim() };
    return yield* settle(none, none);
  }
  if (recordCount(held) === 0) {
    const none = {
      title: "Nothing to give",
      text: `${gone} looks after nothing open now, so nothing moved.`,
    };
    return yield* settle(none, none);
  }
  const what = heldText(held);
  const tell = to !== tap.personId && recordCount(given) > 0;
  if (tell) {
    const lead = yield* liveLead(sql, orgId, { prefer: CHIEF_OF_STAFF_DOMAIN });
    if (lead !== undefined)
      yield* noticeHolder({
        orgId,
        personId: to,
        agentId: lead.agentId,
        body: `${byName} gave you what ${gone} looked after: ${heldText(given)}. Each one's Activity says so.`,
        key: `leaver-${plan.personId}-${plan.removedAt}`,
      });
  }
  const title = cutText(`Given to ${toName}`, 120);
  const after = `${kept} To move one on, change who looks after it on its page.`;
  return yield* settle(
    {
      title,
      text:
        to === tap.personId
          ? `You now look after ${what} that ${gone} looked after.${after}`
          : `${toName} now looks after ${what} that ${gone} looked after${tell ? ", and was told" : ""}.${after}`,
    },
    {
      title,
      text: `${byName} gave ${toName} ${what} that ${gone} looked after.${after}`,
    },
  );
});

const decodeAsked = Schema.decodeUnknownOption(Schema.Struct({ askedBy: AvalonCardAsker }));

/**
 * In the removal's transaction: what `gone` asked for in shared chats stays, as the chat's. Their
 * reminder and routine cards there say they left; their routines pause, and the owner is told
 * once, in his chat with the Chief of staff, which ones and that each resumes from its card.
 */
export const leaverChatOwn = Effect.fn("AvalonLeaver.chatOwn")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly gone: { readonly personId: AvalonPersonId; readonly displayName: string };
  readonly removedAt: number;
}) {
  const { orgId, gone, removedAt } = input;
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* AvalonChatRepository;
  const hub = yield* AvalonChatHub;
  const privateScope = avalonPrivateScopeId(gone.personId);
  const memoryStore = yield* Effect.serviceOption(ScopedMemoryStore);
  if (Option.isSome(memoryStore)) {
    yield* memoryStore.value.deleteScope(orgId, privateScope);
    const store = memoryStore.value;
    const admitted = new Set([AVALON_SCOPE_COMPANY]);
    const theirs = new RegExp(`^private_to: ["']?${RegExp.escape(gone.personId)}["']?$`, "m");
    const company = yield* store.readScope(orgId, AVALON_SCOPE_COMPANY, admitted);
    for (const [path, slot] of company) {
      if (!theirs.test(slot.content)) continue;
      yield* store
        .eraseTransform(
          { orgId, scopeId: AVALON_SCOPE_COMPANY, path },
          {
            transform: (content) => ({ changed: theirs.test(content), nextContent: "" }),
            by: "system",
            admitted,
          },
        )
        .pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Avalon couldn't erase a leaver's private memory item", { cause }),
          ),
        );
    }
  } else {
    yield* sql`DELETE FROM avalon_memory_chunks WHERE org_id = ${orgId} AND scope_id = ${privateScope}`;
    yield* sql`DELETE FROM avalon_memory_slot_versions WHERE org_id = ${orgId} AND scope_id = ${privateScope}`;
    yield* sql`DELETE FROM avalon_memory_slots WHERE org_id = ${orgId} AND scope_id = ${privateScope}`;
  }
  const at = DateTime.formatIso(DateTime.makeUnsafe(removedAt));
  const cards = yield* sql<{ widgetId: string }>`SELECT widget_id AS "widgetId" FROM avalon_widgets
    WHERE org_id = ${orgId}
      AND ((closed_at IS NULL AND type IN ('reminder', 'scheduled_task', 'deferral'))
        OR (type = 'deferral' AND json_valid(state_json) AND EXISTS (SELECT 1
          FROM json_each(state_json, '$.actions') a WHERE a.value = 'start_again')))
      AND json_extract(state_json, '$.askedBy.personId') = ${gone.personId}
    ORDER BY widget_id`;
  for (const { widgetId } of cards) {
    const found = yield* repo.getWidget({ orgId, widgetId: AvalonWidgetId.make(widgetId) });
    if (Option.isNone(found)) continue;
    const state = found.value.state;
    const asked = decodeAsked(state);
    if (Option.isNone(asked) || typeof state !== "object" || state === null) continue;
    const updated = yield* repo.updateWidget({
      ...found.value,
      audience: "chat",
      state: {
        ...state,
        askedBy: { ...asked.value.askedBy, left: true },
        ...("actions" in state && Array.isArray(state.actions)
          ? { actions: state.actions.filter((action: unknown) => action !== "start_again") }
          : {}),
      },
      expectedRevision: found.value.revision,
      updatedAt: at,
    });
    yield* sql.afterCommit(hub.publish({ type: "widget.updated", orgId, widget: updated }));
  }
  const routines = yield* sql<{
    taskId: string;
    chatId: string;
    sourceEvent: string;
    title: string;
  }>`SELECT s.task_id AS "taskId", s.chat_id AS "chatId", s.source_event AS "sourceEvent",
      s.title FROM (${scheduleState(sql)}) s
    WHERE s.org_id = ${orgId} AND s.said_by = ${gone.personId}
      AND s.audience = 'shared' AND s.configured_on
    ORDER BY s.task_id`;
  const paused: Array<string> = [];
  for (const row of routines) {
    const own = yield* sharedChatOf(sql, orgId, {
      chat: AvalonChatId.make(row.chatId),
      source_event: AvalonEventId.make(row.sourceEvent),
      for_chat: true,
    });
    if (own === undefined) continue;
    yield* sql`UPDATE avalon_schedules SET pending_enabled = 0, updated_at = ${removedAt}
      WHERE org_id = ${orgId} AND task_id = ${row.taskId}`;
    paused.push(`"${row.title}" in ${own.name}`);
  }
  const mailRules = yield* pauseMailRulesFor(orgId, { kind: "left", id: gone.personId }, removedAt);
  if (paused.length === 0 && mailRules.length === 0) return;
  const lead = yield* liveLead(sql, orgId, { prefer: CHIEF_OF_STAFF_DOMAIN });
  if (lead === undefined) return;
  if (mailRules.length > 0) {
    const mailboxes = yield* sql<{ label: string }>`SELECT DISTINCT label FROM avalon_connections
      WHERE org_id = ${orgId} AND connection_id IN ${sql.in(mailRules.map((row) => row.connectionId))}
      ORDER BY label`;
    const labels = mailboxes.map(({ label }) => label);
    const on =
      labels.length < 2
        ? (labels[0] ?? "a mailbox")
        : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`;
    const message = yield* repo.insertMessage({
      orgId,
      chatId: lead.ownerChatId,
      audience: "owner",
      messageId: AvalonMessageId.make(`${STORED_ID.leaverMailRules}${gone.personId}:${removedAt}`),
      author: { _tag: "system" },
      kind: "system",
      body:
        mailRules.length === 1
          ? `${gone.displayName} left, so the mail rule ${gone.displayName} set up on ${on} is paused. Resume or remove it from its mailbox in Settings → Connections.`
          : `${gone.displayName} left, so ${mailRules.length} mail rules ${gone.displayName} set up on ${on} are paused. Resume or remove each from its mailbox in Settings → Connections.`,
      intent: null,
      mentions: [],
      replyTo: null,
      widgetId: null,
      floorRunId: null,
      status: "posted",
      sentBy: null,
      clientMessageId: null,
      createdAt: at,
      editedAt: null,
    });
    yield* sql.afterCommit(hub.publish({ type: "message.posted", orgId, message }));
  }
  if (paused.length === 0) return;
  const message = yield* repo.insertMessage({
    orgId,
    chatId: lead.ownerChatId,
    audience: "owner",
    messageId: AvalonMessageId.make(`${STORED_ID.leaverRoutines}${gone.personId}:${removedAt}`),
    author: { _tag: "system" },
    kind: "system",
    body: `${gone.displayName} left, so ${plural(paused.length, "routine", "routines")} they set up ${paused.length === 1 ? "is" : "are"} paused: ${paused.join(", ")}. Resume or delete each from its card.`,
    intent: null,
    mentions: [],
    replyTo: null,
    widgetId: null,
    floorRunId: null,
    status: "posted",
    sentBy: null,
    clientMessageId: null,
    createdAt: at,
    editedAt: null,
  });
  yield* sql.afterCommit(hub.publish({ type: "message.posted", orgId, message }));
});
