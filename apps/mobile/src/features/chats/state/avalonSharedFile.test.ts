import { describe, expect, it } from "vite-plus/test";

import {
  avalonSharedBatchMatches,
  avalonSharedCopies,
  avalonSharedOffers,
  avalonSharedFileFromSystem,
  avalonSharedFileHold,
  avalonSharedFileLanding,
  avalonSharedFileSystemCopy,
  avalonSharedPayloadLanding,
} from "./avalonSharedFile";

const inbox = "file:///private/var/mobile/Containers/Data/Application/A1/Documents/Inbox";

describe("avalonSharedFileLanding", () => {
  it.each([
    [
      "a PDF opened from Files",
      { uri: `${inbox}/Tidewater%20invoice%20Nov.pdf` },
      { reads: "AvalonBillsAdd", name: "Tidewater invoice Nov.pdf", mimeType: "application/pdf" },
    ],
    [
      "a photo",
      { uri: `${inbox}/receipt.HEIC` },
      { reads: "AvalonBillsAdd", name: "receipt.HEIC", mimeType: "image/heic" },
    ],
    [
      "a CSV",
      { uri: `${inbox}/clients.csv` },
      { reads: null, name: "clients.csv", mimeType: "text/csv" },
    ],
    [
      "an XLSX",
      { uri: `${inbox}/crm-export.xlsx` },
      {
        reads: null,
        name: "crm-export.xlsx",
        mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      },
    ],
    [
      "an Android share naming its type and name",
      { uri: "content://media/external/file/42", name: "patients.csv", mimeType: "text/csv" },
      { reads: null, name: "patients.csv", mimeType: "text/csv" },
    ],
    [
      "a type no screen reads, which still goes to Files or a chat",
      { uri: `${inbox}/notes.docx` },
      { reads: null, name: "notes.docx", mimeType: "application/octet-stream" },
    ],
    [
      "an Android share of a Word file naming its type",
      {
        uri: "content://com.android.providers.downloads.documents/document/9",
        name: "Harbourline brief.docx",
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      },
      {
        reads: null,
        name: "Harbourline brief.docx",
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      },
    ],
  ])("offers %s Files, a chat and the screen that reads it", (_case, shared, landing) => {
    expect(avalonSharedFileLanding(shared)).toEqual({
      offers: landing.reads === null ? ["files", "chat"] : ["files", "chat", landing.reads],
      file: { uri: shared.uri, name: landing.name, mimeType: landing.mimeType },
    });
  });

  it("leaves links that aren't files to the app's own linking", () => {
    expect(avalonSharedFileLanding({ uri: "t3code://kin/env/org/chats/c1" })).toBeNull();
    expect(avalonSharedFileLanding({ uri: "https://app.t3.codes/threads/a/b" })).toBeNull();
  });
});

describe("avalonSharedFileFromSystem", () => {
  const container = "file:///private/var/mobile/Containers/Data/Application/A1";
  const ios = {
    os: "ios",
    inboxes: [`${container}/Documents/Inbox`, `${container}/tmp/com.avalonflow.app-Inbox`],
  };
  const android = { os: "android", inboxes: [] };

  it.each([
    [
      "Android's content URI",
      "content://com.android.providers.downloads/document/42",
      android,
      true,
    ],
    [
      "an Android file: path",
      "file:///data/user/0/com.avalonflow.app/files/secrets.db",
      android,
      false,
    ],
    ["the iOS Inbox copy", `${container}/Documents/Inbox/invoice.pdf`, ios, true],
    ["the iOS tmp Inbox copy", `${container}/tmp/com.avalonflow.app-Inbox/scan.pdf`, ios, true],
    ["an iOS path outside the Inbox", `${container}/Documents/drafts.json`, ios, false],
    ["an iOS Inbox path that climbs out", `${container}/Documents/Inbox/../../x`, ios, false],
    [
      "an iOS Inbox path that climbs out, encoded",
      `${container}/Documents/Inbox/%2E%2E/%2E%2E/x`,
      ios,
      false,
    ],
    ["a content URI on iOS", "content://media/external/file/42", ios, false],
  ])("%s", (_name, uri, place, taken) => {
    expect(avalonSharedFileFromSystem(uri, place)).toBe(taken);
  });

  it("deletes only the system's copy, never a path that climbs out of the Inbox", () => {
    expect(
      avalonSharedFileSystemCopy(`${container}/Documents/Inbox/invoice.pdf`, ios.inboxes),
    ).toBe(true);
    expect(avalonSharedFileSystemCopy(`${container}/Documents/Inbox/../../x`, ios.inboxes)).toBe(
      false,
    );
    expect(
      avalonSharedFileSystemCopy(`${container}/Documents/Inbox/%2E%2E/drafts.json`, ios.inboxes),
    ).toBe(false);
  });
});

describe("avalonSharedPayloadLanding", () => {
  it("keeps all Android files in order, without accepting a local path or caption", () => {
    const landing = avalonSharedPayloadLanding([
      { value: "Look at this", shareType: "text" },
      {
        value: "content://media/external/file/42",
        shareType: "file",
        mimeType: "application/pdf",
        originalName: "quote.pdf",
      },
      { value: "file:///private/documents/private.pdf", shareType: "file" },
      {
        value: "content://camera/43",
        shareType: "image",
        originalName: "scan.jpg",
        mimeType: "image/*",
      },
    ]);
    expect(landing).toEqual([
      { uri: "content://media/external/file/42", name: "quote.pdf", mimeType: "application/pdf" },
      { uri: "content://camera/43", name: "scan.jpg", mimeType: "image/jpeg" },
    ]);
    if (landing === null || landing === "notFile") throw new Error("Missing batch");
    const batch = { id: "a", files: landing };
    expect(avalonSharedBatchMatches(batch, landing)).toBe(true);
    expect(avalonSharedBatchMatches(batch, landing.slice(1))).toBe(false);
  });

  it.each([
    ["words", [{ value: "Look at this", shareType: "text" as const }]],
    ["a link", [{ value: "https://example.com", shareType: "url" as const }]],
  ])("says the app doesn't take %s", (_name, payloads) => {
    expect(avalonSharedPayloadLanding(payloads)).toBe("notFile");
  });

  it("has nothing to say when nothing came", () => {
    expect(avalonSharedPayloadLanding([])).toBeNull();
  });
});

describe("incoming shares", () => {
  const files = [
    { uri: "content://camera/42", name: "photo.jpg", mimeType: "image/jpeg" },
    { uri: "content://files/43", name: "bill.pdf", mimeType: "application/pdf" },
  ];
  const batch = { id: "receipt", files };

  it("offers only permitted alternatives when no reader can take the whole batch", () => {
    const access = { post: true, save: true, scan: false };
    expect(avalonSharedOffers(files, access)).toEqual(["files", "chat"]);
    expect(avalonSharedOffers(files, { ...access, post: false })).toEqual(["files"]);
    expect(avalonSharedOffers(files, { ...access, save: false })).toEqual(["chat"]);
    expect(avalonSharedOffers(files, { ...access, scan: true })).toContain("AvalonBillsAdd");
    expect(
      avalonSharedOffers(
        [...files, { uri: "content://files/44", name: "data.csv", mimeType: "text/csv" }],
        { ...access, scan: true },
      ),
    ).toEqual(["files", "chat"]);
  });

  it("keeps the originals after a partial copy and a failed destination, then releases them once on successful retry", async () => {
    const released: string[] = [];
    const hold = avalonSharedFileHold(batch, (held) => released.push(held.id));
    const cleaned: string[] = [];
    const remove = async (draft: string) => {
      cleaned.push(draft);
    };
    await expect(
      avalonSharedCopies(
        files,
        async (file) => {
          if (file.name === "bill.pdf") throw new Error("unreadable");
          return file.name;
        },
        remove,
      ),
    ).rejects.toThrow("unreadable");
    expect(cleaned).toEqual(["photo.jpg"]);
    await expect(
      hold.save(async () => {
        throw new Error("offline");
      }),
    ).rejects.toThrow("offline");
    expect(await hold.save(async () => false)).toBe(false);
    expect(released).toEqual([]);
    expect(await avalonSharedCopies(files, async (file) => file.name, remove)).toEqual([
      "photo.jpg",
      "bill.pdf",
    ]);
    const saved = Promise.withResolvers<boolean>();
    const retry = hold.save(() => saved.promise);
    expect(released).toEqual([]);
    saved.resolve(true);
    expect(await retry).toBe(true);
    hold.discard();
    expect(released).toEqual(["receipt"]);
  });

  it("also releases the original on explicit discard", () => {
    const released: string[] = [];
    const hold = avalonSharedFileHold(batch, (held) => released.push(held.id));
    hold.discard();
    expect(released).toEqual(["receipt"]);
  });
});
