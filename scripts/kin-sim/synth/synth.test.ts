import {
  KinOrgId,
  KinPeopleListResult,
  KinRecordDetail,
  kinRestoreWorkList,
  KinWorkListResult,
  WsRpcGroup,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as AST from "effect/SchemaAST";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcSchema from "effect/rpc/RpcSchema";
import { describe, expect, it } from "vite-plus/test";

import { profiles, synth, synthItems } from "./index.ts";

function roundTrip(schema: Schema.Top, value: unknown) {
  const codec = Schema.toCodecJson(schema as Schema.Codec<unknown>);
  const wire: unknown = JSON.parse(JSON.stringify(value));
  expect(() => Schema.decodeUnknownSync(codec)(wire)).not.toThrow();
}

function unionMembers(ast: AST.AST): ReadonlyArray<AST.AST> {
  if (ast._tag === "Never") return [];
  if (ast._tag === "Union") return ast.types.flatMap(unionMembers);
  return [ast];
}

const matrix = Array.from(WsRpcGroup.requests.values(), (rpc) =>
  profiles.map((profile) => ({ rpc, method: rpc._tag, profile })),
).flat();

describe("RPC contracts", () => {
  it.each(matrix)("$method / $profile", ({ rpc, method, profile }) => {
    const exit = Rpc.exitSchema(rpc);
    const stream = rpc.successSchema;
    if (profile === "each-error") {
      const members = [...new Set(unionMembers(exit.error.ast))];
      expect(members.length).toBeGreaterThan(0);
      for (const [errorIndex, member] of members.entries()) {
        const value = synth(method, {}, profile, { errorIndex });
        roundTrip(Schema.make<Schema.Codec<unknown>>(member), value);
        roundTrip(exit.error, value);
      }
      if (RpcSchema.isStreamSchema(stream)) expect(synthItems(method, {}, profile)).toEqual([]);
      return;
    }
    roundTrip(exit.value, synth(method, {}, profile));
    if (RpcSchema.isStreamSchema(stream)) {
      const items = synthItems(method, {}, profile);
      if (profile === "empty") expect(items).toEqual([]);
      else {
        expect(items.length).toBeGreaterThan(0);
        const chunk = Schema.Array(stream.success);
        roundTrip(chunk, items);
      }
    }
  });
});

describe("profile behavior", () => {
  const people = Schema.decodeUnknownSync(Schema.toCodecJson(KinPeopleListResult));
  const work = Schema.decodeUnknownSync(Schema.toCodecJson(KinWorkListResult));
  const record = Schema.decodeUnknownSync(Schema.toCodecJson(KinRecordDetail));
  const payload = { orgId: "sim-company" };

  it.each([
    ["empty", 0],
    ["one", 1],
    ["typical", 3],
    ["many", 50],
    ["huge", 2_000],
  ])("sizes the Work list for %s", (profile, size) => {
    const value = work(synth("kin.work.list", payload, profile));
    expect(value.records).toHaveLength(size);
    expect(value.total).toBe(size);
    expect(new Set(value.records.map(({ recordId }) => recordId)).size).toBe(size);
    if (profile === "empty") expect(value).not.toHaveProperty("rows");
  });

  it("returns the same task by record id and key with a seeded compact list", () => {
    const seed = { seed: "release-brief" };
    const request = { ...payload, acceptCompactRows: true };
    const value = synth("kin.work.list", request, "typical", seed);
    expect(synth("kin.work.list", request, "typical", seed)).toEqual(value);
    expect(synth("kin.work.list", request, "typical", { seed: "other-company" })).not.toEqual(
      value,
    );
    const page = work(value);
    expect(page.records).toEqual([]);
    const rows = kinRestoreWorkList(page, KinOrgId.make(payload.orgId)).records;
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      const byId = record(
        synth("kin.work.get", { ...payload, recordId: row.recordId }, "typical", seed),
      );
      const byKey = record(synth("kin.work.get", { ...payload, key: row.key }, "typical", seed));
      expect(byId).toEqual(byKey);
      expect(byId).toMatchObject(row);
    }
  });

  it("generates long, bidirectional and emoji content in display fields", () => {
    const display = (profile: string) =>
      people(synth("kin.people.list", payload, profile)).people.map(
        ({ displayName }) => displayName,
      );
    expect(display("long-text")[0]).toHaveLength(80);
    expect(display("rtl").some((name) => /\p{Script=Arabic}/u.test(name))).toBe(true);
    expect(display("rtl").some((name) => /\p{Script=Hebrew}/u.test(name))).toBe(true);
    expect(display("emoji")[0]).toContain("👩🏽‍💻");

    const value = record(synth("kin.work.get", payload, "long-text"));
    expect(value.notes).toHaveLength(4_000);
    expect(value.notes).toMatch(/https:\/\/example\.test\/briefs\/\w{120}/);
  });

  it("gives optional money a region-neutral amount and hits timestamp and integer edges", () => {
    const value = record(synth("kin.work.get", payload, "all-optional-present"));
    expect(value.amount).toEqual({ minor: 125_000, currency: "XXX" });
    expect(value.urgent).toBe(true);
    const edge = record(synth("kin.work.get", payload, "boundaries"));
    expect(edge.createdAt).toBe("0000-01-01T00:00:00.000Z");
    expect(edge.updatedAt).toBe("9999-12-31T23:59:59.999Z");
    expect(edge.rev).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("wraps the error index and generates a deterministic stream", () => {
    const method = "kin.work.subscribe";
    const first = synth(method, payload, "each-error");
    expect(synth(method, payload, "each-error", { errorIndex: 1 })).not.toEqual(first);
    expect(synth(method, payload, "each-error", { errorIndex: 2 })).toEqual(first);
    const items = synthItems(method, payload, "typical");
    expect(items).toHaveLength(3);
    expect(synthItems(method, payload, "typical")).toEqual(items);
    expect(synthItems(method, payload, "huge")).toHaveLength(2_000);
  });
});
