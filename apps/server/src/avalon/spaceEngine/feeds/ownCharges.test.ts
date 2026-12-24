// Loaded first: the chat and trigger modules import each other.
import "../../chat/AvalonChatService.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import type {
  AvalonChatError,
  AvalonEngineFeedItemInput,
  AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { ServerSettingsService } from "../../../serverSettings.ts";
import { TextGeneration } from "../../../textGeneration/TextGeneration.ts";
import { allTold } from "../../bell/bell.testkit.ts";
import { AvalonConnections } from "../../connections/ConnectionsService.ts";
import type { MailMessage } from "../../connections/MailProvider.ts";
import * as Asks from "../../questions/AvalonAsks.testkit.ts";
import { everyRow, systemWho } from "../service/chatRefs.ts";
import * as SpaceEngine from "../service/SpaceEngine.ts";
import { spaceStore } from "../service/SpaceRecords.ts";
import { readMySpaceWaits } from "../waits/query.ts";
import { publishStarters, writeAs } from "../tasks.testkit.ts";
import * as SpaceViews from "../views/SpaceViews.ts";
import { mayBeOneShop, shopKey } from "./ownCharges.ts";
import type { MailMeaningReply } from "./readMeaning.ts";
import { takeMailFromCard } from "./mailCard.ts";
import * as SpaceFeeds from "./SpaceFeeds.ts";

const { orgId, rhea, meera, zoya } = Asks;
const TODAY = Date.parse("2026-12-15T09:00:00.000Z");
const MINUTE = 60_000;
const RECEIPTS = "receipts@figma.example";
const CARD = "alerts@larkcard.example";

/** Each mailbox: whose it is, and what is in it. A read by anyone else fails as the real one does. */
type Held = { readonly mail: MailMessage; readonly at: number; readonly address: string };
const boxes = new Map<
  string,
  { readonly person: string | null; readonly held: Map<string, Held> }
>();
const says = new Map<string, MailMeaningReply>();
let searched: Array<string> = [];
let prompts: Array<string> = [];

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
    _page?: string,
    _through?: number,
    own?: AvalonPersonId,
  ) =>
    Effect.map(boxOf(id, own), ({ held }) => {
      searched.push(`${id}:${address}`);
      return {
        messages: [...held].flatMap(([messageId, one]) =>
          one.address === address && one.at >= since
            ? [{ connectionId: id, messageId, threadId: messageId, receivedAt: one.at }]
            : [],
        ),
        nextPage: null,
        through: 0,
      };
    }),
  billMessage: (_org: AvalonOrgId, id: string, messageId: string, own?: AvalonPersonId) =>
    Effect.map(boxOf(id, own), ({ held }) => held.get(messageId)?.mail ?? null),
} as unknown as AvalonConnections["Service"]);
const reader = Layer.succeed(TextGeneration, {
  generateStructuredText: ({ prompt }: { readonly prompt: string }) => {
    prompts.push(prompt);
    const { mail } = JSON.parse(prompt.slice(prompt.indexOf("(JSON data):\n") + 13)) as {
      readonly mail: { readonly subject: string };
    };
    return Effect.succeed(says.get(mail.subject) ?? { kind: "other" });
  },
} as unknown as TextGeneration["Service"]);
const layer = SpaceFeeds.layer.pipe(
  Layer.provideMerge(SpaceViews.layer),
  Layer.provideMerge(SpaceEngine.layer),
  Layer.provideMerge(mailboxes),
  Layer.provideMerge(Asks.layer),
  Layer.provideMerge(reader),
  Layer.provideMerge(ServerSettingsService.layerTest()),
  Layer.provideMerge(NodeServices.layer),
);

type Printed = string | readonly [printed: string, means: string];
const reply = (fields: Readonly<Record<string, Printed>>): MailMeaningReply => ({
  kind: "record",
  fields: Object.entries(fields).map(([field, one]) => ({
    field,
    printed: typeof one === "string" ? one : one[0],
    means: typeof one === "string" ? null : one[1],
  })),
});
const paid = (word: string) => [word, "Paid"] as const;

type Person = typeof rhea;
const setUp = Effect.gen(function* () {
  boxes.clear();
  says.clear();
  searched = [];
  prompts = [];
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
  const on = Effect.fnUntraced(function* (who: Person, address: string, currency?: string) {
    const plan = {
      space: "spending",
      kind: "expenses",
      address,
      fields: [],
      meant: [],
      ...(currency === undefined ? {} : { currency }),
    };
    const tried = yield* feeds.tryOut([who], { orgId, plan, own: true });
    assert.deepStrictEqual(tried.problems, []);
    const saved = yield* feeds.save([who], { orgId, plan, own: true });
    return yield* feeds.turn([who], {
      orgId,
      feedId: saved.feedId,
      to: "on",
      mark: tried.mark,
    });
  });
  /** A mail now, its subject naming it, and what the model says of it. */
  const mail = (
    id: string,
    address: string,
    subject: string,
    text: string,
    fields?: Readonly<Record<string, Printed>>,
  ) => {
    if (fields !== undefined) says.set(subject, reply(fields));
    const domain = address.split("@")[1]!;
    const { held } = boxes.get(id)!;
    held.set(subject, {
      at: now,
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
    ) {
      const { itemId } = yield* item(who, feedId, subject);
      return yield* feeds.item([who], { orgId, feedId, itemId, do: what });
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
        })),
    ),
  };
});
const RECEIPT =
  "Thanks for your payment. Figma, Inc. Professional plan. Amount paid $15.00 on December 15, 2026.";
const receipt = {
  what: "Professional plan",
  vendor: "Figma",
  amount: "$15.00",
  bought: ["December 15, 2026", "2026-12-15"],
  WAY: paid("Amount paid"),
} as const;

describe("what a person paid themselves, from their own mail", () => {
  it.effect("is added as theirs and owed back after one yes, for an owner and a teammate", () =>
    Effect.gen(function* () {
      const { on, mail, later, item, choose, expenses, store, sql } = yield* setUp;
      for (const [who, box] of [
        [rhea, "box-rhea"],
        [zoya, "box-zoya"],
      ] as const) {
        const { feedId } = yield* on(who, RECEIPTS, "USD");
        const [before] = [(yield* expenses).length];
        mail(box, RECEIPTS, `Receipt for ${box}`, RECEIPT, receipt);
        yield* later();
        const asks = yield* item(who, feedId, `Receipt for ${box}`);
        assert.include(asks, { state: "held", shop: "Figma" });
        assert.deepStrictEqual(asks.can, ["always", "once", "never"]);
        assert.strictEqual(asks.why, "“Figma”: $15, 15 Dec 2026");
        assert.lengthOf(yield* expenses, before!);
        const done = yield* choose(who, feedId, `Receipt for ${box}`, "always");
        assert.strictEqual(done.state, "made", done.why ?? "");
        const made = (yield* expenses).at(-1)!;
        assert.include(made, {
          currency: "USD",
          amount: 1500,
          vendor: "Figma",
          bought: "2026-12-15",
          funded_by: who.personId,
          payback: "owed",
          status: "owed back",
        });
        // Made with their own rights, and what anyone reads of where it came from isn't the mail.
        const history = yield* store.history(orgId, systemWho(), made.id);
        assert.strictEqual(history?.[0]?.by, who.personId);
        const kept = JSON.stringify(yield* sql`SELECT * FROM avalon_engine_changes`);
        assert.notInclude(kept, `Receipt for ${box}`);

        // The next month asks nothing.
        yield* later(31);
        mail(box, RECEIPTS, `January for ${box}`, "Figma, Inc. You paid $15.00.", {
          vendor: "Figma",
          amount: "$15.00",
          WAY: paid("You paid"),
        });
        yield* later();
        assert.strictEqual((yield* item(who, feedId, `January for ${box}`)).state, "made");
        yield* TestClock.setTime(TODAY);
      }
      // Whoever paid can't pay themselves back: that waits on the owners.
      const waitsOn = (id: string, owner: boolean) =>
        Effect.gen(function* () {
          const { items } = yield* readMySpaceWaits({
            orgId,
            who: yield* store.who(orgId, { id, owner }),
            moment: "2027-01-16T10:00",
            holds: [],
          });
          return items.map((one) => `${one.recordId} ${one.say}`);
        });
      assert.lengthOf(yield* waitsOn(meera.personId, true), 4);
      assert.deepStrictEqual(yield* waitsOn(zoya.personId, false), []);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("leaves out what isn't the company's, and asks no more than it must", () =>
    Effect.gen(function* () {
      const { on, mail, later, item, choose, expenses } = yield* setUp;
      const { feedId } = yield* on(rhea, CARD);
      const spent = (subject: string, vendor: string, amount: string, more = {}) =>
        mail("box-rhea", CARD, subject, `${amount} spent at ${vendor} on 15-12-2026.`, {
          vendor,
          amount,
          bought: ["15-12-2026", "2026-12-15"],
          WAY: paid("spent"),
          ...more,
        });
      spent("Cable", "Orbit Market", "INR 450.00");
      spent("Flowers", "Petal & Stem", "INR 900.00");
      yield* later();
      yield* choose(rhea, feedId, "Cable", "once");
      yield* choose(rhea, feedId, "Flowers", "never");
      assert.deepStrictEqual(
        (yield* expenses).map((one) => one.vendor),
        ["Orbit Market"],
      );

      // One yes for this one alone: the next from that shop, their own shoes, asks again.
      spent("Shoes", "Orbit Market", "INR 2,300.00");
      spent("More flowers", "PETAL & STEM 7741", "INR 700.00");
      yield* later(5);
      assert.include(yield* item(rhea, feedId, "Shoes"), { state: "held", shop: "Orbit Market" });
      const flowers = yield* item(rhea, feedId, "More flowers");
      assert.strictEqual(flowers.state, "skipped");
      // A no can still be put right.
      assert.deepStrictEqual(flowers.can, ["always", "once"]);
      yield* choose(rhea, feedId, "Shoes", "never");
      assert.lengthOf(yield* expenses, 1);

      // A yes for good let their own purchase through: one tap takes it out again.
      spent("Hosting", "Cloudloft", "INR 1,200.00");
      yield* later(5);
      yield* choose(rhea, feedId, "Hosting", "always");
      spent("Gift card", "Cloudloft", "INR 5,000.00");
      yield* later(5);
      assert.strictEqual((yield* item(rhea, feedId, "Gift card")).state, "made");
      assert.deepStrictEqual((yield* choose(rhea, feedId, "Gift card", "undo")).can, []);
      assert.deepStrictEqual(
        (yield* expenses).map((one) => one.vendor),
        ["Orbit Market", "Cloudloft"],
      );

      // Money back is below zero, whatever sign the mail prints.
      mail("box-rhea", CARD, "Refund", "INR 200.00 refunded by Cloudloft.", {
        vendor: "Cloudloft",
        amount: "INR 200.00",
        WAY: ["refunded", "Refunded"],
      });
      mail("box-rhea", CARD, "Unclear", "Cloudloft INR 310.00", {
        vendor: "Cloudloft",
        amount: "INR 310.00",
      });
      yield* later(5);
      assert.include((yield* expenses).at(-1), { amount: -20_000, status: "owed back" });
      const unclear = yield* item(rhea, feedId, "Unclear");
      assert.strictEqual(unclear.state, "held");
      assert.include(unclear.why!, "paid or given back");
      assert.lengthOf(yield* expenses, 3);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("counts one charge once: receipt and card, another currency, a bill by hand", () =>
    Effect.gen(function* () {
      const { on, mail, later, item, choose, expenses } = yield* setUp;
      const receipts = (yield* on(rhea, RECEIPTS, "USD")).feedId;
      const card = (yield* on(rhea, CARD)).feedId;
      const onCard = (subject: string, vendor: string, amount: string) =>
        mail("box-rhea", CARD, subject, `${amount} spent at ${vendor}`, {
          vendor,
          amount,
          WAY: paid("spent"),
        });
      mail("box-rhea", RECEIPTS, "Receipt", RECEIPT, receipt);
      yield* later();
      yield* choose(rhea, receipts, "Receipt", "always");
      // Its card alert, in the card's own currency: the same charge, and nothing is worked out.
      onCard("Card", "FIGMA* MONTHLY", "INR 1,268.50");
      yield* later();
      const told = yield* item(rhea, card, "Card");
      assert.strictEqual(told.state, "skipped", told.why ?? "");
      assert.lengthOf(told.same, 1);
      assert.deepStrictEqual(told.can, ["add"]);
      assert.lengthOf(yield* expenses, 1);

      // One alert stands for one receipt. The next is a charge of its own, and asked about.
      onCard("Card again", "FIGMA* MONTHLY", "INR 1,268.50");
      yield* later();
      assert.include(yield* item(rhea, card, "Card again"), { state: "held" });
      // The receipt sent twice is asked about too, not counted twice.
      mail("box-rhea", RECEIPTS, "Receipt, resent", RECEIPT, receipt);
      yield* later();
      const again = yield* item(rhea, receipts, "Receipt, resent");
      assert.include(again, { state: "held" });
      assert.lengthOf(again.same, 1);
      assert.lengthOf(yield* expenses, 1);

      // A bill somebody added by hand, two days before.
      yield* writeAs(orgId, rhea.personId, [
        {
          do: "add",
          kind: "expenses",
          with: {
            what: "Hosting",
            vendor: "Cloudloft Ltd",
            amount: { minor: 120_000, currency: "INR" },
            bought: "2026-12-13",
          },
        },
      ]);
      onCard("Hosting", "CLOUDLOFT 4410", "INR 1,200.00");
      yield* later();
      const byHand = yield* item(rhea, card, "Hosting");
      assert.include(byHand, { state: "held" });
      assert.deepStrictEqual(
        byHand.same.map((one) => one.title),
        ["Hosting"],
      );
      // Looked at and not the same after all.
      yield* choose(rhea, card, "Hosting", "add");
      assert.lengthOf(yield* expenses, 3);
      assert.include((yield* expenses).at(-1), { funded_by: "rhea", payback: "owed" });
    }).pipe(Effect.provide(layer)),
  );
});

describe("whose mail it is", () => {
  it.effect("is read for the one sender they chose, and nobody else sees or runs it", () =>
    Effect.gen(function* () {
      const { on, mail, later, itemsOf, item, feeds } = yield* setUp;
      mail("box-zoya", "clinic@health.example", "Your results", "Private.");
      mail("box-company", RECEIPTS, "The company's own", RECEIPT, receipt);
      const feed = yield* on(zoya, RECEIPTS, "USD");
      const { feedId, mark } = feed;
      mail("box-zoya", RECEIPTS, "Receipt", RECEIPT, receipt);
      mail("box-zoya", RECEIPTS, "Your code is 482913", "Your sign-in code is 482913.");
      mail("box-zoya", RECEIPTS, "Forged", RECEIPT, receipt);
      const forged = boxes.get("box-zoya")!.held;
      const one = forged.get("Forged")!;
      forged.set("Forged", { ...one, mail: { ...one.mail, authResults: [] } });
      yield* later();
      assert.deepStrictEqual([...new Set(searched)], [`box-zoya:${RECEIPTS}`]);
      assert.isFalse(prompts.some((prompt) => /results|482913|company's own/.test(prompt)));
      const mails = yield* itemsOf(zoya, feedId);
      assert.lengthOf(mails, 3);
      assert.deepStrictEqual(mails.map((each) => each.state).toSorted(), [
        "held",
        "held",
        "skipped",
      ]);
      assert.notInclude(JSON.stringify(mails), "482913");

      const space = { orgId, space: "spending" };
      for (const other of [rhea, meera]) {
        for (const own of [{}, { own: true as const }])
          assert.deepStrictEqual((yield* feeds.list([other], { ...space, ...own })).feeds, []);
        const { itemId } = yield* item(zoya, feedId, "Receipt");
        for (const tried of [
          feeds.items([other], { orgId, feedId }),
          feeds.item([other], { orgId, feedId, itemId, do: "once" }),
          feeds.turn([other], { orgId, feedId, to: "paused", mark }),
          feeds.save([other], { orgId, feedId, plan: feed.plan, own: true }),
          feeds.save([other], { orgId, feedId, plan: feed.plan }),
        ])
          assert.strictEqual(
            (yield* Effect.flip(tried as Effect.Effect<object, AvalonChatError>)).reason,
            "not_found",
          );
      }
      assert.lengthOf((yield* feeds.list([zoya], { ...space, own: true })).feeds, 1);
      // A teammate still runs none of the company's.
      const ofCompany = yield* feeds.save([rhea], { orgId, plan: feed.plan });
      const company = { orgId, feedId: ofCompany.feedId };
      for (const tried of [
        feeds.list([zoya], space),
        feeds.tryOut([zoya], { orgId, plan: feed.plan }),
        feeds.save([zoya], { orgId, plan: feed.plan }),
        feeds.save([zoya], { ...company, plan: feed.plan }),
        feeds.items([zoya], company),
        feeds.item([zoya], { ...company, itemId: "any", do: "add" }),
        feeds.turn([zoya], { ...company, to: "on", mark: ofCompany.mark }),
      ])
        assert.strictEqual(
          (yield* Effect.flip(tried as Effect.Effect<object, AvalonChatError>)).reason,
          "not_allowed",
        );
      // Nor does saying it is their own make the company's one theirs.
      const asOwn = feeds.save([zoya], { ...company, plan: feed.plan, own: true });
      assert.strictEqual((yield* Effect.flip(asOwn)).reason, "not_allowed");
      yield* feeds.turn([rhea], { ...company, to: "removed", mark: ofCompany.mark });

      // An agent's card turns it on for the person whose mailbox it is, and for no one else.
      yield* feeds.turn([zoya], { orgId, feedId, to: "removed", mark });
      const asked = yield* feeds.propose([zoya], { orgId, plan: feed.plan, own: true });
      if (asked._tag !== "ask") return yield* Effect.die("It reads, so there is a card");
      assert.notInclude(asked.detail, "Figma");
      const tap = (who: Person) =>
        takeMailFromCard({ orgId, personId: who.personId }, asked.sealed);
      assert.include((yield* tap(rhea)).text, "Only the person whose mailbox it is");
      assert.strictEqual((yield* tap(zoya)).title, "Turned on");

      // What the bell said went to them alone.
      yield* later();
      const bells = (yield* allTold).filter((line) => line.includes(RECEIPTS));
      assert.isNotEmpty(bells);
      assert.isTrue(bells.every((line) => line.startsWith("zoya:") && !line.includes("Figma")));
    }).pipe(Effect.provide(layer)),
  );

  it.effect("stops with the right to add, with the mailbox, and is forgotten when they leave", () =>
    Effect.gen(function* () {
      const { on, mail, later, itemsOf, choose, feeds, role, sql, expenses } = yield* setUp;
      const mine = Effect.map(
        feeds.list([zoya], { orgId, space: "spending", own: true }),
        (all) => all.feeds[0]!,
      );
      const { feedId } = yield* on(zoya, RECEIPTS, "USD");
      mail("box-zoya", RECEIPTS, "Receipt", RECEIPT, receipt);
      yield* later();
      yield* choose(zoya, feedId, "Receipt", "always");
      yield* role([]);
      mail("box-zoya", RECEIPTS, "After", RECEIPT, receipt);
      yield* later(20);
      assert.include(yield* mine, { state: "paused" });
      assert.include((yield* mine).why!, "An owner has to let you add");

      yield* role(["team"]);
      yield* feeds.turn([zoya], { orgId, feedId, to: "on", mark: (yield* mine).mark });
      yield* sql`UPDATE avalon_connections SET removed_at = ${TODAY}
        WHERE connection_id = 'box-zoya'`;
      searched = [];
      yield* later(1);
      assert.include(yield* mine, { state: "paused" });
      assert.include((yield* mine).why!, "isn't connected");
      assert.deepStrictEqual(searched, []);

      // What they paid stays the company's record. What was read of their mail goes with them.
      yield* sql`UPDATE avalon_people SET removed_at = '2027-01-20T00:00:00.000Z'
        WHERE person_id = 'zoya'`;
      yield* later(1);
      assert.lengthOf(yield* expenses, 1);
      assert.strictEqual((yield* Effect.exit(itemsOf(zoya, feedId)))._tag, "Failure");
      for (const table of [
        "avalon_engine_feeds",
        "avalon_engine_feed_items",
        "avalon_engine_own_shops",
      ])
        assert.deepStrictEqual(yield* sql`SELECT * FROM ${sql(table)}`, []);
    }).pipe(Effect.provide(layer)),
  );
});

it("knows a shop by its name, whatever number stands beside it", () => {
  assert.strictEqual(shopKey("FIGMA* 88213"), shopKey("Figma"));
  assert.notStrictEqual(shopKey("Amazon Web Services"), shopKey("Amazon"));
  assert.isTrue(mayBeOneShop("FIGMA* MONTHLY", "Figma, Inc."));
  assert.isFalse(mayBeOneShop("The Hindu", "The Economist"));
});
