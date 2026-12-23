// Loaded first: the chat and trigger modules import each other.
import "../../chat/AvalonChatService.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  type AvalonEngineFeedPlan,
  type AvalonEngineFeedRead,
  AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { ServerConfig } from "../../../config.ts";
import { arrivalIdOf, mailKeyOf } from "../../arrivals/ArrivalStore.ts";
import { AvalonChatService } from "../../chat/AvalonChatServiceKey.ts";
import { AvalonConnections } from "../../connections/ConnectionsService.ts";
import type { MailMessage } from "../../connections/MailProvider.ts";
import { stampReads } from "../../lead/OutsideContent.ts";
import * as AvalonPersistence from "../../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import type { Statement } from "../../work/statements/statementTable.ts";
import { outsideIn } from "../build/outside.ts";
import * as SpaceEngine from "../service/SpaceEngine.ts";
import * as SpaceRecords from "../service/SpaceRecords.ts";
import * as SpaceTransfer from "../transfer/SpaceTransfer.ts";
import * as SpaceViews from "../views/SpaceViews.ts";
import { type FeedMail, readField } from "./readMail.ts";
import * as SpaceFeeds from "./SpaceFeeds.ts";
import { statementCsv } from "./statementTable.ts";
import * as Asks from "../../questions/AvalonAsks.testkit.ts";
import { everyRow, systemWho } from "../service/chatRefs.ts";
import { publishStarters, writeAs } from "../tasks.testkit.ts";

const orgId = AvalonOrgId.make("org");
const NOW = Date.parse("2026-12-22T10:00:00.000Z");
const HOUR = 3_600_000;
const FROM = "alerts@larkbank.example";

/** Invented: a workshop that notes every parcel its courier says it moved. */
const PARCELS = `
space: parcels
name: Parcels
kinds:
  depots:
    title: name
    words: { one: Depot, many: Depots }
    fields:
      name: { words: Name, type: text, need: true }
  moves:
    title: what
    words: { one: Move, many: Moves }
    posted: true
    currency: own
    same: [day, fee, code]
    fields:
      what: { words: What, type: text, need: true }
      day: { words: Day, type: date, need: true }
      fee: { words: Fee, type: money, need: true }
      way: { words: Way, type: choice, of: [in, out], need: true }
      code: { words: Code, type: text }
      depot: { words: Depot, type: link, to: depots }
screens:
  home:
    all: { list: moves, show: [what, day, fee, way] }
`;

const mails = new Map<string, MailMessage | "down">();
const notices: Array<{ readonly chatId: string; readonly body: string }> = [];
const outside = Layer.mergeAll(
  Layer.succeed(AvalonConnections, {
    billMessage: (_org: string, _box: string, id: string) => {
      const mail = mails.get(id);
      return mail === "down" ? Effect.fail("down" as const) : Effect.succeed(mail ?? null);
    },
  } as unknown as AvalonConnections["Service"]),
  Layer.succeed(AvalonChatService, {
    notice: (input: { chatId: string; body: string }) => Effect.sync(() => notices.push(input)),
    mootAsks: () => Effect.succeed(0),
  } as unknown as AvalonChatService["Service"]),
);
const database = AvalonPersistence.layer.pipe(
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-space-feeds-" })),
  Layer.provideMerge(NodeServices.layer),
);
const testLayer = Layer.mergeAll(SpaceFeeds.layer, SpaceTransfer.layer).pipe(
  Layer.provideMerge(SpaceViews.layer),
  Layer.provideMerge(SpaceEngine.layer),
  Layer.provideMerge(SpaceRecords.layer),
  Layer.provideMerge(outside),
  Layer.provideMerge(database),
);
const as = (name: string) => [
  { _tag: "person" as const, orgId, personId: AvalonPersonId.make(name) },
];

const seed = Effect.gen(function* () {
  mails.clear();
  notices.length = 0;
  const sql = yield* SqlClient.SqlClient;
  const at = "2026-12-22T00:00:00.000Z";
  yield* TestClock.setTime(NOW);
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Ambermill', ${at})`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES ('rhea', ${orgId}, 'rhea', 'Rhea Kapoor', ${at}, 'owner'),
      ('meera', ${orgId}, 'meera', 'Meera Iyer', ${at}, 'co_owner'),
      ('dev', ${orgId}, 'dev', 'Dev Patel', ${at}, NULL)`;
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
    VALUES ('lead', ${orgId}, 'Chief', 'lead', 'rhea', ${at})`;
  yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
    VALUES ('chat-meera', ${orgId}, 'direct', 'meera:lead', 0, ${at})`;
  yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id,
      agent_id, role, joined_at)
    VALUES ('m1', ${orgId}, 'chat-meera', 'person', 'meera', NULL, 'owner', ${at}),
      ('m2', ${orgId}, 'chat-meera', 'agent', NULL, 'lead', 'member', ${at})`;
  for (const [id, person] of [
    ["box-1", null],
    ["box-2", null],
    ["box-own", "dev"],
  ] as const)
    yield* sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, kind, url_host,
        auth, reach, state, created_at, updated_at, person_id)
      VALUES (${orgId}, ${id}, 'google', ${id}, 'builtin', 'gmail.googleapis.com', 'oauth', 'closed',
        'active', 1, 1, ${person})`;
  const store = yield* SpaceRecords.SpaceRecords;
  const { definition } = yield* store.company(orgId);
  const published = yield* store.publish(orgId, {
    sources: [{ space: "parcels", version: 1, body: PARCELS }],
    over: definition,
    checkId: "check",
    by: "rhea",
  });
  assert.isTrue(published.ok, JSON.stringify(published));
  yield* store.act(orgId, yield* store.who(orgId, { id: "rhea", owner: true }), {
    requestId: "depots",
    via: "test",
    commands: [
      { do: "add", kind: "depots", with: { name: "Lumen North" } },
      { do: "add", kind: "depots", with: { name: "Lumen South" } },
    ],
  });
});

const PASSED = [
  "mx.google.com; dkim=pass header.i=@larkbank.example; spf=pass smtp.mailfrom=larkbank.example; dmarc=pass header.from=larkbank.example",
];
const TEXT = `Dear customer,
Rs. 1,250.00 was moved OUT on 03/12/2026
Code: PX-77
At
Lumen North`;
/** Mail as the arrival feed notes it; \`noticedAt\` after the feed was turned on, unless said. */
const arrive = Effect.fnUntraced(function* (
  id: string,
  mail: Partial<MailMessage> & { readonly text?: string } = {},
  at: {
    readonly org?: AvalonOrgId;
    readonly box?: string;
    readonly key?: null;
    readonly noticedAt?: number;
  } = {},
) {
  const org = at.org ?? orgId;
  const sql = yield* SqlClient.SqlClient;
  const box = at.box ?? "box-1";
  const messageId = mail.messageId === undefined ? `<${id}@larkbank.example>` : mail.messageId;
  mails.set(id, {
    threadId: id,
    from: `Lark Bank <${FROM}>`,
    fromAddress: FROM,
    to: [],
    replyTo: [],
    toLine: null,
    ccLine: null,
    deliveredTo: [],
    date: null,
    subject: "Your parcel moved",
    preview: "",
    unread: true,
    references: null,
    authResults: PASSED,
    body: { text: mail.text ?? TEXT, attachments: [] },
    ...mail,
    messageId,
  });
  const noticedAt = at.noticedAt ?? NOW + HOUR;
  yield* sql`INSERT INTO avalon_arrivals (org_id, arrival_id, connection_id, message_id, mail_key,
      from_address, received_at, noticed_at, class, state)
    VALUES (${org}, ${arrivalIdOf(org, box, id)}, ${box}, ${id},
      ${at.key === null ? null : mailKeyOf(org, FROM, messageId)}, ${FROM}, ${noticedAt},
      ${noticedAt}, 'automated', 'settled')`;
});

const from = (after?: string, before?: string): AvalonEngineFeedRead => ({
  _tag: "from",
  part: "text",
  ...(after === undefined ? {} : { after }),
  ...(before === undefined ? {} : { before }),
});
const PLAN: AvalonEngineFeedPlan = {
  space: "parcels",
  kind: "moves",
  address: FROM,
  dateFormat: "dmy",
  currency: "INR",
  fields: [
    { field: "what", read: { _tag: "from", part: "subject" } },
    { field: "fee", read: from("Rs.", "was moved") },
    { field: "day", read: from("moved OUT on") },
    {
      field: "way",
      read: {
        _tag: "words",
        part: "text",
        pick: [
          { has: "moved in", means: "in" },
          { has: "moved out", means: "out" },
        ],
      },
    },
    { field: "code", read: from("Code") },
    { field: "depot", read: from("At") },
  ],
};
const turnedOn = Effect.fnUntraced(function* (plan = PLAN, by = "meera") {
  const feeds = yield* SpaceFeeds.SpaceFeeds;
  const saved = yield* feeds.save(as(by), { orgId, plan });
  assert.strictEqual(saved.state, "proposed");
  return yield* feeds.turn(as(by), {
    orgId,
    feedId: saved.feedId,
    to: "on",
    mark: saved.mark,
  });
});
const moves = Effect.gen(function* () {
  const store = yield* SpaceRecords.SpaceRecords;
  const who = yield* store.who(orgId, { id: "rhea", owner: true });
  return (yield* store.list(orgId, who, { kind: "moves" }))!.rows;
});
const itemsOf = Effect.fnUntraced(function* (feedId: string) {
  const feeds = yield* SpaceFeeds.SpaceFeeds;
  return (yield* feeds.items(as("rhea"), { orgId, feedId })).items;
});

describe("SpaceFeeds", () => {
  it("reads a field from the words around it, and never picks between two answers", () => {
    const mail: FeedMail = {
      subject: "Card used",
      text: "Amount\n 1,250.00 \nBalance: 9,000.00\nHours 4\nRef AB1. Ref AB2.",
      sender: "Lark Bank",
      address: FROM,
      received: "2026-12-22T10:00",
    };
    assert.deepStrictEqual(readField(mail, from("amount")), { value: "1,250.00" });
    assert.deepStrictEqual(readField(mail, from("balance", ".00")), { value: "9,000" });
    // "rs" inside "Hours" is not the word.
    assert.property(readField(mail, from("rs")), "say");
    assert.include(JSON.stringify(readField(mail, from("ref", "."))), "Different words");
    assert.property(
      readField(mail, {
        _tag: "words",
        part: "text",
        pick: [
          { has: "amount", means: "a" },
          { has: "balance", means: "b" },
        ],
      }),
      "say",
    );
  });

  it.effect(
    "shows real mail by the plan, saves nothing, and makes records only once turned on",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const feeds = yield* SpaceFeeds.SpaceFeeds;
        yield* arrive("m-old", {}, { noticedAt: NOW - HOUR });
        const tried = yield* feeds.tryOut(as("meera"), { orgId, plan: PLAN });
        assert.deepStrictEqual(tried.problems, []);
        assert.deepStrictEqual(tried.samples[0]!.problems, []);
        assert.deepStrictEqual(tried.samples[0]!.values, {
          what: "Your parcel moved",
          fee: "1,250.00",
          day: "03/12/2026",
          way: "out",
          code: "PX-77",
          depot: "Lumen North",
        });
        assert.lengthOf(yield* moves, 0);
        // Without a needed field the plan says so and can't be turned on.
        const short = { ...PLAN, fields: PLAN.fields.filter((one) => one.field !== "fee") };
        const half = yield* feeds.save(as("meera"), { orgId, plan: short });
        const refused = yield* Effect.flip(
          feeds.turn(as("meera"), { orgId, feedId: half.feedId, to: "on", mark: half.mark }),
        );
        assert.include(refused.message, "Fee");
        // A teammate reads and changes none of it.
        assert.strictEqual(
          (yield* Effect.flip(feeds.list(as("dev"), { orgId, space: "parcels" }))).reason,
          "not_allowed",
        );

        const feed = yield* turnedOn();
        yield* arrive("m-1");
        yield* arrive("m-own", {}, { box: "box-own" });
        yield* feeds.tick();
        yield* feeds.tick();
        const made = yield* moves;
        // The older mail and the one in a person's own mailbox were never its to take.
        assert.lengthOf(made, 1);
        assert.deepInclude(made[0]!.cells, { day: "2026-12-03", way: "out", code: "PX-77" });
        assert.deepInclude((yield* itemsOf(feed.feedId))[0], {
          state: "made",
          record: made[0]!.id,
        });
        // Whoever wrote the mail chose these words, so an agent reading the record is told so.
        const { store, who } = yield* (yield* SpaceEngine.SpaceEngine).asker(as("meera"), orgId);
        assert.deepStrictEqual(
          (yield* outsideIn(store, orgId, who, [made[0]!.id])).flatMap(stampReads),
          [{ id: "box-1", k: "mail", from: PLAN.address, subject: "Your parcel moved" }],
        );
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect("takes one mail in two mailboxes once, holds a look-alike, and adds it when told", () =>
    Effect.gen(function* () {
      yield* seed;
      const feeds = yield* SpaceFeeds.SpaceFeeds;
      const feed = yield* turnedOn();
      yield* arrive("m-1");
      yield* arrive("m-1b", { messageId: "<m-1@larkbank.example>" }, { box: "box-2", key: null });
      yield* arrive("m-2", {}, { noticedAt: NOW + 2 * HOUR });
      yield* arrive("m-3", { text: TEXT.replace("PX-77", "PX-78") }, { noticedAt: NOW + 3 * HOUR });
      yield* feeds.tick();
      assert.deepStrictEqual((yield* itemsOf(feed.feedId)).map((one) => one.state).toSorted(), [
        "held",
        "made",
        "made",
        "skipped",
      ]);
      const held = (yield* itemsOf(feed.feedId)).find((one) => one.state === "held")!;
      assert.lengthOf(held.same, 1);
      const added = yield* feeds.item(as("meera"), {
        orgId,
        feedId: feed.feedId,
        itemId: held.itemId,
        do: "add",
      });
      assert.strictEqual(added.state, "made");
      assert.lengthOf(yield* moves, 3);
      // Told twice, it is still one record.
      assert.include(
        (yield* Effect.flip(
          feeds.item(as("meera"), { orgId, feedId: feed.feedId, itemId: held.itemId, do: "add" }),
        )).message,
        "already has its record",
      );
    }).pipe(Effect.provide(testLayer)),
  );

  it("answers a very long mail as fast as a short one", () => {
    const mail = (text: string): FeedMail => ({
      subject: "",
      text,
      sender: "",
      address: "",
      received: "",
    });
    const long = (words: string) => mail(words.repeat(200_000 / words.length));
    for (const [text, read] of [
      [long("was moved "), from(undefined, "was moved")],
      [long("Code x "), from("Code")],
      [long("Rs. 5 "), from("Rs.", "was moved")],
      [long("Rs. 5\n"), from("Rs.", "was moved")],
    ] as const)
      // Read over again from every match, each of these takes longer than a test may.
      assert.property(readField(text, read), "say");
  });

  it.effect("a forged copy that came first doesn't stop the bank's own mail", () =>
    Effect.gen(function* () {
      yield* seed;
      const feeds = yield* SpaceFeeds.SpaceFeeds;
      const feed = yield* turnedOn();
      const same = { messageId: "<m-1@larkbank.example>" };
      const forged = { ...same, authResults: [PASSED[0]!.replaceAll("=pass", "=fail")] };
      yield* arrive("m-forged", { ...forged, subject: "Forged" });
      yield* feeds.tick();
      yield* arrive("m-1", same, {
        box: "box-2",
        key: null,
        noticedAt: NOW + 2 * HOUR,
      });
      yield* feeds.tick();
      // One forged after the real one is held for what it is, too.
      yield* arrive("m-late", forged, { key: null, noticedAt: NOW + 3 * HOUR });
      yield* feeds.tick();
      assert.deepStrictEqual(
        (yield* itemsOf(feed.feedId)).map((one) => [one.state, one.why]).toSorted(),
        [
          ["held", "The mail server says it isn't from this sender."],
          ["held", "The mail server says it isn't from this sender."],
          ["made", null],
        ],
      );
      assert.deepStrictEqual(
        (yield* moves).map((row) => row.cells.what),
        ["Your parcel moved"],
      );
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "holds what it can't trust or read, says so once, and reads it again by a new plan",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const feeds = yield* SpaceFeeds.SpaceFeeds;
        const feed = yield* turnedOn();
        yield* arrive("m-forged", { authResults: [] });
        yield* arrive("m-reply", { subject: "Re: Your parcel moved" });
        yield* arrive("m-new", { text: TEXT.replace("Rs.", "INR") });
        yield* arrive("m-near", { text: TEXT.replace("Lumen North", "Lumen") });
        yield* arrive("m-mark", { text: TEXT.replace("1,250.00", "1.250") });
        yield* arrive("m-down");
        mails.set("m-down", "down");
        yield* feeds.tick();
        const why = Object.fromEntries(
          (yield* itemsOf(feed.feedId)).map((one) => [one.why ?? "", one.state]),
        );
        assert.lengthOf(yield* moves, 0);
        assert.deepStrictEqual(Object.values(why).toSorted(), [
          "held",
          "held",
          "held",
          "held",
          "held",
          "waiting",
        ]);
        const said = Object.keys(why).join("\n");
        for (const words of [
          "couldn't confirm who sent it",
          "a reply or a forward",
          "Fee: Nothing stands after “Rs.”",
          "Depot:",
          "Choose the decimal mark of the amounts.",
        ])
          assert.include(said, words);
        assert.lengthOf(notices, 1);
        assert.strictEqual(notices[0]!.chatId, "chat-meera");
        assert.notInclude(notices[0]!.body, "PX-77");

        // A changed plan waits for an owner's yes; nothing is made by it before.
        const next: AvalonEngineFeedPlan = {
          ...PLAN,
          fields: PLAN.fields.map((one) =>
            one.field === "fee" ? { field: "fee", read: from("INR", "was moved") } : one,
          ),
        };
        const changed = yield* feeds.save(as("rhea"), { orgId, feedId: feed.feedId, plan: next });
        assert.strictEqual(changed.state, "proposed");
        yield* arrive("m-after", { text: TEXT.replace("Rs.", "INR").replace("PX-77", "PX-80") });
        yield* feeds.tick();
        assert.lengthOf(yield* moves, 0);
        assert.strictEqual(
          (yield* Effect.flip(
            feeds.turn(as("rhea"), { orgId, feedId: feed.feedId, to: "on", mark: feed.mark }),
          )).reason,
          "invalid_state",
        );
        yield* feeds.turn(as("rhea"), {
          orgId,
          feedId: feed.feedId,
          to: "on",
          mark: changed.mark,
        });
        yield* feeds.tick();
        assert.lengthOf(yield* moves, 2);
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "stops with the reason when its owner or its fields go, and loses no mail meanwhile",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const feeds = yield* SpaceFeeds.SpaceFeeds;
        const store = yield* SpaceRecords.SpaceRecords;
        const feed = yield* turnedOn();
        yield* sql`UPDATE avalon_people SET access = 'member' WHERE person_id = 'meera'`;
        yield* arrive("m-1");
        yield* feeds.tick();
        const [stopped] = (yield* feeds.list(as("rhea"), { orgId, space: "parcels" })).feeds;
        assert.deepInclude(stopped, { state: "paused", waiting: 1 });
        assert.include(stopped!.why!, "no longer an owner");
        // Arrivals are pruned after a month; what waited is kept by the feed itself.
        yield* sql`DELETE FROM avalon_arrivals`;
        yield* feeds.turn(as("rhea"), { orgId, feedId: feed.feedId, to: "on", mark: feed.mark });
        yield* feeds.tick();
        assert.lengthOf(yield* moves, 1);

        yield* arrive("m-2", { text: TEXT.replace("PX-77", "PX-79") });
        const { definition } = yield* store.company(orgId);
        const published = yield* store.publish(orgId, {
          sources: [
            {
              space: "parcels",
              version: 2,
              body: PARCELS.replace("      depot: { words: Depot, type: link, to: depots }\n", ""),
            },
          ],
          over: definition,
          checkId: "check-2",
          by: "rhea",
        });
        assert.isTrue(published.ok, JSON.stringify(published));
        yield* feeds.tick();
        const [again] = (yield* feeds.list(as("rhea"), { orgId, space: "parcels" })).feeds;
        assert.deepInclude(again, { state: "paused", waiting: 1 });
        assert.include(again!.why!, "depot");
        assert.lengthOf(yield* moves, 1);
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect("a bank's statement goes through the import, its twin rows and its undo included", () =>
    Effect.gen(function* () {
      yield* seed;
      const transfer = yield* SpaceTransfer.SpaceTransfer;
      const row = (index: number, description: string, credit = false) => ({
        index,
        date: "2026-12-01",
        description,
        reference: "R1",
        amountMinor: 45_050,
        direction: credit ? ("credit" as const) : ("debit" as const),
        balanceMinor: null,
        foreign: null,
      });
      const statement: Statement = {
        kind: "account",
        bank: "Lark Bank",
        account: "1234",
        currency: "INR",
        from: null,
        to: null,
        openingMinor: null,
        closingMinor: null,
        rows: [row(0, 'Tea, "two" cups'), row(1, 'Tea, "two" cups'), row(2, "=REFUND", true)],
        check: { status: "unchecked", line: "" },
      };
      const text = statementCsv(statement);
      const headers = text
        .split("\n")[0]!
        .split(",")
        .map((one) => one.replaceAll('"', ""));
      const want: Record<string, string> = {
        Date: "day",
        Details: "what",
        Amount: "fee",
        "In or out": "way",
        Reference: "code",
        Currency: "currency",
      };
      const input = {
        orgId,
        space: "parcels",
        kind: "moves",
        source: { _tag: "paste" as const, text },
        mapping: { columns: headers.map((one) => want[one] ?? "skip") },
      };
      const check = yield* transfer.check(as("rhea"), input);
      assert.deepStrictEqual(check.problems, []);
      // The rows that look the same are asked about, never dropped or doubled quietly.
      assert.isNotEmpty(check.asks.lookAlikes);
      const keepBoth = [1, 2, 3];
      const ready = yield* transfer.check(as("rhea"), { ...input, keepBoth });
      assert.isTrue(ready.ready);
      const applied = yield* transfer.apply(as("rhea"), {
        ...input,
        keepBoth,
        mapping: ready.mapping,
        fingerprint: ready.fingerprint,
        requestId: "import-1",
      });
      assert.strictEqual(applied.added, 3);
      const made = yield* moves;
      assert.sameMembers(
        made.map((one) => one.cells["what"]),
        ['Tea, "two" cups', 'Tea, "two" cups', "=REFUND"],
      );
      assert.deepStrictEqual(
        made.map((one) => one.cells["fee"]),
        [45_050, 45_050, 45_050],
      );
      const undone = yield* transfer.undo(as("rhea"), { orgId, batch: applied.batch });
      assert.strictEqual(undone.removed, 3);
      assert.lengthOf(yield* moves, 0);
    }).pipe(Effect.provide(testLayer)),
  );
});

const withChat = SpaceFeeds.layer.pipe(
  Layer.provideMerge(SpaceViews.layer),
  Layer.provideMerge(SpaceEngine.layer),
  Layer.provideMerge(
    Layer.succeed(AvalonConnections, {
      billMessage: (_org: string, _box: string, id: string) =>
        Effect.succeed(mails.get(id) ?? null),
    } as unknown as AvalonConnections["Service"]),
  ),
  Layer.provideMerge(Asks.layer),
);
const PAID: AvalonEngineFeedPlan = {
  space: "invoices",
  kind: "payments",
  address: FROM,
  dateFormat: "dmy",
  currency: "INR",
  fields: [
    { field: "amount", read: from("Rs.", "came in") },
    { field: "paid_on", read: from("came in on") },
    {
      field: "how",
      read: { _tag: "words", part: "text", pick: [{ has: "came in", means: "money received" }] },
    },
  ],
};

describe("mail that doesn't say which record it is for", () => {
  it.effect("asks the owners among the records that fit, and their tap adds it once", () =>
    Effect.gen(function* () {
      const { sql, chat } = yield* Asks.seed();
      const { orgId, rhea, meera, zoya } = Asks;
      yield* publishStarters(orgId, rhea.personId);
      const [north, south] = yield* writeAs(orgId, rhea.personId, [
        { do: "add", kind: "clients", with: { name: "Lumen North" } },
        { do: "add", kind: "clients", with: { name: "Harbourline" } },
      ]);
      const bill = Effect.fnUntraced(function* (client: string, what: string, amount: number) {
        const [id] = yield* writeAs(orgId, rhea.personId, [
          { do: "add", kind: "invoices", with: { client, what, typed_total: amount } },
        ]);
        yield* writeAs(orgId, rhea.personId, [
          { do: "move", id: id!, by: "issue", with: { issued: "2026-11-01" } },
        ]);
        return id!;
      });
      const other = yield* bill(south!, "Signs", 99_000_00);
      const theirs = yield* bill(north!, "Packs", 40_000_00);
      const twin = yield* bill(south!, "Cards", 40_000_00);
      yield* writeAs(orgId, rhea.personId, [
        {
          do: "add",
          kind: "invoices",
          with: { client: north, what: "Draft", typed_total: 40_000_00 },
        },
      ]);
      yield* sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, kind, url_host,
          auth, reach, state, created_at, updated_at)
        VALUES (${orgId}, 'box-1', 'google', 'box-1', 'builtin', 'gmail.googleapis.com', 'oauth',
          'closed', 'active', 1, 1)`;
      const feeds = yield* SpaceFeeds.SpaceFeeds;
      const saved = yield* feeds.save([rhea], { orgId, plan: PAID });
      yield* feeds.turn([rhea], { orgId, feedId: saved.feedId, to: "on", mark: saved.mark });
      for (const id of ["p-1", "p-2"])
        yield* arrive(
          id,
          { text: `Rs. 40,000.00 came in on 27/11/2026\nFrom LUMEN NORTH ${id}` },
          { org: orgId, noticedAt: Asks.started + HOUR },
        );
      yield* feeds.tick();

      const cards = yield* sql<{ askId: string; recipient: string }>`SELECT ask_id AS "askId",
          recipient FROM avalon_asks WHERE org_id = ${orgId} ORDER BY serial`;
      assert.lengthOf(cards, 2);
      const read = (at: number) => chat.readAsk([rhea], cards[at]!.askId as never);
      const { widget } = yield* read(0);
      const shown = JSON.stringify(widget.state);
      assert.include(shown, "Which invoice is this payment for?");
      const labels = (widget.state as { options: ReadonlyArray<{ label: string }> }).options.map(
        (one) => one.label,
      );
      const titles = yield* (yield* SpaceRecords.SpaceRecords).titles(
        orgId,
        { id: "rhea", owner: true, roles: [] } as never,
        [other, theirs, twin],
      );
      assert.deepStrictEqual(labels, [
        titles.get(theirs),
        titles.get(twin),
        titles.get(other),
        "None of these",
      ]);
      assert.include(shown, "Lumen North");
      assert.include(shown, "₹40,000");
      // The mail's own words stay out of a chat agents read.
      assert.notInclude(shown, "LUMEN NORTH p-1");

      const paid = Effect.map(everyRow(orgId, systemWho(), { kind: "payments" }), (rows) =>
        rows.map((row) => row.cells.invoice),
      );
      assert.deepStrictEqual(yield* paid, []);
      const tap = (one: typeof widget, value: string) => ({
        widgetId: one.widgetId,
        revision: one.revision,
        actionId: "choose",
        value,
        clientActionId: `tap:${one.widgetId}:${value}`,
      });
      assert.propertyVal(
        yield* Effect.flip(chat.act(zoya, tap(widget, "option-1"))),
        "reason",
        "not_found",
      );
      yield* chat.act(meera, tap(widget, "option-1"));
      assert.include(
        JSON.stringify((yield* read(0)).widget.state),
        `Saved on ${titles.get(theirs)}.`,
      );
      // A question is enough: no notice sends her to look for the same mail.
      const [said] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_messages
        WHERE org_id = ${orgId} AND body LIKE '%is waiting for you%'`;
      assert.strictEqual(said?.n, 0);
      yield* Effect.exit(chat.act(rhea, tap(widget, "option-2")));
      assert.deepStrictEqual(yield* paid, [theirs]);
      const items = Effect.map(
        feeds.items([rhea], { orgId, feedId: saved.feedId }),
        ({ items }) => new Map(items.map((one) => [one.itemId, one])),
      );
      const [first, second] = ["p-1", "p-2"].map((id) => arrivalIdOf(orgId, "box-1", id));
      assert.strictEqual((yield* items).get(first!)?.state, "made");

      // Passed over in the Space instead: the question goes, and a late tap adds nothing.
      yield* feeds.item([rhea], { orgId, feedId: saved.feedId, itemId: second!, do: "skip" });
      const gone = (yield* read(1)).widget;
      assert.isNotNull(gone.closedAt);
      yield* Effect.exit(chat.act(meera, tap(gone, "option-1")));
      assert.deepStrictEqual(yield* paid, [theirs]);
      assert.strictEqual((yield* items).get(second!)?.state, "skipped");
    }).pipe(Effect.provide(withChat)),
  );
});
