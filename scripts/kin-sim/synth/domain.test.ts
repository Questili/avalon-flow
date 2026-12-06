import {
  KinChatHistoryResult,
  KinChatId,
  KinChatStreamEvent,
  KinOrgId,
  KinRecordDetail,
  KinWorkEvent,
  KinWorkListResult,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";
import { chatDomain, pressId } from "./chat-domain.ts";
import { unknownEnum } from "./contract-drift.ts";
import { synth } from "./index.ts";
import { currencies, moneyEdges } from "./profiles.ts";
import { recordDomain } from "./record-domain.ts";

const at = "2026-12-06T08:00:00.000Z";
const orgId = KinOrgId.make("sim-studio");
const decodeWork = Schema.decodeUnknownSync(Schema.toCodecJson(KinWorkListResult));
const decodeRecord = Schema.decodeUnknownSync(Schema.toCodecJson(KinRecordDetail));
const encodeEvent = Schema.encodeSync(Schema.toCodecJson(KinWorkEvent));
const decodeEvent = Schema.decodeUnknownSync(KinWorkEvent);
const encodeChatStream = Schema.encodeSync(Schema.toCodecJson(KinChatStreamEvent));
const decodeHistory = Schema.decodeSync(KinChatHistoryResult);
const encodeRecord = Schema.encodeSync(Schema.toCodecJson(KinRecordDetail));
const record = decodeRecord(synth("kin.work.get", { orgId }, "all-optional-missing"));

describe("domain related fixtures", () => {
  it("traverses 2,000 Work rows exactly once and emits the same keyed record in an upsert", () => {
    const fixture = recordDomain(record, { size: 2_000, asOf: at, namespace: "press" });
    const keys = new Set<string>();
    let cursor: string | undefined;
    for (let i = 0; i < 20; i++) {
      const page = fixture.list({ ...(cursor === undefined ? {} : { cursor }), limit: 100 });
      expect(page.records).toHaveLength(100);
      expect(page.total).toBe(2_000);
      expect(page.asOf).toBe(at);
      for (const row of page.records) {
        keys.add(row.key);
        expect(fixture.get(row.key)).toEqual(fixture.get(row.recordId));
        expect(fixture.get(row.key)).toMatchObject(row);
      }
      cursor = page.nextCursor ?? undefined;
    }
    expect(cursor).toBeUndefined();
    expect(keys.size).toBe(2_000);
    const row = fixture.list({ limit: 1 }).records[0]!;
    const event = decodeEvent(encodeEvent(fixture.upsert(row.key)));
    expect(event._tag).toBe("upsert");
    if (event._tag === "upsert")
      expect(event.record).toMatchObject({
        key: row.key,
        recordId: row.recordId,
        title: row.title,
      });
    expect(() => fixture.list({ cursor: "sim:another:100", limit: 100 })).toThrow(
      "Invalid record fixture page token",
    );
  });

  it("joins the chat head, detail and stream to the same 2,000 ordered records", () => {
    const fixture = chatDomain(
      {
        orgId,
        chatId: KinChatId.make("sim-ledger"),
        kind: "team_group",
        title: "Press ledger",
        teamId: null,
        lastSeq: 0,
        lastMessageAt: null,
        createdAt: at,
        archivedAt: null,
        members: [],
        lastMessage: null,
        unread: 0,
      },
      { _tag: "system" },
      2_000,
    );
    encodeChatStream(fixture.stream);
    expect(fixture.head.lastMessage).toEqual(fixture.stream.messages.at(-1));
    const seen = fixture.stream.messages.map((item) => item.messageId);
    let cursor = fixture.stream.messages[0]!.seq;
    for (let i = 0; i < 39; i++) {
      const page = decodeHistory(fixture.history(cursor, 50));
      expect(page.messages).toHaveLength(50);
      expect(page.hasMore).toBe(i !== 38);
      for (const item of page.messages) expect(item).toEqual(fixture.row(item.seq));
      seen.unshift(...page.messages.map((item) => item.messageId));
      cursor = page.messages[0]!.seq;
    }
    expect(seen).toEqual(Array.from({ length: 2_000 }, (_, idx) => pressId(idx + 1)));
    expect(() => fixture.history(2, 101)).toThrow("Invalid chat history");
  });

  it.each(Object.entries(moneyEdges))(
    "uses signed minor units and four real currencies for %s",
    (profile, minor) => {
      const result = decodeWork(synth("kin.work.list", { orgId }, profile));
      expect(result.records.map(({ amount }) => amount?.currency)).toEqual([
        "INR",
        "USD",
        "EUR",
        "AED",
      ]);
      expect(result.records.map(({ amount }) => amount?.minor)).toEqual(
        currencies.map(() => minor),
      );
    },
  );

  it("uses true optional absence and distinct Unicode and clock boundary profiles", () => {
    const missing = synth("kin.work.get", { orgId }, "all-optional-missing");
    expect(missing).not.toHaveProperty("amount");
    expect(missing).not.toHaveProperty("can");
    expect(missing).toHaveProperty("dueAt");
    const name = (profile: string) => decodeRecord(synth("kin.work.get", { orgId }, profile)).title;
    expect(name("bidi")).toMatch(/\p{Script=Arabic}.*\u2067.*\p{Script=Hebrew}.*\u2069/u);
    expect(name("cjk")).toMatch(/\p{Script=Han}/u);
    expect(name("zero-width")).toContain("e\u0301\u200b");
    const dates = (profile: string) =>
      decodeWork(synth("kin.work.list", { orgId }, profile)).records;
    expect(dates("past-due")[0]?.dueAt).toBe("2026-11-03T08:00:00.000Z");
    expect(dates("far-future")[0]?.dueAt).toBe("2099-12-31T23:59:00.000Z");
    expect(
      dates("midnight")
        .slice(0, 2)
        .map(({ dueAt }) => dueAt),
    ).toEqual(["2026-10-31T06:59:59.999Z", "2026-10-31T07:00:00.000Z"]);
    expect(
      dates("dst-fold")
        .slice(0, 2)
        .map(({ dueAt }) => dueAt),
    ).toEqual(["2026-11-01T08:30:00.000Z", "2026-11-01T09:30:00.000Z"]);
  });

  it("keeps unknown enum members explicitly off-schema and leaves the valid fixture unchanged", () => {
    const good = encodeRecord(record);
    const invalid = unknownEnum(good, ["state"], [record.state]);
    expect(decodeRecord(good)).toEqual(record);
    expect(() => decodeRecord(invalid)).toThrow();
    expect(() => unknownEnum(good, ["missing"], [record.state])).toThrow("path is missing");
    expect(() => unknownEnum(good, ["state"], [record.state], record.state)).toThrow(
      "unknown literal",
    );
  });
});
