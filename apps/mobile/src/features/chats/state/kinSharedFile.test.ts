import { describe, expect, it } from "vite-plus/test";

import { kinSharedFileLanding } from "./kinSharedFile";

const inbox = "file:///private/var/mobile/Containers/Data/Application/A1/Documents/Inbox";

describe("kinSharedFileLanding", () => {
  it.each([
    [
      "a PDF opened from Files",
      { uri: `${inbox}/Tidewater%20invoice%20Nov.pdf` },
      { reads: "KinBillsAdd", name: "Tidewater invoice Nov.pdf", mimeType: "application/pdf" },
    ],
    [
      "a photo",
      { uri: `${inbox}/receipt.HEIC` },
      { reads: "KinBillsAdd", name: "receipt.HEIC", mimeType: "image/heic" },
    ],
    [
      "a CSV",
      { uri: `${inbox}/clients.csv` },
      { reads: "KinImport", name: "clients.csv", mimeType: "text/csv" },
    ],
    [
      "an XLSX",
      { uri: `${inbox}/crm-export.xlsx` },
      {
        reads: "KinImport",
        name: "crm-export.xlsx",
        mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      },
    ],
    [
      "an Android share naming its type and name",
      { uri: "content://media/external/file/42", name: "patients.csv", mimeType: "text/csv" },
      { reads: "KinImport", name: "patients.csv", mimeType: "text/csv" },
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
    expect(kinSharedFileLanding(shared)).toEqual({
      offers: landing.reads === null ? ["files", "chat"] : ["files", "chat", landing.reads],
      file: { uri: shared.uri, name: landing.name, mimeType: landing.mimeType },
    });
  });

  it("leaves links that aren't files to the app's own linking", () => {
    expect(kinSharedFileLanding({ uri: "t3code://kin/env/org/chats/c1" })).toBeNull();
    expect(kinSharedFileLanding({ uri: "https://app.t3.codes/threads/a/b" })).toBeNull();
  });
});
