import { mSource } from "gt-react-native";
import { describe, expect, it } from "vite-plus/test";

import { avalonFileMenuActions as menuActions, avalonFilePreviewKind } from "./avalonFilesMenu";

const avalonFileMenuActions = (
  item: Parameters<typeof menuActions>[0],
  may: Parameters<typeof menuActions>[1],
) => menuActions(item, may, mSource);

const file: Parameters<typeof avalonFileMenuActions>[0] = {
  kind: "file",
  parentId: "F-1",
  audience: "team",
};
const shown = (actions: ReturnType<typeof avalonFileMenuActions>) =>
  actions.map((one) => (one.attributes.disabled ? `${one.title} (off)` : one.title));

describe("a Files row's menu on the phone", () => {
  it("offers a file every change and Share or save, leaving Open to the row", () => {
    expect(shown(avalonFileMenuActions(file, { change: true, busy: false }))).toEqual([
      "Share or save",
      "Rename",
      "Move to…",
      "Make a copy",
      "Move to Trash",
    ]);
    expect(avalonFileMenuActions(file, { change: true, busy: false }).at(-1)?.attributes).toEqual({
      disabled: false,
      destructive: true,
    });
  });

  it("leaves only Share or save without the change grant and no folder menu", () => {
    expect(shown(avalonFileMenuActions(file, { change: false, busy: false }))).toEqual([
      "Share or save",
    ]);
    expect(
      shown(avalonFileMenuActions({ ...file, kind: "folder" }, { change: false, busy: false })),
    ).toEqual([]);
  });

  it("offers a doc every change, a copy only to a Files holder, and nothing to share", () => {
    const doc = { ...file, doc: { key: "D-1" as never } };
    expect(shown(avalonFileMenuActions(doc, { change: true, busy: false }))).toEqual([
      "Rename",
      "Move to…",
      "Move to Trash",
    ]);
    const holder = avalonFileMenuActions(doc, { change: true, label: true, busy: false });
    expect(shown(holder)).toContain("Make a copy");
  });

  it("offers Send to chat on a file only to someone who may post, never on a doc or folder", () => {
    expect(shown(avalonFileMenuActions(file, { change: false, post: true, busy: false }))).toEqual([
      "Share or save",
      "Send to chat",
    ]);
    expect(shown(avalonFileMenuActions(file, { change: false, post: false, busy: false }))).toEqual(
      ["Share or save"],
    );
    expect(
      shown(
        avalonFileMenuActions(
          { ...file, doc: { key: "D-1" as never } },
          { change: false, post: true, busy: false },
        ),
      ),
    ).toEqual([]);
    expect(
      shown(
        avalonFileMenuActions(
          { ...file, kind: "folder" },
          { change: false, post: true, busy: false },
        ),
      ),
    ).toEqual([]);
  });

  it("waits to share another file while one is opening", () => {
    expect(shown(avalonFileMenuActions(file, { change: false, busy: true }))).toEqual([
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
      ].map(avalonFilePreviewKind),
    ).toEqual(["image", "pdf", "pdf", "document", "document"]);
  });
});
