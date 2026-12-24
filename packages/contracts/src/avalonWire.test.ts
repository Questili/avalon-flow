import { describe, expect, it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

import {
  avalonOpenApply,
  avalonOpenDiff,
  type AvalonOpenRead,
  type AvalonOpenRow,
} from "./avalonOpen.ts";
import type { AvalonPulseFact } from "./avalonPulse.ts";
import {
  AvalonContact,
  AvalonPartyRow,
  AvalonProjectRow,
  AvalonRecordChange,
  AvalonRecordComment,
} from "./avalonWork.ts";
import { avalonPulsePage } from "./avalonWire.ts";

describe("a campaign and tags on the wire", () => {
  const decode = (schema: Schema.Codec<unknown, unknown>, input: unknown) =>
    Schema.decodeUnknownSync(schema)(input);
  it("read to an app from before campaigns as an ordinary project, and a contact without tags", () => {
    const { campaign: _campaign, ...projectBefore } = AvalonProjectRow.fields;
    const project = {
      recordId: "rec-P-3",
      key: "P-3",
      name: "Invented harbour fair",
      party: null,
      owner: { _tag: "person", personId: "arjun" },
      state: "open",
      targetAt: null,
      targetAllDay: true,
      open: 2,
      late: 0,
      health: "on_track",
      sensitive: false,
      sensitiveInherited: false,
      campaign: true,
      rev: 1,
    };
    expect(decode(AvalonProjectRow, project)).toMatchObject({ campaign: true });
    expect(decode(Schema.Struct(projectBefore), project)).not.toHaveProperty("campaign");
    const { tags: _tags, ...contactBefore } = AvalonContact.fields;
    const contact = {
      recordId: "rec-CT-4",
      key: "CT-4",
      party: { recordId: "rec-C-3", key: "C-3", title: "Invented Tallmoor" },
      name: "Invented Ingrid",
      role: null,
      email: null,
      phone: null,
      emails: [],
      phones: [],
      tags: ["harbour"],
      notes: "",
      active: true,
      sensitive: false,
      sensitiveFields: [],
      rev: 1,
      updatedAt: "2026-11-01T00:00:00.000Z",
    };
    expect(decode(AvalonContact, contact)).toMatchObject({ tags: ["harbour"] });
    expect(decode(Schema.Struct(contactBefore), contact)).toMatchObject({ key: "CT-4" });
    // A client that came from a campaign reads by the campaign's name, as plain words to an older app.
    const { campaign: _from, ...partyBefore } = AvalonPartyRow.fields;
    expect(
      decode(Schema.Struct(partyBefore), {
        recordId: "rec-C-3",
        key: "C-3",
        name: "Invented Tallmoor",
        kind: "client",
        source: "Invented harbour fair",
        campaign: { recordId: "rec-P-3", key: "P-3", title: "Invented harbour fair" },
        owner: { _tag: "person", personId: "zoya" },
        active: true,
        sensitive: false,
        weOwe: 0,
        theyOwe: 0,
        late: 0,
        overdue: 0,
        next: null,
        rev: 1,
      }),
    ).toMatchObject({ source: "Invented harbour fair" });
  });
});
const { codingAgent: _changeMark, ...changeBefore } = AvalonRecordChange.fields;
const { codingAgent: _commentMark, ...commentBefore } = AvalonRecordComment.fields;
const decodeOlderChange = Schema.decodeUnknownSync(Schema.Struct(changeBefore));
const decodeOlderComment = Schema.decodeUnknownSync(Schema.Struct(commentBefore));
const decodeChange = Schema.decodeUnknownSync(AvalonRecordChange);
const decodeComment = Schema.decodeUnknownSync(AvalonRecordComment);

describe("a coding agent's mark on the wire", () => {
  const by = { _tag: "person", personId: "zoya" };
  const change = {
    seq: 5,
    at: "2026-11-10T15:00:00.000Z",
    by,
    via: "owner",
    kind: "updated",
    fields: [{ field: "state", from: "open", to: "doing" }],
    codingAgent: "Invented laptop",
  };
  const comment = {
    commentId: "comment-3",
    seq: 3,
    at: "2026-11-10T15:00:00.000Z",
    by,
    codingAgent: "Invented laptop",
    body: "Invented: logo draft checked.",
    files: [],
  };

  it("reads as the person's own change and note to an older app, and names the key to a newer one", () => {
    expect(decodeOlderChange(change)).toMatchObject({ seq: 5, by });
    expect(decodeOlderComment(comment)).toMatchObject({
      body: "Invented: logo draft checked.",
      by,
    });
    expect(decodeChange(change).codingAgent).toBe("Invented laptop");
    expect(decodeComment(comment).codingAgent).toBe("Invented laptop");
  });
});

describe("avalonPulsePage", () => {
  const fact = (key: string, family: string, sense: string, handled = false) =>
    ({
      key,
      family,
      sense,
      subject: { kind: "record", key: key.toUpperCase(), title: key },
      handled: handled ? { by: { _tag: "person", personId: "owner" } } : null,
    }) as unknown as AvalonPulseFact;

  it("pages open facts urgent first and money last, keeps every handled one, and counts the rest", () => {
    const facts = [
      fact("m1", "money", "invoice_overdue"),
      fact("t1", "work", "task_waiting"),
      fact("t2", "work", "task_late"),
      fact("h1", "work", "task_late", true),
      fact("t3", "work", "task_waiting"),
    ];
    const page = avalonPulsePage(facts, 2);
    expect(page.facts.map((one) => one.key)).toEqual(["t2", "t1", "h1"]);
    expect(page.outline).toEqual({
      open: 4,
      money: 1,
      moneyUrgent: true,
      records: ["M1", "T1", "T2", "H1", "T3"],
      invoiceOverdue: false,
    });
    // "N more not listed" is not a thing to answer: always on the page, never counted.
    const more = fact("sense_overflow:task_late", "work", "sense_overflow");
    const withMore = avalonPulsePage([...facts, more], 2);
    expect(withMore.facts.map((one) => one.key)).toEqual(["t2", "t1", more.key, "h1"]);
    expect(withMore.outline).toMatchObject({ open: 4, money: 1 });
  });
});

describe("avalonOpenDiff", () => {
  // A row is an id from a small pool and a version, so reads share, drop, add and change rows.
  const spec = Arbitrary.schema(
    Schema.Array(
      Schema.Struct({
        id: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 })),
        version: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 })),
      }),
    ).check(Schema.isMaxLength(8)),
  );
  const counts = Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 })));
  const rowOf = ({ id, version }: { id: number; version: number }): AvalonOpenRow =>
    id % 2 === 0
      ? { id: `money:${id}`, late: version > 0, item: { _tag: "money", invoices: version + 1 } }
      : {
          id: `task:W-${id}`,
          late: version === 2,
          item: {
            _tag: "task",
            key: `W-${id}`,
            title: `Invented ${version}`,
            dueAt: DateTime.makeUnsafe("2026-11-18T12:00:00.000Z"),
          },
        };
  const readOf = (
    rows: ReadonlyArray<{ id: number; version: number }>,
    waiting: number,
    asOf: string,
  ): AvalonOpenRead => {
    const seen = new Set<number>();
    const unique = rows.filter((row) => !seen.has(row.id) && seen.add(row.id));
    return {
      asOf: DateTime.makeUnsafe(asOf),
      counts: { needsYou: unique.length + waiting, waiting },
      rows: unique.map(rowOf),
    };
  };

  it.prop(
    "a read folded from the change equals the next read, and no change means nothing moved",
    [spec, spec, counts, counts],
    ([before, after, heldWaiting, nextWaiting]) => {
      const held = readOf(before, heldWaiting, "2026-11-18T09:00:00.000Z");
      const next = readOf(after, nextWaiting, "2026-11-18T09:15:00.000Z");
      const change = avalonOpenDiff(held, next);
      const folded = change === null ? held : avalonOpenApply(held, change);
      expect({ ...folded, asOf: next.asOf }).toEqual(next);
      if (change === null) expect({ ...held, asOf: next.asOf }).toEqual(next);
    },
  );
});
