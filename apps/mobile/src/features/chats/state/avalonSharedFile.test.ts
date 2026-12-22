import { describe, expect, it } from "vite-plus/test";

import {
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
      { reads: "AvalonImport", name: "clients.csv", mimeType: "text/csv" },
    ],
    [
      "an XLSX",
      { uri: `${inbox}/crm-export.xlsx` },
      {
        reads: "AvalonImport",
        name: "crm-export.xlsx",
        mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      },
    ],
    [
      "an Android share naming its type and name",
      { uri: "content://media/external/file/42", name: "patients.csv", mimeType: "text/csv" },
      { reads: "AvalonImport", name: "patients.csv", mimeType: "text/csv" },
    ],
    [
      "a type no import screen reads, which still goes to Files or a chat",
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
  ])("offers %s Files, a chat and the import screen that reads it", (_case, shared, landing) => {
    expect(avalonSharedFileLanding(shared)).toEqual({
      offers: landing.reads === null ? ["files", "chat"] : ["files", "chat", landing.reads],
      file: { uri: shared.uri, name: landing.name, mimeType: landing.mimeType },
    });
  });

  it("leaves links that aren't files to the app's own linking", () => {
    expect(avalonSharedFileLanding({ uri: "t3code://avalon/env/org/chats/c1" })).toBeNull();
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
  it("lands the first file Android's Share handed over", () => {
    const landing = avalonSharedPayloadLanding([
      { value: "Look at this", shareType: "text" },
      {
        value: "content://media/external/file/42",
        shareType: "file",
        mimeType: "application/pdf",
        originalName: "quote.pdf",
      },
    ]);
    expect(landing).toMatchObject({ file: { name: "quote.pdf", mimeType: "application/pdf" } });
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

describe("avalonSharedFileHold", () => {
  const uri = "file:///private/var/mobile/Containers/Data/Application/A1/Documents/Inbox/scan.pdf";
  const forgot: Array<string> = [];
  const forget = (one: string) => forgot.push(one);

  it("lets the system's copy go when its screen is left without handing it on", () => {
    forgot.length = 0;
    const hold = avalonSharedFileHold(uri, forget);
    hold.leave();
    hold.leave();
    expect(forgot).toEqual([uri]);
  });

  it("leaves it to the screen it was handed to", () => {
    forgot.length = 0;
    const hold = avalonSharedFileHold(uri, forget);
    hold.handOn();
    hold.leave();
    expect(forgot).toEqual([]);
  });
});
