import {
  AvalonChatError,
  type AvalonImportCheck,
  type AvalonImportFileInput,
  type AvalonImportUpload,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import {
  AVALON_IMPORT_NO_CHOICES,
  createAvalonImportFiles,
  avalonImportBase64,
  avalonImportChooseClient,
  avalonImportChooseStage,
  avalonImportClientOptions,
  avalonImportDecisions,
  avalonImportNeedsLook,
  avalonImportReady,
  avalonImportRemap,
} from "./avalonImport.ts";

// Invented clients only.
const initial: AvalonImportCheck = {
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

describe("avalonImport", () => {
  it("encodes a file's bytes as base64, padding included", () => {
    for (const text of ["", "a", "ab", "abc", "Invented Ambermill, Ørsta\n"]) {
      const bytes = new TextEncoder().encode(text);
      expect(avalonImportBase64(bytes)).toBe(Buffer.from(bytes).toString("base64"));
    }
  });

  it("is ready only once every Decide row and unknown stage has a choice, keyed as the host keys them", () => {
    const check = { ...initial, decide: [{ ...initial.decide[0]!, decision: "C-2" as const }] };
    expect(avalonImportNeedsLook(initial)).toBe(9);
    expect(avalonImportNeedsLook(check)).toBe(7);
    expect(avalonImportReady(check, AVALON_IMPORT_NO_CHOICES)).toBe(false);
    const client = avalonImportChooseClient(AVALON_IMPORT_NO_CHOICES, "r3", "C-2");
    expect(avalonImportReady(check, client)).toBe(false);
    const both = avalonImportChooseStage(client, "Negotiation", "deciding");
    expect(avalonImportReady(initial, both)).toBe(false);
    expect(avalonImportReady(check, both)).toBe(true);
    expect(avalonImportReady({ ...check, clientReview: undefined }, both)).toBe(false);
    expect(avalonImportReady(check, avalonImportChooseClient(both, "r3", "C-3"))).toBe(false);
    expect(avalonImportClientOptions(check.decide[0]!)[0]?.label).toContain("C-2");
    const mapping = { ...check.mapping, decimalMark: "," as const };
    expect(avalonImportReady(check, both, mapping)).toBe(false);
    expect(avalonImportReady({ ...check, mapping }, both, mapping)).toBe(true);
    expect(avalonImportRemap(mapping, { currency: "KWD" }).decimalMark).toBeUndefined();
    expect(
      avalonImportRemap(mapping, { index: 0, target: "deal.value" }).decimalMark,
    ).toBeUndefined();
    expect(avalonImportDecisions(both)).toEqual({
      clients: { r3: "C-2" },
      stages: { negotiation: "deciding" },
    });
    expect(avalonImportReady({ ...check, asks: { ...check.asks, currency: true } }, both)).toBe(
      false,
    );
    expect(avalonImportReady({ ...check, asks: { ...check.asks, decimalMark: true } }, both)).toBe(
      false,
    );
  });

  it("never submits New to an older host that would merge an exact match", () => {
    const email = initial.matches[0]!;
    const named = { ...email, by: "name" as const };
    const choices = avalonImportChooseClient(AVALON_IMPORT_NO_CHOICES, named.source, "new");
    const preview = { ...initial, matches: [named], decide: [], stages: [], ready: true };
    for (const match of [email, named]) {
      expect(avalonImportClientOptions(match).map((option) => option.id)).toEqual([
        match.key,
        "skip",
      ]);
    }
    expect(avalonImportReady(preview, choices)).toBe(false);
    const capable = { ...named, canCreate: true };
    expect(avalonImportReady({ ...preview, matches: [capable] }, choices)).toBe(false);
    const confirmed = { ...preview, matches: [{ ...capable, decision: "new" as const }] };
    expect(avalonImportReady(confirmed, choices)).toBe(true);
    expect(
      avalonImportReady(confirmed, avalonImportChooseClient(choices, named.source, "same")),
    ).toBe(false);
  });

  it("sends a file once, names it after, and sends it again by itself when the host lost it", async () => {
    const upload: AvalonImportUpload = { id: "held-0001", hash: "a".repeat(64) };
    const file = { name: "old-crm.csv", data: avalonImportBase64(new Uint8Array(2048)) };
    const sent: Array<"bytes" | "held"> = [];
    // A host that holds what it read, until it restarts; an older one never says it holds it.
    const host = { holds: true, has: false };
    const ask = async (input: AvalonImportFileInput) => {
      sent.push("data" in input ? "bytes" : "held");
      if ("data" in input) host.has = host.holds;
      else if (!host.has)
        return AsyncResult.failure<AvalonImportUpload | undefined, unknown>(
          Cause.fail(new AvalonChatError({ reason: "not_found", message: "Gone." })),
        );
      return AsyncResult.success<AvalonImportUpload | undefined, unknown>(
        host.holds ? upload : undefined,
      );
    };
    const send = createAvalonImportFiles();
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
    await send({ ...file, data: avalonImportBase64(new Uint8Array(16)) }, ask, (held) => held);
    host.holds = false;
    await check();
    await check();
    expect(sent).toEqual(["bytes", "bytes", "bytes"]);
  });
});
