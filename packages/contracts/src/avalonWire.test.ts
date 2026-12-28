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
import { AvalonRecordChange, AvalonRecordComment } from "./avalonWork.ts";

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
