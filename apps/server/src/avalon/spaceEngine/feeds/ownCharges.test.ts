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
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as References from "effect/References";
import * as TestClock from "effect/testing/TestClock";

import { ServerSettingsService } from "../../../serverSettings.ts";
import { TextGeneration } from "../../../textGeneration/TextGeneration.ts";
import { allTold } from "../../bell/bell.testkit.ts";
import { AvalonConnections } from "../../connections/ConnectionsService.ts";
import type { MailMessage } from "../../connections/MailProvider.ts";
import * as Asks from "../../questions/AvalonAsks.testkit.ts";
import { everyRow, systemWho } from "../service/chatRefs.ts";
import { outsideIn } from "../build/outside.ts";
import { formatHistory } from "../build/records.ts";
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
/** How many mails the mail service lists at once. */
let pageSize = 75;
/** Runs before the model answers, to line several readings up. */
let whileReading: Effect.Effect<unknown> = Effect.void;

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
    Effect.map(boxOf(id, own), ({ held }) => {
      searched.push(`${id}:${address}`);
      const found = [...held].flatMap(([messageId, one]) =>
        one.address === address && one.at >= since
          ? [{ connectionId: id, messageId, threadId: messageId, receivedAt: one.at }]
          : [],
      );
      const from = Number(page ?? 0);
      return {
        messages: found.slice(from, from + pageSize),
        nextPage: from + pageSize < found.length ? String(from + pageSize) : null,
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
    return Effect.as(whileReading, says.get(mail.subject) ?? { kind: "other" });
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
  pageSize = 75;
  whileReading = Effect.void;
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
        assert.strictEqual(
          asks.why,
          "Owners would see: “Professional plan”, “Figma”, $15, 15 Dec 2026",
        );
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
        // To an owner, and to an owner's agent, it reads as one added by hand.
        const [hand] = yield* writeAs(orgId, rhea.personId, [
          {
            do: "add",
            kind: "expenses",
            with: { what: "By hand", amount: { minor: 100, currency: "INR" } },
          },
        ]);
        const engine = yield* SpaceEngine.SpaceEngine;
        const owner = systemWho(rhea.personId);
        const { c } = yield* store.company(orgId);
        const told = Effect.fnUntraced(function* (id: string) {
          const page = yield* engine.history([rhea], { orgId, record: id });
          const row = (yield* store.record(orgId, owner, id))!;
          const changes = (yield* store.history(orgId, owner, id))!;
          const [agents] = yield* formatHistory(store, orgId, owner, c, row, changes);
          return [page.entries[0]?.via, agents?.via.split(":")[0]];
        });
        const [seen, byHand] = [yield* told(made.id), yield* told(hand!)];
        assert.deepStrictEqual(seen, byHand);
        yield* store.act(orgId, owner, {
          requestId: `gone-${hand}`,
          via: "app",
          commands: [{ do: "reverse", id: hand! }],
        });
        // Its words are a stranger's all the same.
        assert.lengthOf(yield* outsideIn(store, orgId, owner, [made.id]), 1);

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
      // A yes for good can be taken back there too, and given again.
      const wrong = yield* choose(rhea, feedId, "Gift card", "undo");
      assert.deepStrictEqual(wrong.can, ["never"]);
      assert.deepStrictEqual((yield* choose(rhea, feedId, "Gift card", "never")).can, ["always"]);
      spent("Another gift", "Cloudloft", "INR 5,500.00");
      yield* later(5);
      assert.strictEqual((yield* item(rhea, feedId, "Another gift")).state, "skipped");
      yield* choose(rhea, feedId, "Gift card", "always");
      spent("Hosting again", "Cloudloft", "INR 1,300.00");
      yield* later(5);
      const made = yield* item(rhea, feedId, "Hosting again");
      assert.deepStrictEqual(made.can, ["undo", "never"]);
      // Said of one that was added, it takes that one out as well.
      assert.strictEqual((yield* choose(rhea, feedId, "Hosting again", "never")).state, "skipped");
      yield* choose(rhea, feedId, "Hosting again", "always");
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
      // Another amount or currency may be another charge, however alike the names: it is asked about.
      for (const [subject, vendor, amount] of [
        ["Rupees", "FIGMA* ANNUAL SEATS", "INR 90,000.00"],
        ["More", "FIGMA* MONTHLY", "$45.00"],
      ] as const) {
        onCard(subject, vendor, amount);
        yield* later();
        assert.include(yield* item(rhea, card, subject), { state: "held" });
      }
      assert.lengthOf((yield* item(rhea, card, "Rupees")).same, 1);
      // Its card alert, for the same amount: the same charge.
      onCard("Card", "FIGMA* MONTHLY", "USD 15.00");
      yield* later();
      const told = yield* item(rhea, card, "Card");
      assert.strictEqual(told.state, "skipped", told.why ?? "");
      assert.lengthOf(told.same, 1);
      assert.deepStrictEqual(told.can, ["add"]);
      assert.lengthOf(yield* expenses, 1);

      // One alert stands for one receipt. The next is a charge of its own, and asked about.
      onCard("Card again", "FIGMA* MONTHLY", "USD 15.00");
      yield* later();
      assert.include(yield* item(rhea, card, "Card again"), { state: "held" });
      // The receipt sent twice is asked about too, not counted twice.
      mail("box-rhea", RECEIPTS, "Receipt, resent", RECEIPT, receipt);
      yield* later();
      const again = yield* item(rhea, receipts, "Receipt, resent");
      assert.include(again, { state: "held" });
      assert.lengthOf(again.same, 1);
      assert.lengthOf(yield* expenses, 1);

      // One first word is not one shop.
      mail("box-rhea", RECEIPTS, "Ads", "Google Ads. Amount paid $20.00", {
        vendor: "Google Ads",
        amount: "$20.00",
        WAY: paid("Amount paid"),
      });
      yield* later();
      yield* choose(rhea, receipts, "Ads", "once");
      onCard("One", "GOOGLE ONE", "USD 20.00");
      yield* later();
      assert.include(yield* item(rhea, card, "One"), { state: "held" });
      yield* choose(rhea, receipts, "Ads", "undo");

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

  it.effect("settles a receipt and its alert in two currencies once they said both are one", () =>
    Effect.gen(function* () {
      const { on, mail, later, item, choose, expenses, feeds, sql } = yield* setUp;
      const receipts = yield* on(rhea, RECEIPTS, "USD");
      const card = (yield* on(rhea, CARD)).feedId;
      const receiptOf = (subject: string, amount: string, vendor = "Figma, Inc.") =>
        mail("box-rhea", RECEIPTS, subject, `${vendor} You paid ${amount}`, {
          vendor,
          amount,
          WAY: paid("You paid"),
        });
      const alertOf = (subject: string, amount: string, vendor = "FIGMA* 4417") =>
        mail("box-rhea", CARD, subject, `${amount} spent at ${vendor}`, {
          vendor,
          amount,
          WAY: paid("spent"),
        });
      receiptOf("December", "$20.00");
      yield* later();
      yield* choose(rhea, receipts.feedId, "December", "always");
      alertOf("December alert", "INR 1,700.00");
      yield* later(1);
      assert.include(yield* item(rhea, card, "December alert"), { state: "held" });
      const said = yield* choose(rhea, card, "December alert", "skip");
      assert.include(said.why ?? "", "same payment");
      assert.deepStrictEqual(said.can, ["add"]);

      // From then on nobody is asked, whichever of the two comes first.
      yield* later(30);
      receiptOf("January", "$20.00");
      yield* later();
      alertOf("January alert", "INR 1,790.00", "FIGMA* 9020");
      yield* later();
      const january = yield* item(rhea, card, "January alert");
      assert.include(january, { state: "skipped" }, january.why ?? "");
      assert.lengthOf(january.same, 1);
      yield* later(30);
      alertOf("February alert", "INR 1,900.00");
      yield* later(1);
      yield* choose(rhea, card, "February alert", "always");
      assert.strictEqual((yield* item(rhea, card, "February alert")).state, "made");
      receiptOf("February", "$22.00");
      yield* later(1);
      const february = yield* item(rhea, receipts.feedId, "February");
      assert.include(february, { state: "skipped" }, february.why ?? "");
      assert.lengthOf(yield* expenses, 3);

      // Near the last one in each currency by itself, one of each, and that shop alone.
      yield* later(30);
      receiptOf("March", "$22.00");
      yield* later();
      alertOf("March alert", "INR 2,300.00");
      yield* later();
      assert.include(yield* item(rhea, card, "March alert"), { state: "held" });
      yield* later(30);
      receiptOf("April", "$22.00");
      yield* later();
      alertOf("April alert", "INR 1,900.00");
      yield* later();
      assert.include(yield* item(rhea, card, "April alert"), { state: "skipped" });
      alertOf("April, another", "INR 1,900.00");
      yield* later();
      assert.include(yield* item(rhea, card, "April, another"), { state: "held" });
      receiptOf("Orbit", "$22.00", "Orbit");
      yield* later();
      yield* choose(rhea, receipts.feedId, "Orbit", "always");
      alertOf("Orbit alert", "INR 1,900.00", "ORBIT 12");
      yield* later();
      assert.include(yield* item(rhea, card, "Orbit alert"), { state: "held" });

      // Added after all, it is a payment of its own, and the next one is asked about.
      const before = (yield* expenses).length;
      yield* choose(rhea, card, "April alert", "add");
      assert.lengthOf(yield* expenses, before + 1);
      yield* later(30);
      receiptOf("May", "$22.00");
      yield* later();
      alertOf("May alert", "INR 1,900.00");
      yield* later();
      assert.include(yield* item(rhea, card, "May alert"), { state: "held" });
      // Said again, it is kept again, until either sender is taken away.
      yield* choose(rhea, card, "May alert", "skip");
      assert.lengthOf(yield* sql`SELECT * FROM avalon_engine_own_pairs`, 1);
      const { feedId, mark } = receipts;
      yield* feeds.turn([rhea], { orgId, feedId, to: "removed", mark });
      assert.deepStrictEqual(yield* sql`SELECT * FROM avalon_engine_own_pairs`, []);
    }).pipe(Effect.provide(layer)),
  );
});

describe("nothing is lost, doubled or stuck", () => {
  const figma = (amount: string) =>
    ({ vendor: "Figma", amount, bought: ["15-12-2026", "2026-12-15"], WAY: paid("paid") }) as const;

  it.effect("reads what came while the mailbox was shut, and past any number of pages", () =>
    Effect.gen(function* () {
      const { on, mail, later, item, itemsOf, feeds, sql } = yield* setUp;
      const { feedId } = yield* on(rhea, RECEIPTS, "USD");
      const now = Effect.map(
        feeds.list([rhea], { orgId, space: "spending", own: true }),
        (all) => all.feeds[0]!,
      );
      for (const shut of [sql`state = 'needs_sign_in'`, sql`paused_at = 1`]) {
        const subject = `While shut ${searched.length}`;
        yield* sql`UPDATE avalon_connections SET ${shut} WHERE connection_id = 'box-rhea'`;
        yield* later(1);
        mail("box-rhea", RECEIPTS, subject, "Figma. You paid $15.00", figma("$15.00"));
        yield* later(3);
        assert.include(yield* now, { state: "on" });
        assert.include((yield* now).why ?? "", "mailbox");
        yield* sql`UPDATE avalon_connections SET state = 'active', paused_at = NULL
          WHERE connection_id = 'box-rhea'`;
        yield* later();
        assert.isDefined(yield* item(rhea, feedId, subject));
        assert.isNull((yield* now).why);
      }
      pageSize = 1;
      const before = (yield* itemsOf(rhea, feedId)).length;
      for (let n = 0; n < 25; n += 1) mail("box-rhea", RECEIPTS, `Many ${n}`, "News", undefined);
      for (let pass = 0; pass < 4; pass += 1) yield* later();
      assert.lengthOf(yield* itemsOf(rhea, feedId), before + 25);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("makes one of a receipt and its alert that are answered at the same moment", () =>
    Effect.gen(function* () {
      const { on, mail, later, choose, expenses, item } = yield* setUp;
      const receipts = (yield* on(rhea, RECEIPTS, "USD")).feedId;
      const card = (yield* on(rhea, CARD, "USD")).feedId;
      mail("box-rhea", RECEIPTS, "Receipt", "Figma. You paid $15.00", figma("$15.00"));
      mail("box-rhea", CARD, "Alert", "Figma. You paid $15.00", figma("$15.00"));
      yield* later();
      // Both are read before either goes on.
      const both = yield* Deferred.make<void>();
      let reading = 0;
      whileReading = Effect.suspend(() => {
        reading += 1;
        return reading === 2 ? Deferred.succeed(both, undefined) : Deferred.await(both);
      });
      // Each gives way to the other at every step from there.
      yield* Effect.all(
        [choose(rhea, receipts, "Receipt", "once"), choose(rhea, card, "Alert", "once")],
        { concurrency: 2 },
      ).pipe(Effect.provideService(References.MaxOpsBeforeYield, 1));
      assert.lengthOf(yield* expenses, 1);
      const states = [yield* item(rhea, receipts, "Receipt"), yield* item(rhea, card, "Alert")];
      assert.sameMembers(
        states.map((one) => one.state),
        ["made", "skipped"],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps a charge in the currency the mail names, whatever the sender's usual one", () =>
    Effect.gen(function* () {
      const { on, mail, later, choose, expenses } = yield* setUp;
      const { feedId } = yield* on(rhea, CARD);
      mail("box-rhea", CARD, "Abroad", "USD 20.00 paid at Figma", figma("USD 20.00"));
      mail("box-rhea", CARD, "Bare", "350.00 paid at Figma", figma("350.00"));
      yield* later();
      yield* choose(rhea, feedId, "Abroad", "once");
      yield* choose(rhea, feedId, "Bare", "once");
      // The same shop in the same days: looked at, it is another.
      yield* choose(rhea, feedId, "Bare", "add");
      assert.sameDeepMembers(
        (yield* expenses).map(({ amount, currency }) => [amount, currency]),
        [
          [2_000, "USD"],
          [35_000, "INR"],
        ],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("asks no model past the day's limit, whichever button is tapped", () =>
    Effect.gen(function* () {
      const { on, mail, later, choose, expenses, item, sql } = yield* setUp;
      const { feedId } = yield* on(rhea, RECEIPTS, "USD");
      mail("box-rhea", RECEIPTS, "Receipt", "Figma. You paid $15.00", figma("$15.00"));
      mail("box-rhea", RECEIPTS, "Odd", "Figma. You paid $15.00", {
        ...figma("$15.00"),
        vendor: "Else",
      });
      yield* later();
      yield* sql`UPDATE avalon_engine_feed_reads SET n = 200`;
      const asked = prompts.length;
      for (const [subject, what] of [
        ["Receipt", "always"],
        ["Receipt", "once"],
        ["Odd", "again"],
        ["Odd", "add"],
      ] as const) {
        const refused = yield* Effect.flip(choose(rhea, feedId, subject, what));
        assert.include(refused.message, "read today", `${subject} ${what}`);
      }
      assert.lengthOf(prompts, asked);
      assert.lengthOf(yield* expenses, 0);
      // A no needs nobody to read anything.
      yield* choose(rhea, feedId, "Receipt", "never");
      assert.strictEqual((yield* item(rhea, feedId, "Receipt")).state, "skipped");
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
      ])
        assert.strictEqual(
          (yield* Effect.flip(tried as Effect.Effect<object, AvalonChatError>)).reason,
          "not_allowed",
        );
      // Nor does an id of the company's, said to be theirs or not, answer unlike a made-up one.
      for (const feedId of [ofCompany.feedId, "feed_made_up"]) {
        const at = { orgId, feedId };
        for (const tried of [
          feeds.save([zoya], { ...at, plan: feed.plan, own: true }),
          feeds.items([zoya], at),
          feeds.item([zoya], { ...at, itemId: "any", do: "add" }),
          feeds.turn([zoya], { ...at, to: "on", mark: ofCompany.mark }),
        ])
          assert.strictEqual(
            (yield* Effect.flip(tried as Effect.Effect<object, AvalonChatError>)).message,
            "This isn't here any more.",
          );
      }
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
      // Someone who may only look at the Space still finds theirs, and why it stopped.
      yield* role(["project_lead"]);
      mail("box-zoya", RECEIPTS, "After", RECEIPT, receipt);
      yield* later(20);
      assert.include(yield* mine, { state: "paused" });
      assert.include((yield* mine).why!, "An owner has to let you add");
      const looked = yield* feeds.list([zoya], { orgId, space: "spending", own: true });
      assert.include(looked.refused!, "An owner has to let you add");
      const { spaces } = yield* (yield* SpaceEngine.SpaceEngine).spaces([zoya], orgId);
      assert.strictEqual(spaces.find((one) => one.space === "spending")?.ownMail, "expenses");

      yield* role(["team"]);
      yield* feeds.turn([zoya], { orgId, feedId, to: "on", mark: (yield* mine).mark });
      yield* sql`UPDATE avalon_connections SET removed_at = ${TODAY}
        WHERE connection_id = 'box-zoya'`;
      searched = [];
      yield* later(1);
      assert.include(yield* mine, { state: "paused" });
      assert.include((yield* mine).why!, "isn't connected");
      assert.deepStrictEqual(searched, []);

      // A sender taken away leaves nothing of its mail, nor what was said of its shops.
      yield* feeds.turn([zoya], { orgId, feedId, to: "removed", mark: (yield* mine).mark });
      for (const table of ["avalon_engine_feed_items", "avalon_engine_own_shops"])
        assert.deepStrictEqual(yield* sql`SELECT * FROM ${sql(table)}`, []);
      yield* sql`UPDATE avalon_connections SET removed_at = NULL WHERE connection_id = 'box-zoya'`;
      const again = (yield* on(zoya, RECEIPTS, "USD")).feedId;
      yield* later(1);
      mail("box-zoya", RECEIPTS, "Later", "Orbit. Amount paid $7.00", {
        vendor: "Orbit",
        amount: "$7.00",
        WAY: paid("Amount paid"),
      });
      yield* later(1);
      yield* choose(zoya, again, "Later", "never");
      // Nor does it stay behind a door they can't open any more.
      yield* role([]);
      yield* later(1);
      assert.deepStrictEqual(yield* sql`SELECT * FROM avalon_engine_feeds`, []);
      yield* role(["team"]);
      yield* on(zoya, RECEIPTS, "USD");

      // What they paid stays the company's record. What was read of their mail goes with them.
      yield* sql`UPDATE avalon_people SET removed_at = '2027-01-20T00:00:00.000Z'
        WHERE person_id = 'zoya'`;
      yield* later(1);
      assert.lengthOf(yield* expenses, 1);
      assert.strictEqual((yield* Effect.exit(itemsOf(zoya, again)))._tag, "Failure");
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
