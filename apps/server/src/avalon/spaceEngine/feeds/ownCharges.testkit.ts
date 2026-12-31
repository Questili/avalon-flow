// Loaded first: the chat and trigger modules import each other.
import "../../chat/AvalonChatService.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert } from "@effect/vitest";
import {
  AvalonChatError,
  type AvalonOrgId,
  type AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import type { AvalonEngineFeedItemInput } from "@t3tools/contracts/avalonEngineFeeds";
import { TextGenerationError } from "@t3tools/contracts/git";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { ProviderRegistry } from "../../../provider/ProviderRegistry.ts";
import { ServerSettingsService } from "../../../serverSettings.ts";
import { TextGeneration } from "../../../textGeneration/TextGeneration.ts";
import { AvalonConnections } from "../../connections/ConnectionsService.ts";
import type { MailMessage } from "../../connections/MailProvider.ts";
import * as AvalonPersistence from "../../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import * as Chat from "../../chat/layer.ts";
import { environment } from "../../chat/TaskCard.testkit.ts";
import { withFixtureClock } from "../../fixtureClock.testkit.ts";
import * as SpaceRecords from "../service/SpaceRecords.ts";
import * as Asks from "../../questions/AvalonAsks.testkit.ts";
import { everyRow, systemWho } from "../service/chatRefs.ts";
import * as SpaceEngine from "../service/SpaceEngine.ts";
import { spaceStore } from "../service/SpaceRecords.ts";
import { publishStarters } from "../tasks.testkit.ts";
import * as SpaceViews from "../views/SpaceViews.ts";
import type { MailMeaningReply } from "./readMeaning.ts";
import * as RoutineModel from "../../reader/routineAsk.ts";
import * as SpaceFeeds from "./SpaceFeeds.ts";

const { orgId, rhea, zoya } = Asks;
export const TODAY = Date.parse("2026-12-15T09:00:00.000Z");
const MINUTE = 60_000;
export const RECEIPTS = "receipts@figma.example";
export const CARD = "alerts@larkcard.example";

/** Each mailbox: whose it is, and what is in it. A read by anyone else fails as the real one does. */
type Held = { readonly mail: MailMessage; readonly at: number; readonly address: string };
export const boxes = new Map<
  string,
  { readonly person: string | null; readonly held: Map<string, Held> }
>();
const says = new Map<string, MailMeaningReply>();
/** What the mail service was searched for, and what a model was sent. */
export const seen = {
  searched: [] as Array<string>,
  opened: [] as Array<string>,
  prompts: [] as Array<string>,
};
/** How the mail service behaves, and what runs before the model answers. */
const usual = {
  /** How many mails it lists at once. */
  pageSize: 75,
  whileReading: Effect.void as Effect.Effect<unknown>,
  /** Runs before it answers a listing: a page may fail, or be asked to come back later. */
  listing: (_ask: { readonly id: string; readonly page: string | undefined }): Listed => undefined,
  /** The same before it gives one mail. */
  opening: (_id: string): string | undefined => undefined,
};
type Listed = "fails" | { readonly waitMs?: number } | undefined;
export const world = { ...usual };
/** What the model says of a statement's lines, or null while there is no model. */
export const lines = {
  says: null as null | ((text: string) => readonly [who: string, own?: true]),
};
const chatError = (message: string) => new AvalonChatError({ reason: "unavailable", message });
const boxOf = (id: string, own: string | undefined) => {
  const box = boxes.get(id);
  return box !== undefined && (box.person ?? undefined) === own
    ? Effect.succeed(box)
    : Effect.fail("not found" as const);
};
const mailboxes = Layer.succeed(AvalonConnections, {
  billSearch: (
    _org: AvalonOrgId,
    id: string,
    address: string,
    since: number,
    page?: string,
    _through?: number,
    own?: AvalonPersonId,
  ) =>
    Effect.gen(function* () {
      const { held } = yield* boxOf(id, own);
      seen.searched.push(`${id}:${address}`);
      const trouble = world.listing({ id, page });
      if (trouble === "fails") return yield* chatError("The mailbox didn't answer.");
      if (trouble !== undefined) return { _tag: "throttled" as const, ...trouble };
      // The newest first, as mail services list them.
      const found = [...held]
        .flatMap(([messageId, one]) =>
          one.address === address && one.at >= since
            ? [{ connectionId: id, messageId, threadId: messageId, receivedAt: one.at }]
            : [],
        )
        .toSorted((a, b) => b.receivedAt - a.receivedAt);
      const from = Number(page ?? 0);
      const to = from + world.pageSize;
      return {
        messages: found.slice(from, to),
        nextPage: to < found.length ? String(to) : null,
        through: 0,
      };
    }),
  billMessage: (_org: AvalonOrgId, id: string, messageId: string, own?: AvalonPersonId) =>
    Effect.flatMap(boxOf(id, own), ({ held }) => {
      seen.opened.push(id);
      const trouble = world.opening(id);
      return trouble === undefined
        ? Effect.succeed(held.get(messageId)?.mail ?? null)
        : Effect.fail(chatError(trouble));
    }),
} as unknown as AvalonConnections["Service"]);
const reader = Layer.succeed(TextGeneration, {
  generateStructuredText: ({ prompt }: { readonly prompt: string }) => {
    seen.prompts.push(prompt);
    if (prompt.includes("\nLines (JSON data):\n")) {
      const { says } = lines;
      if (says === null)
        return Effect.fail(
          new TextGenerationError({ operation: "generateStructuredText", detail: "No model." }),
        );
      const asked = JSON.parse(prompt.slice(prompt.indexOf("(JSON data):\n") + 13)) as Array<{
        readonly n: number;
        readonly text: string;
      }>;
      return Effect.succeed({
        lines: asked.map(({ n, text }) => {
          const [who, own] = says(text);
          return { n, who, own: own === true };
        }),
      });
    }
    const { mail } = JSON.parse(prompt.slice(prompt.indexOf("(JSON data):\n") + 13)) as {
      readonly mail: { readonly subject: string };
    };
    return Effect.as(world.whileReading, says.get(mail.subject) ?? { kind: "other" });
  },
} as unknown as TextGeneration["Service"]);
const makeFeedsLayer = (storage?: "memory" | "file") => {
  const base =
    storage === "file"
      ? SpaceRecords.layer.pipe(
          Layer.provideMerge(Chat.layerWithWork),
          Layer.provideMerge(
            AvalonPersistence.layer.pipe(
              Layer.provideMerge(makeMigratedSqliteLayer({ storage: "file" })),
            ),
          ),
          Layer.provideMerge(environment),
          withFixtureClock(Asks.started),
        )
      : Asks.layer;
  return SpaceFeeds.layer.pipe(
    Layer.provideMerge(SpaceViews.layer),
    Layer.provideMerge(SpaceEngine.layer),
    Layer.provideMerge(mailboxes),
    Layer.provideMerge(base),
    Layer.provide(RoutineModel.attachModels.pipe(Layer.provideMerge(RoutineModel.layer))),
    Layer.provide(
      Layer.succeed(ProviderRegistry, {
        getProviders: Effect.succeed([]),
      } as unknown as ProviderRegistry["Service"]),
    ),
    Layer.provideMerge(reader),
    Layer.provideMerge(ServerSettingsService.layerTest()),
    Layer.provideMerge(NodeServices.layer),
  );
};
export const layer = makeFeedsLayer();
export const fileLayer = makeFeedsLayer("file");

type Printed = string | readonly [printed: string, means: string];
const reply = (fields: Readonly<Record<string, Printed>>): MailMeaningReply => ({
  kind: "record",
  fields: Object.entries(fields).map(([field, one]) => ({
    field,
    printed: typeof one === "string" ? one : one[0],
    means: typeof one === "string" ? null : one[1],
  })),
});
export const paid = (word: string) => [word, "Paid"] as const;

export type Person = typeof rhea;
export const setUp = Effect.gen(function* () {
  boxes.clear();
  says.clear();
  seen.searched = [];
  seen.prompts = [];
  seen.opened = [];
  lines.says = null;
  Object.assign(world, usual);
  const { sql } = yield* Asks.seed();
  yield* publishStarters(orgId, rhea.personId);
  yield* TestClock.setTime(TODAY);
  const box = Effect.fnUntraced(function* (id: string, who: Person | null) {
    boxes.set(id, { person: who?.personId ?? null, held: new Map() });
    yield* sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, kind, url_host,
        auth, reach, state, created_at, updated_at, person_id)
      VALUES (${orgId}, ${id}, 'google', ${id}, 'builtin', 'gmail.googleapis.com', 'oauth',
        'closed', 'active', 1, 1, ${who?.personId ?? null})`;
  });
  yield* box("box-company", null);
  yield* box("box-rhea", rhea);
  yield* box("box-zoya", zoya);
  const store = yield* spaceStore();
  const role = (roles: ReadonlyArray<string>) =>
    store.setRoles(orgId, { space: "spending", person: zoya.personId, roles, by: rhea.personId });
  yield* role(["team"]);
  const feeds = yield* SpaceFeeds.SpaceFeeds;
  let now = TODAY;
  const on = Effect.fnUntraced(function* (
    who: Person,
    address: string,
    currency?: string,
    /** Old mail too: this month's, or from a day. */
    old?: true | string,
  ) {
    const plan = {
      space: "spending",
      kind: "expenses",
      address,
      fields: [],
      meant: [],
      ...(currency === undefined ? {} : { currency }),
    };
    // Each is a moment after the last, so they are read in the order they were set up.
    now += 1;
    yield* TestClock.setTime(now);
    const tried = yield* feeds.tryOut([who], { orgId, plan, own: true });
    assert.deepStrictEqual(tried.problems, []);
    const saved = yield* feeds.save([who], { orgId, plan, own: true });
    return yield* feeds.turn([who], {
      orgId,
      feedId: saved.feedId,
      to: "on",
      mark: tried.mark,
      ...(old === undefined ? {} : old === true ? { month: old } : { from: old }),
    });
  });
  /** A mail now, its subject naming it, and what the model says of it. */
  const mail = (
    id: string,
    address: string,
    subject: string,
    text: string,
    fields?: Readonly<Record<string, Printed>>,
    /** The day it came, when not now. */
    day?: string,
  ) => {
    if (fields !== undefined) says.set(subject, reply(fields));
    const domain = address.split("@")[1]!;
    const { held } = boxes.get(id)!;
    held.set(subject, {
      at: day === undefined ? now : Date.parse(`${day}T09:00:00.000Z`),
      address,
      mail: {
        messageId: `<${id}-${held.size}@${domain}>`,
        threadId: subject,
        from: `Sender <${address}>`,
        fromAddress: address,
        to: [],
        replyTo: [],
        toLine: null,
        ccLine: null,
        deliveredTo: [],
        date: null,
        subject,
        preview: "",
        unread: true,
        references: null,
        authResults: [
          `mx.google.com; dkim=pass header.i=@${domain}; spf=pass smtp.mailfrom=${domain}; dmarc=pass header.from=${domain}`,
        ],
        body: { text, attachments: [] },
      },
    });
  };
  /** So much later, the mailboxes are asked again. */
  const later = (days = 0) =>
    Effect.gen(function* () {
      now += days * 24 * 60 * MINUTE + 11 * MINUTE;
      yield* TestClock.setTime(now);
      yield* feeds.tick();
    });
  const itemsOf = (who: Person, feedId: string) =>
    Effect.map(feeds.items([who], { orgId, feedId }), ({ items }) => items);
  const item = (who: Person, feedId: string, subject: string) =>
    Effect.map(itemsOf(who, feedId), (all) => all.find((one) => one.subject === subject)!);
  return {
    sql,
    store,
    role,
    feeds,
    on,
    mail,
    later,
    itemsOf,
    item,
    choose: Effect.fnUntraced(function* (
      who: Person,
      feedId: string,
      subject: string,
      what: AvalonEngineFeedItemInput["do"],
      subscription?: string,
    ) {
      const { itemId } = yield* item(who, feedId, subject);
      return yield* feeds.item([who], {
        orgId,
        feedId,
        itemId,
        do: what,
        ...(subscription === undefined ? {} : { subscription }),
      });
    }),
    expenses: Effect.map(everyRow(orgId, systemWho(), { kind: "expenses" }), (rows) =>
      rows
        .toSorted((a, b) => Number(a.id.split(":")[1]) - Number(b.id.split(":")[1]))
        .map(({ id, currency, cells }) => ({
          id,
          currency,
          amount: cells.amount,
          vendor: cells.vendor,
          bought: cells.bought,
          funded_by: cells.funded_by,
          payback: cells.payback,
          status: cells.status,
          subscription: cells.subscription ?? null,
        })),
    ),
  };
});
