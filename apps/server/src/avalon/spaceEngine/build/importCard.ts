import {
  AvalonChatError,
  AvalonChatId,
  type AvalonOrgId,
  AvalonPersonId,
  AvalonWakeupId,
  AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { TapAhead } from "../../chat/tapAhead.ts";
import { DAY_MS } from "../../durations.ts";
import { turnChat } from "../../lead/Audience.ts";
import { AvalonLevelGate } from "../../lead/LevelGate.ts";
import { ownerLevel } from "../../people/AvalonAccess.ts";
import { shortHash } from "../../shortHash.ts";
import { cutText } from "../../text.ts";
import { type ImportPlan, type OwnAmounts, sealPlans } from "../../widgets/cardPlans.ts";
import type { Lead } from "../../work/leadWork.ts";
import { isOwnChat } from "../service/ownAmounts.ts";
import { askerIn } from "../service/SpaceEngine.ts";
import { SOME_STAY } from "../service/told.ts";
import { settledAs } from "../settled.ts";
import { type ImportInput } from "../transfer/importPlan.ts";
import {
  IMPORT_CHANGED,
  IMPORT_UNSETTLED,
  readyImport,
  saveImport,
} from "../transfer/importSave.ts";
import { confirming } from "../types.ts";
import { undoBeside, previewUndo, undoTransferBatch } from "../transfer/batches.ts";
import { resolveSpaceStore } from "./actCard.ts";
import { type CardFile, isFileAsItWas } from "./importFile.ts";

/** What a card's tap adds, kept whole beside the card: a plan holds only which. */
export type SealedImport = {
  /** Who it was checked for. */
  readonly personId: string;
  readonly input: Omit<ImportInput, "orgId">;
  readonly file?: CardFile | undefined;
  /** "Added 6 invoices", with what most of them come to. */
  readonly title: string;
  readonly text: string;
  /** Each of its rows, so a later card of the same rows takes this one's place. */
  readonly rows: ReadonlyArray<string>;
};

const ASKED = "transfer-ask:";
/** A card nobody answered by then has long been closed. */
const KEPT_MS = 60 * DAY_MS;
const settled = settledAs("Adding from a card failed");
const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const encoded = (sealed: SealedImport) => {
  const { source } = sealed.input;
  return toJson(
    source._tag !== "bytes"
      ? sealed
      : {
          ...sealed,
          input: {
            ...sealed.input,
            source: { ...source, bytes: Buffer.from(source.bytes).toString("base64") },
          },
        },
  );
};
const decoded = (text: string) => {
  const sealed = JSON.parse(text) as SealedImport;
  const { source } = sealed.input;
  return source._tag !== "bytes"
    ? sealed
    : {
        ...sealed,
        input: {
          ...sealed.input,
          source: { ...source, bytes: Buffer.from(String(source.bytes), "base64") },
        },
      };
};

const sealedAs = Effect.fn("SpaceImportCard.sealed")(function* (orgId: AvalonOrgId, ask: string) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ asked: string }>`SELECT asked FROM avalon_engine_requests
    WHERE org_id = ${orgId} AND request_id = ${ASKED + ask}`;
  return row === undefined ? undefined : decoded(row.asked);
});

const cellsOf = (row: string) =>
  row.split("\u001f").filter((cell, at, all) => cell !== "" && all.indexOf(cell) === at);
/** Whether two rows say mostly the same: a date or a note put right keeps it the same row. */
const isSameRow = (one: ReadonlyArray<string>, other: ReadonlySet<string>) =>
  one.filter((cell) => other.has(cell)).length * 2 > Math.max(one.length, other.size);
/** Enough rows to tell a card put right from another one, however long both are. */
const COMPARED = 40;

/** Open cards in this chat for mostly the same rows of the same kind: the new one is that one put right. */
const olderOf = Effect.fn("SpaceImportCard.older")(function* (
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
  { input, rows }: SealedImport,
) {
  const sql = yield* SqlClient.SqlClient;
  const open = yield* sql<{ id: string; ask: string }>`SELECT DISTINCT p.widget_id AS id,
      json_extract(p.plan_json, '$.ask') AS ask
    FROM avalon_card_plans p JOIN avalon_widgets w USING (org_id, chat_id, widget_id)
    WHERE p.org_id = ${orgId} AND p.chat_id = ${chatId} AND w.closed_at IS NULL
      AND json_extract(p.plan_json, '$.kind') = 'space_import'`;
  const here = rows.map((row) => new Set(cellsOf(row)));
  const older: Array<string> = [];
  for (const { id, ask } of open) {
    const had = yield* sealedAs(orgId, ask);
    if (had === undefined || had.input.kind !== input.kind) continue;
    const some = had.rows.slice(0, COMPARED).map(cellsOf);
    const shared = some.filter((row) => here.some((one) => isSameRow(row, one))).length;
    if (shared * 2 >= Math.min(some.length, rows.length)) older.push(id);
  }
  return older;
});

/** Open cards in this chat that take imports back: a newer one says it all again. */
const olderUndos = Effect.fn("SpaceImportCard.olderUndos")(function* (
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
) {
  const sql = yield* SqlClient.SqlClient;
  const open = yield* sql<{ id: string }>`SELECT DISTINCT p.widget_id AS id
    FROM avalon_card_plans p JOIN avalon_widgets w USING (org_id, chat_id, widget_id)
    WHERE p.org_id = ${orgId} AND p.chat_id = ${chatId} AND w.closed_at IS NULL
      AND json_extract(p.plan_json, '$.kind') = 'space_import'
      AND json_extract(p.plan_json, '$.undo') IS NOT NULL`;
  return open.map((one) => one.id);
});

/** Puts one card in the chat for all of it, its button sealed to exactly what was checked. */
export const postImportCard = Effect.fn("SpaceImportCard.post")(function* (
  lead: Lead,
  orgId: AvalonOrgId,
  card: {
    readonly question: string;
    readonly detail: string;
    readonly button: string;
    readonly fingerprint: string;
    readonly more: boolean;
    readonly own?: OwnAmounts | undefined;
  } & (
    | { readonly sealed: SealedImport }
    | { readonly undo: ReadonlyArray<string>; readonly also: ReadonlyArray<string> }
  ),
) {
  const chat = yield* turnChat(lead);
  if (chat === undefined) return yield* invalid("There is no chat here to put the card in.");
  const sql = yield* SqlClient.SqlClient;
  const gate = yield* AvalonLevelGate;
  const chatId = AvalonChatId.make(chat.chatId);
  const { fingerprint } = card;
  const own = (yield* isOwnChat(orgId, chatId)) ? card.own : undefined;
  const sealed = "sealed" in card ? card.sealed : undefined;
  const same = shortHash(toJson([lead.wakeupId, sealed?.personId ?? "undo", fingerprint]), 24);
  // A card another one took the place of never opens again: the same thing asked anew is a new card.
  const [shut] = yield* sql<{ n: number }>`SELECT COUNT(DISTINCT p.widget_id) AS n
    FROM avalon_card_plans p JOIN avalon_widgets w USING (org_id, chat_id, widget_id)
    WHERE p.org_id = ${orgId} AND p.chat_id = ${chatId} AND w.closed_at IS NOT NULL
      AND json_extract(p.plan_json, '$.kind') = 'space_import'
      AND substr(json_extract(p.plan_json, '$.ask'), 1, ${same.length}) = ${same}`;
  const ask = shut!.n === 0 ? same : `${same}:${shut!.n}`;
  const older = yield* sealed === undefined
    ? olderUndos(orgId, chatId)
    : olderOf(orgId, chatId, sealed);
  const posted = yield* gate.ask(
    { ...lead, wakeupId: AvalonWakeupId.make(lead.wakeupId) },
    {
      chatId,
      clientMessageId: `space-import:${ask}`,
      question: card.question,
      detail: card.detail,
      options: [
        { label: card.button, kind: "yes" as const },
        { label: "Not now", kind: "no" as const },
      ],
    },
    (widget) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        yield* sql`DELETE FROM avalon_engine_requests WHERE org_id = ${orgId}
          AND request_id >= ${ASKED} AND request_id < ${`${ASKED.slice(0, -1)};`}
          AND at < ${now - KEPT_MS}`;
        if (sealed !== undefined)
          yield* sql`INSERT INTO avalon_engine_requests (org_id, request_id, asked, seq, wrote, at)
          VALUES (${orgId}, ${ASKED + ask}, ${encoded(sealed)}, 0, '[]', ${now})
          ON CONFLICT (org_id, request_id) DO NOTHING`;
        yield* sealPlans({
          orgId,
          chatId,
          widgetId: AvalonWidgetId.make(widget.widgetId),
          now,
          plans: [
            {
              optionId: "option-1",
              plan: {
                kind: "space_import",
                ask,
                fingerprint,
                ...("undo" in card ? { undo: card.undo, also: card.also } : {}),
                ...(card.more ? { more: true as const } : {}),
                ...(own === undefined ? {} : { own }),
              },
            },
          ],
        });
      }).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
  );
  const replaced = older.filter((id) => id !== posted.widgetId);
  if (replaced.length > 0) yield* gate.closeReplaced(lead, replaced, posted.widgetId);
});

type Tap = {
  readonly orgId: AvalonOrgId;
  readonly personId: AvalonPersonId;
  readonly widgetId: string;
};

/** What taking these back comes to: a tap that would come to anything else does nothing. */
export const undoPrint = ({
  gone,
  changed,
  kept,
  hidden,
}: Pick<Effect.Success<ReturnType<typeof previewUndo>>, "gone" | "changed" | "kept" | "hidden">) =>
  shortHash(toJson([gone.toSorted(), changed, kept.map(({ id }) => id).toSorted(), hidden]), 24);

type Answered = {
  readonly title: string;
  readonly text: string;
  readonly space?: string;
  readonly refused?: true;
};

const undoFromCard = Effect.fn("SpaceImportCard.undo")(function* (
  { orgId, personId }: Tap,
  plan: ImportPlan & { readonly undo: ReadonlyArray<string> },
) {
  const kept = (text: string): Answered => ({
    title: "Nothing was taken back",
    text,
    refused: true,
  });
  const store = yield* resolveSpaceStore;
  const asker = yield* askerIn(store, [{ _tag: "person", orgId, personId }], orgId);
  return yield* Effect.gen(function* () {
    if (undoPrint(yield* previewUndo(asker, plan.undo, plan.also)) !== plan.fingerprint)
      return kept("Something here changed after this card. Ask again for one that fits.");
    const others = yield* undoBeside(asker, plan.undo, plan.also ?? []);
    if ("no" in others) return kept(others.no);
    // What came in later may lean on what came before it, so it goes first.
    const done = yield* Effect.forEach(plan.undo, (batch) =>
      undoTransferBatch(asker, { orgId, batch }, true),
    );
    const left = done.reduce((all, one) => all + one.left, others.stayed.length);
    const unseen = others.hidden > 0 || done.some((one) => one.stayed !== undefined);
    const stays = [...(left === 0 ? [] : [`${left} stayed.`]), ...(unseen ? [SOME_STAY] : [])];
    const answer: Answered = {
      title: "Taken back",
      text: stays.length === 0 ? "Nothing of it is left." : stays.join(" "),
    };
    return answer;
  }).pipe(
    settled,
    Effect.catchTags({
      AvalonChatError: (error) => Effect.succeed(kept(cutText(error.message, 500))),
    }),
  );
});

const nothing = (text: string): Answered => ({
  title: "Nothing was added",
  text,
  refused: true,
});
const GONE = "This was already added, or a newer card took its place.";

/**
 * All of a tap that takes long, done for the person who asked: the check again, held to what the
 * card said. It writes nothing, so it runs before the tap's transaction, and
 * `importFromCard` finds it in `TapAhead`.
 */
export const importAhead = Effect.fn("SpaceImportCard.ahead")(function* (
  tap: Tap,
  plan: ImportPlan,
) {
  const { orgId, personId } = tap;
  // Taking back is quick, and its tap checks it again itself.
  if (plan.undo !== undefined) return undefined;
  const found = (no: string) => ({ tap, plan, found: { no: nothing(no) } });
  const sealed = yield* sealedAs(orgId, plan.ask);
  if (sealed === undefined) return found(GONE);
  if (sealed.personId !== personId && !(yield* ownerLevel(orgId, personId)))
    return yield* new AvalonChatError({
      reason: "not_allowed",
      message: "This card was made for someone else. Ask me yourself.",
    });
  if (sealed.file !== undefined && !(yield* isFileAsItWas(orgId, personId, sealed.file)))
    return found("The file changed after this card. Ask again to add what it says now.");
  const store = yield* resolveSpaceStore;
  const tapper = yield* askerIn(store, [{ _tag: "person", orgId, personId }], orgId);
  const asker = { ...tapper, who: confirming(tapper.who, sealed.personId) };
  return yield* readyImport(asker, {
    ...sealed.input,
    orgId,
    fingerprint: plan.fingerprint,
    requestId: `card:${tap.widgetId}`,
  }).pipe(
    Effect.map((ready) => ({ tap, plan, found: { asker, sealed, ready } })),
    settled,
    Effect.catchTags({
      AvalonChatError: (error) =>
        Effect.succeed(
          found(
            error.message === IMPORT_CHANGED || error.message === IMPORT_UNSETTLED
              ? "Something here changed after this card. Ask again for one that fits."
              : cutText(error.message, 500),
          ),
        ),
    }),
  );
});
type Held = NonNullable<Effect.Success<ReturnType<typeof importAhead>>>;

const isHeld = (held: unknown, tap: Tap, plan: ImportPlan): held is Held =>
  typeof held === "object" &&
  held !== null &&
  "found" in held &&
  (held as Held).plan.ask === plan.ask &&
  (held as Held).tap.personId === tap.personId &&
  (held as Held).tap.widgetId === tap.widgetId;

/** A tap on that card, in its transaction. One that no longer fits adds nothing and says why. */
export const importFromCard = Effect.fn("SpaceImportCard.add")(function* (
  tap: Tap,
  plan: ImportPlan,
) {
  if (plan.undo !== undefined) return yield* undoFromCard(tap, { ...plan, undo: plan.undo });
  const sql = yield* SqlClient.SqlClient;
  const held = yield* TapAhead;
  const ahead = isHeld(held, tap, plan) ? held : yield* importAhead(tap, plan);
  if (ahead === undefined) return nothing(GONE);
  const { found } = ahead;
  if ("no" in found) return found.no;
  const { asker, sealed, ready } = found;
  if ("applied" in ready) return nothing(GONE);
  return yield* saveImport(asker, ready).pipe(
    Effect.tap(
      () => sql`DELETE FROM avalon_engine_requests WHERE org_id = ${tap.orgId}
        AND request_id = ${ASKED + plan.ask}`,
    ),
    Effect.map(({ space }): Answered => ({
      title: sealed.title,
      text: sealed.text,
      // While its agent carries on here, whoever tapped stays to see it finish.
      ...(plan.more === true ? {} : { space }),
    })),
    settled,
    Effect.catchTags({
      AvalonChatError: (error) => Effect.succeed(nothing(cutText(error.message, 500))),
    }),
  );
});
