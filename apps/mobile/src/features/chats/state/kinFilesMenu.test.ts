import type { KinFileItem } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { kinFileMenuActions, kinFilePreviewKind } from "./kinFilesMenu";

const file: Pick<KinFileItem, "kind" | "doc" | "trashed" | "parentId"> = {
  kind: "file",
  parentId: "F-1",
};
const shown = (actions: ReturnType<typeof kinFileMenuActions>) =>
  actions.map((one) => (one.attributes.disabled ? `${one.title} (off)` : one.title));

describe("a Files row's menu on the phone", () => {
  it("offers a file every change, with Share or save beside Open", () => {
    expect(shown(kinFileMenuActions(file, { change: true, busy: false }))).toEqual([
      "Open",
      "Share or save",
      "Rename",
      "Move to…",
      "Make a copy",
      "Move to Trash",
    ]);
    expect(kinFileMenuActions(file, { change: true, busy: false }).at(-1)?.attributes).toEqual({
      disabled: false,
      destructive: true,
    });
  });

  it("leaves a person without the change grant only the ways to open it", () => {
    expect(shown(kinFileMenuActions(file, { change: false, busy: false }))).toEqual([
      "Open",
      "Share or save",
    ]);
    expect(
      shown(kinFileMenuActions({ ...file, kind: "folder" }, { change: false, busy: false })),
    ).toEqual(["Open"]);
  });

  it("shows a document's Rename and Trash off with the reason, and nothing to share", () => {
    const doc = kinFileMenuActions(
      { ...file, doc: { key: "D-1" as never } },
      { change: true, busy: false },
    );
    expect(shown(doc)).toEqual([
      "Open in Docs",
      "Rename (off)",
      "Move to…",
      "Make a copy",
      "Move to Trash (off)",
    ]);
    expect(doc.find((one) => one.id === "rename")).toMatchObject({
      subtitle: "Rename it or delete it in Docs.",
    });
  });

  it("waits to open another file while one is opening", () => {
    expect(shown(kinFileMenuActions(file, { change: true, busy: true })).slice(0, 2)).toEqual([
      "Open (off)",
      "Share or save (off)",
    ]);
  });
});

describe("how an opened file is shown", () => {
  it("uses the image and PDF viewers, and the document viewer for the rest", () => {
    expect(
      [
        { name: "Moodboard.png", mimeType: "image/png" },
        { name: "Proposal.pdf", mimeType: "application/pdf" },
        { name: "Scan.pdf", mimeType: "application/octet-stream" },
        { name: "Notes.txt", mimeType: "text/plain" },
        { name: "Budget.xlsx", mimeType: "application/octet-stream" },
      ].map(kinFilePreviewKind),
    ).toEqual(["image", "pdf", "pdf", "document", "document"]);
  });
});
