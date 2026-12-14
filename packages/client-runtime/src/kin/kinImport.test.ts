import {
  KinChatError,
  type KinImportCheck,
  type KinImportFileInput,
  type KinImportUpload,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import {
  KIN_IMPORT_NO_CHOICES,
  createKinImportFiles,
  kinImportBase64,
  kinImportChooseClient,
  kinImportChooseStage,
  kinImportClientOptions,
  kinImportDecisions,
  kinImportNeedsLook,
  kinImportReady,
  kinImportRemap,
} from "./kinImport.ts";

// Invented clients only.
const initial: KinImportCheck = {
  batch: "fabc",
  clientReview: "a".repeat(64),
  rows: 4,
  columns: [],
  mapping: { columns: [] },
  asks: { currency: false, dateFormat: false, dateExamples: [] },
  checked: true,
  will: { prospects: 1, clients: 0, contacts: 0, deals: 1 },
  matched: 1,
  matches: [
    {
      source: "r2",
      name: "Invented Kestrel Freight Ltd",
      key: "C-1",
      existing: "Invented Kestrel Freight",
      by: "email",
      detail: "contact email lars@kestrel.example",
      decision: "same",
      kept: [],
    },
  ],
  decide: [
    {
      source: "r3",
      name: "Invented Lumen Grove (Oslo)",
      rows: 2,
      candidates: [{ key: "C-2", name: "Invented Lumen Grove" }],
      decision: null,
    },
  ],
  stages: [{ value: "Negotiation", rows: 3, decision: null }],
  companyStages: [{ id: "deciding", name: "Deciding" }],
  homeCurrency: "EUR",
  ownersUnknown: 4,
  leftOut: [],
  more: 0,
  notImported: [],
  ready: false,
};

describe("kinImport", () => {
  it("encodes a file's bytes as base64, padding included", () => {
    for (const text of ["", "a", "ab", "abc", "Invented Ambermill, Ørsta\n"]) {
      const bytes = new TextEncoder().encode(text);
      expect(kinImportBase64(bytes)).toBe(Buffer.from(bytes).toString("base64"));
    }
  });

  it("is ready only once every Decide row and unknown stage has a choice, keyed as the host keys them", () => {
    const check = { ...initial, decide: [{ ...initial.decide[0]!, decision: "C-2" as const }] };
    expect(kinImportNeedsLook(initial)).toBe(9);
    expect(kinImportNeedsLook(check)).toBe(7);
    expect(kinImportReady(check, KIN_IMPORT_NO_CHOICES)).toBe(false);
    const client = kinImportChooseClient(KIN_IMPORT_NO_CHOICES, "r3", "C-2");
    expect(kinImportReady(check, client)).toBe(false);
    const both = kinImportChooseStage(client, "Negotiation", "deciding");
    expect(kinImportReady(initial, both)).toBe(false);
    expect(kinImportReady(check, both)).toBe(true);
    expect(kinImportReady({ ...check, clientReview: undefined }, both)).toBe(false);
    expect(kinImportReady(check, kinImportChooseClient(both, "r3", "C-3"))).toBe(false);
    expect(kinImportClientOptions(check.decide[0]!)[0]?.label).toContain("C-2");
    const mapping = { ...check.mapping, decimalMark: "," as const };
    expect(kinImportReady(check, both, mapping)).toBe(false);
    expect(kinImportReady({ ...check, mapping }, both, mapping)).toBe(true);
    expect(kinImportRemap(mapping, { currency: "KWD" }).decimalMark).toBeUndefined();
    expect(kinImportRemap(mapping, { index: 0, target: "deal.value" }).decimalMark).toBeUndefined();
    expect(kinImportDecisions(both)).toEqual({
      clients: { r3: "C-2" },
      stages: { negotiation: "deciding" },
    });
    expect(kinImportReady({ ...check, asks: { ...check.asks, currency: true } }, both)).toBe(false);
    expect(kinImportReady({ ...check, asks: { ...check.asks, decimalMark: true } }, both)).toBe(
      false,
    );
  });

  it("never submits New to an older host that would merge an exact match", () => {
    const email = initial.matches[0]!;
    const named = { ...email, by: "name" as const };
    const choices = kinImportChooseClient(KIN_IMPORT_NO_CHOICES, named.source, "new");
    const preview = { ...initial, matches: [named], decide: [], stages: [], ready: true };
    for (const match of [email, named]) {
      expect(kinImportClientOptions(match).map((option) => option.id)).toEqual([match.key, "skip"]);
    }
    expect(kinImportReady(preview, choices)).toBe(false);
    const capable = { ...named, canCreate: true };
    expect(kinImportReady({ ...preview, matches: [capable] }, choices)).toBe(false);
    const confirmed = { ...preview, matches: [{ ...capable, decision: "new" as const }] };
    expect(kinImportReady(confirmed, choices)).toBe(true);
    expect(kinImportReady(confirmed, kinImportChooseClient(choices, named.source, "same"))).toBe(
      false,
    );
  });

  it("sends a file once, names it after, and sends it again by itself when the host lost it", async () => {
    const upload: KinImportUpload = { id: "held-0001", hash: "a".repeat(64) };
    const file = { name: "old-crm.csv", data: kinImportBase64(new Uint8Array(2048)) };
    const sent: Array<"bytes" | "held"> = [];
    // A host that holds what it read, until it restarts; an older one never says it holds it.
    const host = { holds: true, has: false };
    const ask = async (input: KinImportFileInput) => {
      sent.push("data" in input ? "bytes" : "held");
      if ("data" in input) host.has = host.holds;
      else if (!host.has)
        return AsyncResult.failure<KinImportUpload | undefined, unknown>(
          Cause.fail(new KinChatError({ reason: "not_found", message: "Gone." })),
        );
      return AsyncResult.success<KinImportUpload | undefined, unknown>(
        host.holds ? upload : undefined,
      );
    };
    const send = createKinImportFiles();
    const check = () => send(file, ask, (held) => held);
    // First read, three mapping changes and the import: the bytes go once.
    for (let index = 0; index < 4; index += 1) await check();
    await send(file, ask, () => null);
    expect(sent).toEqual(["bytes", "held", "held", "held", "held"]);

    // The import let it go; a restart loses it too: either way it goes whole again, unseen.
    sent.length = 0;
    await check();
    await check();
    host.has = false;
    const again = await check();
    expect(AsyncResult.isSuccess(again)).toBe(true);
    expect(sent).toEqual(["bytes", "held", "held", "bytes"]);

    // Another file is sent whole; an older host gets the file every time.
    sent.length = 0;
    await send({ ...file, data: kinImportBase64(new Uint8Array(16)) }, ask, (held) => held);
    host.holds = false;
    await check();
    await check();
    expect(sent).toEqual(["bytes", "bytes", "bytes"]);
  });
});
