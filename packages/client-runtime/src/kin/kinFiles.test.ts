// oxlint-disable effecttsgo/global-date -- Fixtures read times relative to a fixed local date.
import {
  KinAgentId,
  KinChatError,
  KinPersonId,
  type KinFileChange,
  type KinFileItem,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import {
  KIN_FILES_MAX_BYTES,
  kinFileActionLabel,
  kinFileAuthor,
  kinFileViewerSearch,
  kinFileViewerTarget,
  kinFileVersions,
  kinFileActions,
  kinFileOwnersOnlySwitch,
  kinFileRow,
  kinFilesChangedText,
  kinFilesCrumbs,
  kinFilesEmptyTrashDetail,
  kinFilesNameTaken,
  kinFilesOutcome,
  kinFilesPickerProblem,
  kinFilesRefusal,
  kinFilesSorted,
  kinFilesStemEnd,
  kinFilesUploadRefused,
  kinFilesClashText,
  kinFilesPutLabel,
  kinFilesTrail,
  kinFilesWhere,
  kinFilesWiderText,
  kinFilesWiderTitle,
  kinFilesWidenLabel,
} from "./kinFiles.ts";

const maya = KinPersonId.make("p-maya");
const me = KinPersonId.make("p-me");
const names = {
  people: new Map([[maya, "Maya Rossi"]]),
  agents: new Map([[KinAgentId.make("a-fin"), "Finance"]]),
  me,
};
const now = new Date(2026, 11, 5, 15, 0);
const item = (patch: Partial<KinFileItem>): KinFileItem => ({
  id: "F-2",
  kind: "file",
  name: "Brief.txt",
  parentId: "F-1",
  audience: "team",
  changedAt: new Date(2026, 11, 5, 14, 2).toISOString(),
  changedBy: { _tag: "person", personId: maya },
  ...patch,
});

describe("kinFileViewerTarget", () => {
  it("opens a file by id, else a doc by key with its section, as old Docs links carry", () => {
    expect(kinFileViewerTarget({ file: "F-12" })).toEqual({ _tag: "file", id: "F-12" });
    expect(kinFileViewerTarget({ doc: "D-4", section: "pricing" })).toEqual({
      _tag: "doc",
      key: "D-4",
      section: "pricing",
    });
    expect(kinFileViewerTarget({ doc: "D-4", section: "" })).toEqual({ _tag: "doc", key: "D-4" });
    expect(kinFileViewerTarget({ doc: "not a key" })).toBeNull();
    expect(kinFileViewerTarget({})).toBeNull();
    expect(kinFileViewerSearch({ _tag: "doc", key: "D-4" as never, section: "pricing" })).toEqual({
      doc: "D-4",
      section: "pricing",
    });
  });
});

describe("kinFileVersions", () => {
  const line = (patch: Partial<KinFileChange>): KinFileChange => ({
    id: "b/write/F-1",
    batchId: "b",
    at: new Date(2026, 11, 5, 14, 2).toISOString(),
    by: { _tag: "person", personId: maya },
    op: "write",
    item: { id: "F-1", name: "Brief.txt", kind: "file" },
    ...patch,
  });
  it("counts a copy as the copied file's first version, which an edit can bring back", () => {
    const versions = kinFileVersions(
      [
        line({ id: "b1/write/F-1", batchId: "b1", undoable: true }),
        line({ id: "b0/copy/F-1", batchId: "b0", op: "copy", copy: "kept" }),
      ],
      names,
      now,
    );
    expect(versions.map((one) => [one.what, one.current, one.bringBack])).toEqual([
      ["Saved a new version", true, null],
      ["First version", false, "b0/copy/F-1"],
    ]);
  });
  it("names who saved each version, an agent for the person it worked for, and brings any earlier one back", () => {
    const versions = kinFileVersions(
      [
        line({
          id: "b3/write/F-1",
          batchId: "b3",
          by: { _tag: "agent", agentId: KinAgentId.make("a-fin"), for: maya },
          undoable: true,
        }),
        line({
          id: "b2/write/F-1",
          batchId: "b2",
          by: { _tag: "agent", agentId: KinAgentId.make("a-fin"), for: maya },
          copy: "kept",
        }),
        line({ id: "b1/rename/F-1", batchId: "b1", op: "rename" }),
        line({ id: "b0/make/F-1", batchId: "b0", op: "make", copy: "kept" }),
      ],
      names,
      now,
    );
    // Two agent saves over Maya's upload: her upload still comes back, not only the save before.
    expect(versions.map((one) => [one.who, one.what, one.current, one.bringBack])).toEqual([
      ["Finance, for Maya Rossi", "Saved a new version", true, null],
      ["Finance, for Maya Rossi", "Saved a new version", false, "b2/write/F-1"],
      ["Maya Rossi", "First version", false, "b0/make/F-1"],
    ]);
    // A save already undone is no version; one whose copy is gone says so and offers nothing.
    expect(
      kinFileVersions(
        [
          line({ batchId: "b3", undoneBy: "b4" }),
          line({ id: "b2/write/F-1", batchId: "b2" }),
          line({ id: "b0/make/F-1", op: "make", copy: "gone" }),
        ],
        names,
        now,
      ).map((one) => [one.bringBack, one.gone]),
    ).toEqual([
      [null, false],
      [null, true],
    ]);
    // Brought back is a new version: what it came back over is still listed, and can come back.
    const back = kinFileVersions(
      [
        line({ id: "b5/write/F-1", batchId: "b5", undoable: true, broughtBack: true }),
        line({ id: "b4/write/F-1", batchId: "b4", copy: "kept" }),
        line({ id: "b3/write/F-1", batchId: "b3", undoneBy: "b9" }),
        line({ id: "b0/make/F-1", batchId: "b0", op: "make" }),
      ],
      names,
      now,
    );
    expect(back.map((one) => [one.what, one.bringBack])).toEqual([
      ["Brought the earlier version back", null],
      ["Saved a new version", "b4/write/F-1"],
      ["First version", null],
    ]);
    expect(kinFileAuthor({ _tag: "person", personId: maya, codingAgent: "key" }, names)).toBe(
      "Maya Rossi's coding agent",
    );
    expect(kinFileAuthor({ _tag: "system" }, names)).toBe("Avalon Flow");
  });
});

describe("kinFileRow", () => {
  it("marks a doc saved after an outside read as from outside, as main's Docs list did", () => {
    expect(kinFileRow(item({}), names, now).untrusted).toBe(false);
    expect(
      kinFileRow(item({ afterReading: "mail from Lena Rao: Launch terms" }), names, now).untrusted,
    ).toBe(true);
    expect(kinFileRow(item({ untrusted: true }), names, now).untrusted).toBe(true);
  });
  it("says what a row is, who changed it and when, in a person's words", () => {
    const row = kinFileRow(
      item({ bytes: 3_500_000, mimeType: "application/pdf", name: "Price list.pdf" }),
      names,
      now,
    );
    expect(row).toMatchObject({ icon: "pdf", kind: "PDF", size: "3.3 MB", trashed: null });
    expect(row.changed).toMatch(/^Maya Rossi · today /);
    expect(
      kinFileRow(item({ changedBy: { _tag: "person", personId: me } }), names, now).changed,
    ).toMatch(/^You · /);
    expect(kinFileRow(item({ kind: "folder", bytes: 10 }), names, now)).toMatchObject({
      kind: "Folder",
      size: "",
    });
    expect(kinFileRow(item({ doc: { key: "D-1" as never } }), names, now).icon).toBe("doc");
    expect(kinFileRow(item({ changedBy: { _tag: "system" } }), names, now).changed).toMatch(
      /^Avalon Flow/,
    );
  });

  // The iPhone critique: "1007 B" and "1015 B" sat right above "1 KB".
  it("counts every size in KB or larger, by one rule", () => {
    const size = (bytes: number) => kinFileRow(item({ bytes }), names, now).size;
    expect([0, 1, 1007, 1015, 1024, 1100, 1536, 10_240, 3_500_000].map(size)).toEqual([
      "0 KB",
      "1 KB",
      "1 KB",
      "1 KB",
      "1 KB",
      "1.1 KB",
      "1.5 KB",
      "10 KB",
      "3.3 MB",
    ]);
  });

  it("says who put it in Trash and how long it stays", () => {
    const trashed = (daysLeft: number) =>
      kinFileRow(
        item({
          trashed: {
            at: now.toISOString(),
            by: { _tag: "agent", agentId: KinAgentId.make("a-fin") },
            daysLeft,
          },
        }),
        names,
        now,
      ).trashed;
    expect(trashed(12)).toBe("Moved to Trash by Finance · 12 days left");
    expect(trashed(1)).toBe("Moved to Trash by Finance · 1 day left");
    expect(trashed(0)).toBe("Moved to Trash by Finance · deleted today");
  });
});

describe("kinFileActions", () => {
  it("offers a document everything but a copy, and Trash only Restore", () => {
    const offered = (patch: Partial<KinFileItem>) =>
      kinFileActions(item(patch)).map(({ action, off }) =>
        off === null ? action : `${action}:off`,
      );
    expect(offered({})).toEqual(["open", "rename", "move", "copy", "trash"]);
    expect(offered({ doc: { key: "D-1" as never } })).toEqual(["open", "rename", "move", "trash"]);
    expect(
      offered({
        doc: { key: "D-1" as never, can: { rename: false, move: false, trash: false } },
      }),
    ).toEqual(["open"]);
    expect(
      offered({
        doc: { key: "D-1" as never, can: { rename: false, move: true, trash: false } },
      }),
    ).toEqual(["open", "move"]);
    expect(
      offered({
        doc: { key: "D-1" as never, can: { rename: true, move: true, trash: false } },
      }),
    ).toEqual(["open", "rename", "move"]);
    expect(
      offered({
        doc: { key: "D-1" as never, can: { rename: false, move: false, trash: false } },
        trashed: { at: "", by: { _tag: "system" }, daysLeft: 3 },
      }),
    ).toEqual([]);
    expect(offered({ trashed: { at: "", by: { _tag: "system" }, daysLeft: 3 } })).toEqual([
      "restore",
    ]);
    expect(offered({ parentId: null })).toEqual(["open"]);
  });

  it("hides only Trash for a protected folder and keeps old hosts unchanged", () => {
    const folder = item({ kind: "folder", role: "company" });
    expect(kinFileActions({ ...folder, canTrash: false }).map((one) => one.action)).toEqual([
      "open",
      "rename",
      "move",
      "copy",
    ]);
    expect(kinFileActions(folder).map((one) => one.action)).toContain("trash");
  });

  it("opens a file as each app asks, and a document always in place", () => {
    expect(kinFileActionLabel("open", item({}), "download")).toBe("Download");
    expect(kinFileActionLabel("open", item({}), "open")).toBe("Open");
    expect(kinFileActionLabel("open", item({ doc: { key: "D-1" as never } }), "download")).toBe(
      "Open",
    );
    expect(kinFileActionLabel("open", item({ kind: "folder" }), "download")).toBe("Open");
    expect(kinFileActionLabel("trash", item({}), "open")).toBe("Move to Trash");
  });
});

describe("the folder view", () => {
  it("groups folders by name, but interleaves files and folders when sorting by update", () => {
    const items = [
      item({ id: "F-3", name: "File 10.txt", changedAt: "2026-12-06T09:00:00Z" }),
      item({ id: "F-4", name: "zeta", kind: "folder" }),
      item({ id: "F-5", name: "file 2.txt" }),
      item({ id: "F-6", name: "Alpha", kind: "folder", changedAt: "2026-12-04T09:00:00Z" }),
    ];
    const names = (sort?: Parameters<typeof kinFilesSorted>[1]) =>
      kinFilesSorted(items, sort).map((one) => one.name);
    expect(names()).toEqual(["Alpha", "zeta", "file 2.txt", "File 10.txt"]);
    expect(names("nameDesc")).toEqual(["zeta", "Alpha", "File 10.txt", "file 2.txt"]);
    expect(names("newest")).toEqual(["File 10.txt", "zeta", "file 2.txt", "Alpha"]);
    expect(names("oldest")).toEqual(["Alpha", "zeta", "file 2.txt", "File 10.txt"]);
  });

  it("names the top of the tree Files and walks down to the open folder", () => {
    expect(
      kinFilesCrumbs({
        path: [
          { id: "F-1", name: "" },
          { id: "F-2", name: "Clients" },
        ],
        folder: item({ id: "F-3", kind: "folder", name: "Harbourline" }),
      }).map((crumb) => [crumb.name, crumb.top]),
    ).toEqual([
      ["Files", true],
      ["Clients", false],
      ["Harbourline", false],
    ]);
  });

  it("says where a search hit is, and selects a file's name without its extension to rename", () => {
    expect(
      kinFilesWhere([
        { id: "F-1", name: "" },
        { id: "F-2", name: "Clients" },
      ]),
    ).toBe("Files › Clients");
    expect(kinFilesStemEnd("Price list 2027.pdf", "file")).toBe(15);
    expect(kinFilesStemEnd(".env", "file")).toBe(4);
    expect(kinFilesStemEnd("Q4.reports", "folder")).toBe(10);
  });
});

// The iPhone critique: from six deep the bar cut the end, so the real parents never showed.
describe("kinFilesTrail", () => {
  it("keeps the top and the nearest two parents, and cuts the middle", () => {
    expect(kinFilesTrail([])).toBe("");
    expect(kinFilesTrail(["Files", "Company", "Projects"])).toBe("Files › Company › Projects");
    expect(
      kinFilesTrail([
        "Files",
        "Company",
        "Projects",
        "2026",
        "Q4",
        "Orbit",
        "Dental",
        "Launch",
        "Assets",
      ]),
    ).toBe("Files › … › Launch › Assets");
  });
});

describe("the Move picker's words", () => {
  it("names the folder it puts it in", () => {
    expect(kinFilesPutLabel(false, "Archive")).toBe("Move to Archive");
    expect(kinFilesPutLabel(true, "Archive")).toBe("Copy to Archive");
  });

  it("says the host's name clash in plain words, and leaves any other refusal as said", () => {
    expect(
      kinFilesClashText(
        "Something of that name is already on Avalon Flow's computer there, so nothing was changed.",
        "Archive",
        "Assigning work.md",
      ),
    ).toBe("Archive already has something called Assigning work.md, so nothing was changed.");
    expect(kinFilesClashText("Only owners can change that.", "Archive", "a.md")).toBe(
      "Only owners can change that.",
    );
  });
});

describe("changes and refusals", () => {
  it("answers a change as done with its Undo, a question first, or the host's refusal", () => {
    const changed = { _tag: "changed" as const, batchId: "b-1", items: [item({})] };
    expect(kinFilesOutcome("trash", AsyncResult.success(changed), null)).toEqual({
      _tag: "done",
      text: "Moved Brief.txt to Trash",
      batchId: "b-1",
    });
    expect(kinFilesOutcome("move", AsyncResult.success(changed), { id: "F-1", name: "" })).toEqual({
      _tag: "done",
      text: "Moved Brief.txt to Files",
      batchId: "b-1",
    });
    expect(kinFilesOutcome("undo", AsyncResult.success(changed), null)).toMatchObject({
      batchId: null,
    });
    const gains = [{ personId: maya, name: "Maya Rossi" }];
    expect(
      kinFilesOutcome(
        "copy",
        AsyncResult.success({
          _tag: "wider",
          canKeepNarrow: false,
          gains,
          planId: `fp-${"0".repeat(36)}`,
        }),
        null,
      ),
    ).toMatchObject({
      _tag: "wider",
      canKeepNarrow: false,
      text: "Maya Rossi would be able to open it there.",
      gains,
    });
    expect(
      kinFilesOutcome(
        "rename",
        AsyncResult.failure(
          Cause.fail(
            new KinChatError({ reason: "invalid_state", message: "A name can't hold / or \\." }),
          ),
        ),
        null,
      ),
    ).toEqual({ _tag: "refused", text: "A name can't hold / or \\." });
  });

  it("says where a restore put an item whose folder is gone", () => {
    const restored = {
      items: [item({ name: "Brief.txt" })],
      placed: [{ id: "F-2", folder: { id: "F-1", name: "" }, elsewhere: true }],
    };
    expect(kinFilesChangedText("restore", restored, null)).toBe(
      "Restored Brief.txt to Files, as its old folder is gone",
    );
    expect(kinFilesChangedText("restore", { items: [item({})] }, null)).toBe("Restored 1 item");
    expect(kinFilesChangedText("restore", { items: [item({}), item({ id: "F-9" })] }, null)).toBe(
      "Restored 2 items",
    );
    expect(kinFilesChangedText("move", { items: [item({}), item({ id: "F-9" })] }, "Clients")).toBe(
      "Moved 2 items to Clients",
    );
  });

  it("passes on the host's own words, and a plain sentence for machine text", () => {
    const refusal = (message: string) =>
      kinFilesRefusal(
        new KinChatError({ reason: "invalid_state", message }),
        "That didn't change.",
      );
    expect(refusal("A name can't hold / or \\.")).toBe("A name can't hold / or \\.");
    expect(refusal("EEXIST: rename_failed")).toBe("That didn't change. Check the details.");
  });

  it("names a clash with a name already in the folder, but not the item itself", () => {
    const siblings = [item({ id: "F-2", name: "Brief.txt" }), item({ id: "F-3", name: "Plan.md" })];
    expect(kinFilesNameTaken(siblings, " Plan.md ", null)).toBe(
      "There's already something called Plan.md in this folder.",
    );
    expect(kinFilesNameTaken(siblings, "Brief.txt", "F-2")).toBeNull();
    expect(kinFilesNameTaken(siblings, "plan.md", null)).toBeNull();
  });

  it("refuses a move into the item itself or where it already is; a copy may stay", () => {
    const folder = item({ id: "F-5", kind: "folder", parentId: "F-1" });
    const path = [{ id: "F-1", name: "" }];
    expect(
      kinFilesPickerProblem(
        [folder],
        { id: "F-6", path: [...path, { id: "F-5", name: "x" }] },
        false,
      ),
    ).toBe("A folder can't go inside itself.");
    expect(kinFilesPickerProblem([folder], { id: "F-1", path: [] }, false)).toBe(
      "It's already here.",
    );
    expect(kinFilesPickerProblem([folder], { id: "F-1", path: [] }, true)).toBeNull();
  });

  it("refuses an upload too large for the upload path, or empty, before it leaves the device", () => {
    expect(kinFilesUploadRefused([{ name: "a.txt", size: 10 }])).toBeNull();
    expect(kinFilesUploadRefused([{ name: "Film.mov", size: KIN_FILES_MAX_BYTES + 1 }])).toBe(
      "Film.mov is larger than 50 MB, so nothing was uploaded.",
    );
    expect(kinFilesUploadRefused([{ name: "Empty.txt", size: 0 }])).toBe(
      "Empty.txt is empty, so nothing was uploaded.",
    );
  });

  it("names who would gain sight, and what Empty Trash deletes", () => {
    const people = (count: number) =>
      Array.from({ length: count }, (_, index) => ({ name: `P${index + 1}` }));
    expect(kinFilesWiderText([])).toBe(
      "Nobody new can open it there now. People given that place later would.",
    );
    expect(kinFilesWiderTitle([])).toBe("More people could see this later");
    expect(kinFilesWidenLabel([])).toBe("Go ahead");
    expect(kinFilesWiderTitle(people(1))).toBe("More people would see this");
    expect(kinFilesWidenLabel(people(1))).toBe("Let them see it");
    expect(kinFilesWiderText(people(1))).toBe("P1 would be able to open it there.");
    expect(kinFilesWiderText(people(3))).toBe("P1, P2 and P3 would be able to open it there.");
    expect(kinFilesWiderText(people(5))).toBe(
      "P1, P2 and 3 others would be able to open it there.",
    );
    expect(kinFilesEmptyTrashDetail(["a.txt"])).toBe(
      "a.txt will be deleted for good. This can't be undone.",
    );
    expect(kinFilesEmptyTrashDetail(["a", "b", "c", "d", "e"])).toBe(
      "a, b, c and 2 more items will be deleted for good. This can't be undone.",
    );
  });
});

describe("the Owners only switch", () => {
  it("is off on a team item, on where its own label decides, and locked where its folder does", () => {
    expect(kinFileOwnersOnlySwitch(item({ audience: "team" }))).toEqual({
      checked: false,
      off: null,
    });
    expect(kinFileOwnersOnlySwitch(item({ audience: "owners", narrower: true }))).toEqual({
      checked: true,
      off: null,
    });
    expect(kinFileOwnersOnlySwitch(item({ audience: "owners" }))).toEqual({
      checked: true,
      off: "Its folder is owners only.",
    });
  });

  it("is not offered where nobody may change it here: Kin's own mark, a doc, Trash, the top", () => {
    for (const role of ["money", "money.bills", "mail", "found"])
      expect(kinFileOwnersOnlySwitch(item({ kind: "folder", role, narrower: true }))).toBeNull();
    expect(kinFileOwnersOnlySwitch(item({ untrusted: true, narrower: true }))).toBeNull();
    // A copy of a Money bill in Company: the host keeps its mark, so there is no switch to refuse.
    expect(
      kinFileOwnersOnlySwitch(item({ audience: "owners", narrower: true, ownersFixed: true })),
    ).toBeNull();
    expect(kinFileOwnersOnlySwitch(item({ doc: { key: "D-1" as never } }))).toBeNull();
    expect(
      kinFileOwnersOnlySwitch(
        item({ doc: { key: "D-1" as never }, audience: "owners", narrower: true }),
      ),
    ).toEqual({ checked: true, off: null });
    expect(
      kinFileOwnersOnlySwitch(
        item({
          doc: { key: "D-1" as never },
          audience: "owners",
          narrower: true,
          ownersFixed: true,
        }),
      ),
    ).toBeNull();
    expect(
      kinFileOwnersOnlySwitch(item({ doc: { key: "D-1" as never }, audience: "owners" })),
    ).toBeNull();
    expect(
      kinFileOwnersOnlySwitch(
        item({ trashed: { at: "2026-12-05T10:00:00.000Z", by: { _tag: "system" } } }),
      ),
    ).toBeNull();
    expect(kinFileOwnersOnlySwitch(item({ parentId: null }))).toBeNull();
  });

  it("says which way it went, from the host's answer", () => {
    const one = (audience: "team" | "owners") =>
      kinFilesChangedText("ownersOnly", { items: [item({ name: "Pay.txt", audience })] }, null);
    expect(one("owners")).toBe("Made Pay.txt owners only");
    expect(one("team")).toBe("Pay.txt is no longer owners only");
  });
});

describe("a file's kind", () => {
  it("reads an uploaded Markdown file as a Document, as the written docs beside it", () => {
    const kind = (patch: Partial<KinFileItem>) => kinFileRow(item(patch), names, now).kind;
    expect(kind({ name: "Notes.md", mimeType: "application/octet-stream" })).toBe("Document");
    expect(kind({ name: "Notes", mimeType: "text/markdown" })).toBe("Document");
    expect(kind({ name: "Notes.txt", mimeType: "text/plain" })).toBe("File");
  });
});
