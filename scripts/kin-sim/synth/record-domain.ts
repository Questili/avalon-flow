import {
  KinWorkListInput,
  KinListId,
  KinRecordId,
  KinRecordKey,
  kinCompactRecord,
  kinCompactWorkList,
  type KinRecordDetail,
  type KinWorkEvent,
  type KinWorkListResult,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

const validLimit = Schema.is(KinWorkListInput.fields.limit);

export function recordDomain(
  seed: KinRecordDetail,
  options: {
    readonly size: number;
    readonly namespace: string;
    readonly asOf: string;
    readonly fields?: (
      seq: number,
    ) => Partial<
      Pick<KinRecordDetail, "title" | "notes" | "dueAt" | "dueAllDay" | "late" | "amount">
    >;
  },
) {
  const { size, namespace, asOf, fields } = options;
  if (
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > 10_000 ||
    !/^[a-z][a-z0-9-]{1,40}$/.test(namespace)
  )
    throw new Error("Invalid record fixture size or namespace");
  const keyPrefix = /^([A-Z]+)-\d+$/.exec(seed.key)?.[1] ?? "W";
  const details = Array.from({ length: size }, (_, idx): KinRecordDetail => ({
    ...seed,
    key: KinRecordKey.make(`${keyPrefix}-${idx + 100_001}`),
    recordId: KinRecordId.make(`sim-${namespace}-${idx + 1}`),
    title: `Press proof task ${String(idx + 1).padStart(4, "0")}`,
    ...fields?.(idx + 1),
  }));
  const byKey = new Map(details.map((detail) => [detail.key, detail]));
  const byId = new Map(details.map((detail) => [detail.recordId, detail]));
  const rows = details.map((record) => {
    const { notes: _notes, changes: _changes, links: _links, ...row } = record;
    return row;
  });
  const cursorOf = (offset: number) => `sim:${namespace}:${offset}`;
  const cursors = new Map(rows.map((_, index) => [cursorOf(index), index]));
  function list({
    cursor,
    limit,
    compact,
  }: {
    readonly cursor?: string;
    readonly limit: number;
    readonly compact?: boolean;
  }): KinWorkListResult {
    const offset = cursor === undefined ? 0 : cursors.get(cursor);
    if (offset === undefined || !validLimit(limit))
      throw new Error("Invalid record fixture cursor or page size");
    const page = rows.slice(offset, offset + limit);
    const result = {
      records: page,
      seq: size,
      asOf,
      total: size,
      nextCursor: offset + limit < size ? cursorOf(offset + limit) : null,
    };
    return compact ? kinCompactWorkList(result) : result;
  }
  function upsert(key: KinRecordKey): KinWorkEvent {
    const record = byKey.get(key);
    if (!record) throw new Error(`Unknown record fixture key ${key}`);
    return {
      _tag: "upsert",
      seq: size + 1,
      list: record.list ?? KinListId.make("work"),
      record: kinCompactRecord(record),
    };
  }
  return {
    list,
    get: (key: KinRecordKey | KinRecordId) =>
      byKey.get(key as KinRecordKey) ?? byId.get(key as KinRecordId),
    upsert,
  };
}
