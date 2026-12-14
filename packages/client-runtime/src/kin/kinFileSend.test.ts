import { KinPersonId, type KinFileItem } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  KIN_FILE_SEND_MAX_BYTES,
  kinFileSendable,
  kinFileSendToChat,
  type KinFileSendRead,
} from "./kinFileSend.ts";

const item = (patch: Partial<KinFileItem> = {}): KinFileItem => ({
  id: "F-2",
  kind: "file",
  name: "Harbourline brief.docx",
  parentId: "F-1",
  audience: "team",
  bytes: 2048,
  mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  changedAt: "2026-12-05T14:02:00.000Z",
  changedBy: { _tag: "person", personId: KinPersonId.make("p-maya") },
  ...patch,
});

const bytes = new Uint8Array([80, 75, 3, 4]);

function harness(read: KinFileSendRead<Uint8Array> | null = null) {
  const reads: number[] = [];
  const staged: Array<Extract<KinFileSendRead<Uint8Array>, { _tag: "read" }>> = [];
  return {
    reads,
    staged,
    read: async () => {
      reads.push(1);
      return (
        read ?? {
          _tag: "read" as const,
          name: "Harbourline brief.docx",
          mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          bytes: bytes.byteLength,
          body: bytes,
        }
      );
    },
    stage: (file: Extract<KinFileSendRead<Uint8Array>, { _tag: "read" }>) => {
      staged.push(file);
    },
  };
}

describe("kinFileSendToChat", () => {
  it("stages one copy with the file's name and bytes, and nothing else", async () => {
    const run = harness();
    const outcome = await kinFileSendToChat({
      item: item(),
      chat: "Rhea",
      confirmed: false,
      read: run.read,
      stage: run.stage,
    });
    expect(outcome).toEqual({ _tag: "staged" });
    expect(run.staged).toHaveLength(1);
    expect(run.staged[0]?.name).toBe("Harbourline brief.docx");
    expect(run.staged[0]?.body).toBe(bytes);
  });

  it("asks first for an owners-only file, and stages nothing until the person says yes", async () => {
    const run = harness();
    const asked = await kinFileSendToChat({
      item: item({ audience: "owners", narrower: true }),
      chat: "Harbourline project",
      confirmed: false,
      read: run.read,
      stage: run.stage,
    });
    expect(asked).toEqual({
      _tag: "confirm",
      line: "Only owners can open this file. Sending it gives the people in Harbourline project a copy.",
    });
    expect(run.reads).toHaveLength(0);
    expect(run.staged).toHaveLength(0);

    const yes = await kinFileSendToChat({
      item: item({ audience: "owners", narrower: true }),
      chat: "Harbourline project",
      confirmed: true,
      read: run.read,
      stage: run.stage,
    });
    expect(yes).toEqual({ _tag: "staged" });
    expect(run.staged).toHaveLength(1);
  });

  it("says plainly when a chat can't take it, before reading anything", async () => {
    const run = harness();
    const outcome = await kinFileSendToChat({
      item: item({ name: "Site walk.mov", bytes: KIN_FILE_SEND_MAX_BYTES + 1 }),
      chat: "Rhea",
      confirmed: true,
      read: run.read,
      stage: run.stage,
    });
    expect(outcome).toEqual({
      _tag: "refused",
      message: "Site walk.mov is larger than 50 MB, the most a chat takes, so it wasn't added.",
    });
    expect(run.reads).toHaveLength(0);
    expect(run.staged).toHaveLength(0);
  });

  it("stages nothing when the bytes read are now too large", async () => {
    const run = harness({
      _tag: "read",
      name: "Brief.docx",
      mimeType: "application/octet-stream",
      bytes: KIN_FILE_SEND_MAX_BYTES + 1,
      body: bytes,
    });
    const outcome = await kinFileSendToChat({
      item: item(),
      chat: "Rhea",
      confirmed: false,
      read: run.read,
      stage: run.stage,
    });
    expect(outcome._tag).toBe("refused");
    expect(run.staged).toHaveLength(0);
  });

  it("passes on the host's refusal of a file this person can't open, and stages nothing", async () => {
    const run = harness({ _tag: "refused", message: "This file isn't in Files any more." });
    const outcome = await kinFileSendToChat({
      item: item(),
      chat: "Rhea",
      confirmed: false,
      read: run.read,
      stage: run.stage,
    });
    expect(outcome).toEqual({ _tag: "refused", message: "This file isn't in Files any more." });
    expect(run.staged).toHaveLength(0);
  });

  it("is offered on a file only: never a folder, a doc or something in Trash", () => {
    expect(kinFileSendable(item())).toBe(true);
    expect(kinFileSendable(item({ kind: "folder" }))).toBe(false);
    expect(kinFileSendable(item({ doc: { key: "D-4" as never } }))).toBe(false);
    expect(
      kinFileSendable(
        item({ trashed: { at: "2026-12-06T00:00:00.000Z", by: { _tag: "system" }, daysLeft: 30 } }),
      ),
    ).toBe(false);
  });
});
