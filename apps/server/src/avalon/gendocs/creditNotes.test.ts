import "../chat/AvalonChatService.ts";

import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { AvalonAgentId, AvalonOrgId, AvalonPersonId, AvalonRecordKey } from "@t3tools/contracts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { ServerConfig } from "../../config.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { withFixtureClock } from "../fixtureClock.testkit.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import * as AvalonRecords from "../work/AvalonRecords.ts";
import { outlook } from "../work/moneyAnswers.ts";
import { moneySummary } from "../work/moneyViews.ts";
import { presetList } from "../work/registers.ts";
import { AVALON_OWNER_LEVEL } from "../work/teamView.ts";
import * as CreditNotes from "./creditNotes.ts";
import * as Numbers from "./numbering.ts";

const orgId = AvalonOrgId.make("org");
const ownerId = AvalonPersonId.make("owner");
const now = Date.parse("2026-11-12T06:00:00Z");
const owner = { _tag: "person", personId: ownerId } as const;
const writer = { actor: owner, via: "owner" } as const;
const layer = AvalonRecords.layer.pipe(
  Layer.provideMerge(AvalonEventQueue.layer),
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-credit-notes-" })),
  Layer.provideMerge(NodeServices.layer),
  withFixtureClock(now),
);

it.effect("issues and voids a credit note without changing cash received or tax withheld", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const records = yield* AvalonRecords.AvalonRecords;
    yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Ambermill', '2026-11-12T06:00:00Z')`;
    yield* sql`INSERT INTO avalon_people (org_id, person_id, handle, display_name, created_at, access)
      VALUES (${orgId}, ${ownerId}, 'rhea', 'Rhea', '2026-11-12T06:00:00Z', 'owner')`;
    yield* presetList(orgId, "invoices", now);
    const { row } = yield* records.create(orgId, writer, {
      list: "invoices",
      title: "Tidewater freight",
      owner,
      amount: { minor: 400_000, currency: "USD" },
      originKey: "invoice",
    });
    yield* Numbers.issue(orgId, writer, row.key);
    yield* records.pay(orgId, writer, row.key, {
      amount: { minor: 100_000, currency: "USD" },
      paidOn: "2026-11-12",
      note: "First payment",
      originKey: "bank-payment",
    });
    const notes = yield* CreditNotes.CreditNotes;
    const input = {
      invoice: AvalonRecordKey.make(row.key),
      amount: { minor: 120_000, currency: "USD" },
      reason: "Scope reduced",
      originKey: "one",
    };
    const note = yield* notes.draft(orgId, writer, input);
    assert.strictEqual((yield* notes.draft(orgId, writer, input)).row.key, note.row.key);
    const invoiceNumber = (yield* records.detail((yield* records.get(orgId, row.key))!)).fields
      ?.number;
    assert.strictEqual(note.row.title, `Credit note for ${invoiceNumber}`);
    assert.include(
      yield* Effect.flip(
        notes.issue(
          orgId,
          {
            actor: { _tag: "agent", agentId: AvalonAgentId.make("finance") },
            via: "lead",
          },
          note.row.key,
        ),
      ),
      { reason: "not_allowed" },
    );
    const before = yield* moneySummary(orgId, now, AVALON_OWNER_LEVEL);
    const issued = yield* notes.issue(orgId, writer, note.row.key);
    assert.isNotNull(issued.number);
    const detail = yield* records.detail((yield* records.get(orgId, row.key))!);
    assert.deepInclude(detail, {
      balance: { minor: 180_000, currency: "USD" },
      received: { minor: 100_000, currency: "USD" },
      credited: { minor: 120_000, currency: "USD" },
    });
    assert.isUndefined(detail.tdsDeducted);
    const reduction = detail.payments?.find((one) => one.creditNote !== undefined);
    assert.deepStrictEqual(reduction?.creditNote, { key: note.row.key, number: issued.number });
    assert.isTrue(reduction?.withheld);
    const after = yield* moneySummary(orgId, now, AVALON_OWNER_LEVEL);
    assert.deepStrictEqual(after.received, before.received);
    assert.deepStrictEqual(after.tdsDeducted, before.tdsDeducted);
    assert.deepStrictEqual((yield* outlook(orgId, now)).dueOut, []);
    yield* notes.voidEntry(orgId, writer, note.row.key);
    assert.strictEqual((yield* records.get(orgId, row.key))!.paid, 100_000);
  }).pipe(Effect.provide(CreditNotes.layer.pipe(Layer.provideMerge(layer)))),
);
