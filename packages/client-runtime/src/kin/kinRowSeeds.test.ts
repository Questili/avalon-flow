import {
  EnvironmentId,
  KinChatError,
  KinFileId,
  KinOrgId,
  KinPersonId,
  KinRecordId,
  KinRecordKey,
  type KinChatTaskRef,
  type KinDealRow,
  type KinDocDetail,
  type KinFileItem,
  type KinPartyRow,
  type KinRecord,
  type KinRecordDetail,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import { kinDocState } from "./kinDocs.ts";
import {
  createKinRowSeedIndex,
  kinDocSeedFromFile,
  type KinDocSeed,
  type KinWorkSeed,
} from "./kinRowSeeds.ts";
import { kinWorkItemState } from "./kinWork.ts";
import { kinWorkReadState } from "./kinWorkForms.ts";

const env1 = EnvironmentId.make("env-1");
const env2 = EnvironmentId.make("env-2");
const org1 = KinOrgId.make("org-1");
const org2 = KinOrgId.make("org-2");

const workKey = (n: number) => KinRecordKey.make(`W-${n}`);
const partyKey = (n: number) => KinRecordKey.make(`C-${n}`);
const dealKey = (n: number) => KinRecordKey.make(`DL-${n}`);
const docKey = (n: number) => KinRecordKey.make(`D-${n}`);
const fileId = (n: number) => KinFileId.make(`F-${n}`);

const sampleRecord = (n: number, title = `Task ${n}`): KinRecord =>
  ({
    recordId: KinRecordId.make(`rec-${n}`),
    orgId: org1,
    key: workKey(n),
    title,
    state: "open",
    owner: { _tag: "person", personId: KinPersonId.make("p-1") },
    updatedAt: "2026-01-01T00:00:00Z",
    rev: 1,
  }) as unknown as KinRecord;

const sampleTaskRef = (n: number, title = `Ref ${n}`): KinChatTaskRef =>
  ({
    key: workKey(n),
    title,
    state: "open",
    dueAt: null,
    dueAllDay: false,
    late: false,
    urgent: false,
    waiting: false,
    waitingOn: null,
  }) as unknown as KinChatTaskRef;

const sampleParty = (n: number, name = `Client ${n}`): KinPartyRow =>
  ({
    recordId: KinRecordId.make(`party-${n}`),
    key: partyKey(n),
    name,
    kind: "client",
    weOwe: 0,
    theyOwe: 0,
    late: 0,
    overdue: 0,
    rev: 1,
  }) as unknown as KinPartyRow;

const sampleDeal = (n: number, title = `Deal ${n}`): KinDealRow =>
  ({
    recordId: KinRecordId.make(`deal-${n}`),
    key: dealKey(n),
    title,
    party: {
      recordId: KinRecordId.make(`party-${n}`),
      key: partyKey(n),
      title: `Client ${n}`,
    },
    stage: "qualified",
    state: "open",
    owner: { _tag: "person", personId: KinPersonId.make("p-1") },
    updatedAt: "2026-01-01T00:00:00Z",
    rev: 1,
  }) as unknown as KinDealRow;

const sampleFile = (n: number, opts?: { readonly docKey?: KinRecordKey }): KinFileItem => ({
  id: fileId(n),
  kind: "file",
  name: `File ${n}`,
  parentId: null,
  changedAt: "2026-01-01T00:00:00Z",
  changedBy: { _tag: "person", personId: KinPersonId.make("p-1") },
  audience: "team",
  ...(opts?.docKey ? { doc: { key: opts.docKey } } : {}),
});

const sampleDocSeed = (n: number): KinDocSeed => ({
  key: docKey(n),
  title: `Doc ${n}`,
  updatedAt: "2026-01-01T00:00:00Z",
});

const failedResult = <A>(error: unknown): AsyncResult.AsyncResult<A, unknown> =>
  AsyncResult.failure(Cause.fail(error));

describe("createKinRowSeedIndex", () => {
  it("never stores or returns seeds when viewer is null or empty", () => {
    const index = createKinRowSeedIndex();
    const record: KinWorkSeed = { kind: "record", record: sampleRecord(1) };

    index.put({ environmentId: env1, orgId: org1, viewer: null }, "work", workKey(1), record);
    index.put({ environmentId: env1, orgId: org1, viewer: "" }, "work", workKey(1), record);

    expect(index.size()).toBe(0);
    expect(
      index.get({ environmentId: env1, orgId: org1, viewer: null }, "work", workKey(1)),
    ).toBeNull();
    expect(
      index.get({ environmentId: env1, orgId: org1, viewer: "p-1" }, "work", workKey(1)),
    ).toBeNull();
  });

  it("isolates seeds by viewer and clears prior viewer seeds on switch or sign-out", () => {
    const index = createKinRowSeedIndex();
    const seed: KinWorkSeed = { kind: "record", record: sampleRecord(1, "Secret task") };

    index.put(
      { environmentId: env1, orgId: org1, viewer: "p-alice", sessionGen: 1 },
      "work",
      workKey(1),
      seed,
    );
    expect(
      index.get(
        { environmentId: env1, orgId: org1, viewer: "p-alice", sessionGen: 1 },
        "work",
        workKey(1),
      ),
    ).toEqual(seed);

    // Switching to another viewer must never return Alice's seed and must clear env1.
    expect(
      index.get(
        { environmentId: env1, orgId: org1, viewer: "p-bob", sessionGen: 1 },
        "work",
        workKey(1),
      ),
    ).toBeNull();
    expect(index.size()).toBe(0);

    // Even switching back to Alice finds nothing until fresh rows arrive.
    expect(
      index.get(
        { environmentId: env1, orgId: org1, viewer: "p-alice", sessionGen: 1 },
        "work",
        workKey(1),
      ),
    ).toBeNull();

    // Signing out (viewer -> null) clears stored entries for that environment.
    index.put(
      { environmentId: env1, orgId: org1, viewer: "p-bob", sessionGen: 1 },
      "client",
      partyKey(1),
      sampleParty(1),
    );
    expect(index.size("client")).toBe(1);
    index.syncEnvironment(env1, null, 1);
    expect(index.size("client")).toBe(0);
  });

  it("clears environment seeds on session generation change without affecting other environments", () => {
    const index = createKinRowSeedIndex();
    index.put(
      { environmentId: env1, orgId: org1, viewer: "p-1", sessionGen: 1 },
      "deal",
      dealKey(1),
      sampleDeal(1),
    );
    index.put(
      { environmentId: env2, orgId: org1, viewer: "p-1", sessionGen: 1 },
      "deal",
      dealKey(2),
      sampleDeal(2),
    );

    expect(
      index.get(
        { environmentId: env1, orgId: org1, viewer: "p-1", sessionGen: 2 },
        "deal",
        dealKey(1),
      ),
    ).toBeNull();
    expect(
      index.get(
        { environmentId: env2, orgId: org1, viewer: "p-1", sessionGen: 1 },
        "deal",
        dealKey(2),
      )?.title,
    ).toBe("Deal 2");
  });

  it("enforces per-kind LRU cap and refreshes recency on get", () => {
    const index = createKinRowSeedIndex({ capPerKind: 2 });
    const scope = { environmentId: env1, orgId: org1, viewer: "p-1", sessionGen: 1 };

    index.put(scope, "client", partyKey(1), sampleParty(1));
    index.put(scope, "client", partyKey(2), sampleParty(2));
    // Touch C-1 so C-2 becomes least-recently-used.
    expect(index.get(scope, "client", partyKey(1))?.name).toBe("Client 1");
    index.put(scope, "client", partyKey(3), sampleParty(3));

    expect(index.size("client")).toBe(2);
    expect(index.get(scope, "client", partyKey(1))?.name).toBe("Client 1");
    expect(index.get(scope, "client", partyKey(2))).toBeNull();
    expect(index.get(scope, "client", partyKey(3))?.name).toBe("Client 3");

    // Other kinds have independent caps.
    index.put(scope, "file", fileId(1), sampleFile(1));
    expect(index.size("file")).toBe(1);
    expect(index.size("client")).toBe(2);
  });

  it("preserves full work record over lighter taskRef and supports evict and clearOrg", () => {
    const index = createKinRowSeedIndex();
    const scope1 = { environmentId: env1, orgId: org1, viewer: "p-1", sessionGen: 1 };
    const scope2 = { environmentId: env1, orgId: org2, viewer: "p-1", sessionGen: 1 };

    index.put(scope1, "work", workKey(1), { kind: "taskRef", task: sampleTaskRef(1, "From chat") });
    expect(index.get(scope1, "work", workKey(1))?.kind).toBe("taskRef");

    // Upgrading taskRef -> record succeeds.
    index.put(scope1, "work", workKey(1), { kind: "record", record: sampleRecord(1, "Full row") });
    expect(index.get(scope1, "work", workKey(1))?.kind).toBe("record");

    // Downgrading record -> taskRef is ignored.
    index.put(scope1, "work", workKey(1), { kind: "taskRef", task: sampleTaskRef(1, "Stale ref") });
    const kept = index.get(scope1, "work", workKey(1));
    expect(kept?.kind).toBe("record");

    index.put(scope2, "work", workKey(1), { kind: "record", record: sampleRecord(1, "Org 2") });
    index.evict({ environmentId: env1, orgId: org1 }, "any", workKey(1));
    expect(index.get(scope1, "work", workKey(1))).toBeNull();
    expect(index.get(scope2, "work", workKey(1))?.kind).toBe("record");

    index.clearOrg(env1, org2);
    expect(index.get(scope2, "work", workKey(1))).toBeNull();
  });

  it("extracts doc seed from file items only when doc metadata is present", () => {
    expect(kinDocSeedFromFile(sampleFile(1))).toBeNull();
    const docFile = sampleFile(2, { docKey: docKey(9) });
    expect(kinDocSeedFromFile(docFile)).toEqual({
      key: docKey(9),
      title: "File 2",
      updatedAt: "2026-01-01T00:00:00Z",
      sensitive: false,
    });
  });
});

describe("read-state helpers with row seeds", () => {
  it("kinWorkReadState returns seeding while loading and never leaks seed on gone/refused/failed", () => {
    const seed = sampleParty(1, "Acme Co");

    expect(kinWorkReadState(AsyncResult.initial(), seed)).toEqual({ _tag: "seeding", seed });
    expect(kinWorkReadState(AsyncResult.initial(), null)).toEqual({ _tag: "loading" });

    const gone = failedResult(new KinChatError({ reason: "not_found", message: "gone" }));
    expect(kinWorkReadState(gone, seed)).toEqual({ _tag: "gone" });

    const refused = failedResult(new KinChatError({ reason: "not_allowed", message: "no" }));
    expect(kinWorkReadState(refused, seed)).toEqual({ _tag: "refused" });

    const failed = failedResult(new Error("offline"));
    expect(kinWorkReadState(failed, seed)._tag).toBe("failed");

    expect(kinWorkReadState(AsyncResult.success({ ok: true }), seed)).toEqual({
      _tag: "ready",
      value: { ok: true },
      stale: false,
    });
  });

  it("kinWorkItemState returns seeding while loading and never leaks seed on gone/failed", () => {
    const seed: KinWorkSeed = { kind: "record", record: sampleRecord(4, "Ship seeds") };

    expect(kinWorkItemState(AsyncResult.initial(), null, seed)).toEqual({ _tag: "seeding", seed });
    expect(kinWorkItemState(AsyncResult.initial(), null, null)).toEqual({ _tag: "loading" });

    const gone = failedResult<KinRecordDetail>(
      new KinChatError({ reason: "not_found", message: "gone" }),
    );
    expect(kinWorkItemState(gone, null, seed)).toEqual({ _tag: "gone" });

    const refused = failedResult<KinRecordDetail>(
      new KinChatError({ reason: "not_allowed", message: "forbidden" }),
    );
    expect(kinWorkItemState(refused, null, seed)).toEqual({ _tag: "gone" });

    const failed = failedResult<KinRecordDetail>(new Error("timeout"));
    expect(kinWorkItemState(failed, null, seed)._tag).toBe("failed");

    const detail = {
      ...sampleRecord(4, "Ship seeds"),
      changes: [],
      links: [],
    } as unknown as KinRecordDetail;
    expect(kinWorkItemState(AsyncResult.success(detail), null, seed)).toEqual({
      _tag: "ready",
      item: detail,
    });
  });

  it("kinDocState returns seeding while loading and never leaks seed on gone/refused/private/failed", () => {
    const seed = sampleDocSeed(5);

    expect(kinDocState(AsyncResult.initial(), seed)).toEqual({ _tag: "seeding", seed });
    expect(kinDocState(AsyncResult.initial(), null)).toEqual({ _tag: "loading" });

    const gone = failedResult<KinDocDetail>(
      new KinChatError({ reason: "not_found", message: "gone" }),
    );
    expect(kinDocState(gone, seed)).toEqual({ _tag: "gone" });

    const refused = failedResult<KinDocDetail>(
      new KinChatError({ reason: "not_allowed", message: "forbidden" }),
    );
    expect(kinDocState(refused, seed)).toEqual({ _tag: "refused" });

    const privateNow = failedResult<KinDocDetail>(
      new KinChatError({
        reason: "not_allowed",
        message: "private",
        privateNow: { by: "Maya" },
      }),
    );
    expect(kinDocState(privateNow, seed)).toEqual({ _tag: "private", by: "Maya" });

    const failed = failedResult<KinDocDetail>(new Error("network"));
    expect(kinDocState(failed, seed)._tag).toBe("failed");

    const detail = { key: docKey(5), title: "Doc 5" } as unknown as KinDocDetail;
    expect(kinDocState(AsyncResult.success(detail), seed)).toEqual({
      _tag: "ready",
      value: detail,
      stale: false,
    });
  });
});
