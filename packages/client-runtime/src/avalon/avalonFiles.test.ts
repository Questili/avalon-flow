// oxlint-disable effecttsgo/global-date -- Fixtures read times relative to a fixed local date.
import { AvalonAgentId, AvalonChatError, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonFileChange, AvalonFileItem } from "@t3tools/contracts/avalonFiles";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it } from "vite-plus/test";

import {
  AVALON_FILES_MAX_BYTES,
  avalonFileActionLabel,
  avalonFileAuthor,
  avalonFileVersions,
  avalonFileActions,
  avalonFolderReadersText,
  avalonNoteMine,
  avalonFileOwnersOnlySwitch,
  avalonFileRow,
  avalonFileTilePath,
  avalonFilesChangedText,
  avalonFilesCrumbs,
  avalonFilesEmptyTrashDetail,
  avalonFilesNameTaken,
  avalonFilesOutcome,
  avalonFilesPickerProblem,
  avalonFilesRefusal,
  avalonFilesSorted,
  avalonFilesStemEnd,
  avalonFilesUploadRefused,
  avalonFilesClashText,
  avalonFilesPutLabel,
  avalonFilesTrail,
  avalonFilesWhere,
  avalonFilesWiderText,
  avalonFilesWiderTitle,
  avalonFilesWidenLabel,
} from "./avalonFiles.ts";

const maya = AvalonPersonId.make("p-maya");
const me = AvalonPersonId.make("p-me");
const names = {
  people: new Map([[maya, "Maya Rossi"]]),
  agents: new Map([[AvalonAgentId.make("a-fin"), "Finance"]]),
  me,
};
const now = new Date(2026, 11, 5, 15, 0);
const item = (patch: Partial<AvalonFileItem>): AvalonFileItem => ({
  id: "F-2",
  kind: "file",
  name: "Brief.txt",
  parentId: "F-1",
  audience: "team",
  changedAt: new Date(2026, 11, 5, 14, 2).toISOString(),
  changedBy: { _tag: "person", personId: maya },
  ...patch,
});

describe("avalonFileVersions", () => {
  const line = (patch: Partial<AvalonFileChange>): AvalonFileChange => ({
    id: "b/write/F-1",
    batchId: "b",
    at: new Date(2026, 11, 5, 14, 2).toISOString(),
    by: { _tag: "person", personId: maya },
    op: "write",
    item: { id: "F-1", name: "Brief.txt", kind: "file" },
    ...patch,
  });
  it("counts a copy as the copied file's first version, which an edit can bring back", () => {
    const versions = avalonFileVersions(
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
    const versions = avalonFileVersions(
      [
        line({
          id: "b3/write/F-1",
          batchId: "b3",
          by: { _tag: "agent", agentId: AvalonAgentId.make("a-fin"), for: maya },
          undoable: true,
        }),
        line({
          id: "b2/write/F-1",
          batchId: "b2",
          by: { _tag: "agent", agentId: AvalonAgentId.make("a-fin"), for: maya },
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
      avalonFileVersions(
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
    const back = avalonFileVersions(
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
    expect(avalonFileAuthor({ _tag: "person", personId: maya, codingAgent: "key" }, names)).toBe(
      "Maya Rossi's coding agent",
    );
    expect(avalonFileAuthor({ _tag: "system" }, names)).toBe("Avalon Flow");
  });
});

describe("avalonFileRow", () => {
  it("marks a file from outside, and not a doc an agent wrote after reading one", () => {
    expect(avalonFileRow(item({}), names, now).untrusted).toBe(false);
    expect(
      avalonFileRow(item({ afterReading: "mail from Lena Rao: Launch terms" }), names, now)
        .untrusted,
    ).toBe(false);
    expect(avalonFileRow(item({ untrusted: true }), names, now).untrusted).toBe(true);
  });
  it("says what a row is, who changed it and when, in a person's words", () => {
    const row = avalonFileRow(
      item({ bytes: 3_500_000, mimeType: "application/pdf", name: "Price list.pdf" }),
      names,
      now,
    );
    expect(row).toMatchObject({ icon: "pdf", kind: "PDF", size: "3.3 MB", trashed: null });
    expect(row.changed).toMatch(/^Maya Rossi · today /);
    expect(
      avalonFileRow(item({ changedBy: { _tag: "person", personId: me } }), names, now).changed,
    ).toMatch(/^You · /);
    expect(avalonFileRow(item({ kind: "folder", bytes: 10 }), names, now)).toMatchObject({
      kind: "Folder",
      size: "",
    });
    expect(avalonFileRow(item({ doc: { key: "D-1" as never } }), names, now).icon).toBe("doc");
    expect(avalonFileRow(item({ changedBy: { _tag: "system" } }), names, now).changed).toMatch(
      /^Avalon Flow/,
    );
  });

  // The iPhone critique: "1007 B" and "1015 B" sat right above "1 KB".
  it("counts every size in KB or larger, by one rule", () => {
    const size = (bytes: number) => avalonFileRow(item({ bytes }), names, now).size;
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
      avalonFileRow(
        item({
          trashed: {
            at: now.toISOString(),
            by: { _tag: "agent", agentId: AvalonAgentId.make("a-fin") },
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

describe("avalonFolderReadersText", () => {
  const person = (id: string, name: string) => ({ personId: AvalonPersonId.make(id), name });
  const mine = person("p-me", "Me Myself");
  const team = ["Ana", "Ben", "Cleo", "Dev", "Eve"].map((name) => person(`p-${name}`, name));
  const said = (
    people: ReadonlyArray<ReturnType<typeof person>>,
    patch: { everyone?: boolean; all?: boolean; top?: boolean } = {},
  ) =>
    avalonFolderReadersText(
      { everyone: patch.everyone ?? false, people },
      { me, locale: "en", top: patch.top ?? false, all: patch.all ?? false },
    ).text;
  it("never says fewer people than can see it", () => {
    expect(said([...team, mine], { everyone: true })).toBe(
      "Everyone on the team can see this folder.",
    );
    expect(said([...team, mine], { everyone: true, top: true })).toBe(
      "Everyone on the team can see what you add here.",
    );
    expect(said([mine])).toBe("Only you can see this folder.");
    expect(said([mine], { everyone: true })).toBe("Only you can see this folder.");
    expect(said([team[0]!, mine])).toBe("You and Ana can see this folder.");
    expect(said([...team, mine])).toBe("You, Ana, Ben and 3 others can see this folder.");
    expect(said([...team, mine], { all: true })).toBe(
      "You, Ana, Ben, Cleo, Dev, and Eve can see this folder.",
    );
  });
});

describe("avalonNoteMine", () => {
  it("lets only the one person who wrote every version change a note", () => {
    const line = (op: "make" | "write" | "copy", personId = me, codingAgent?: string) =>
      ({
        op,
        by: { _tag: "person", personId, ...(codingAgent === undefined ? {} : { codingAgent }) },
      }) as unknown as AvalonFileChange;
    const note = item({ bytes: 12 });
    expect(avalonNoteMine(note, [line("write"), line("make")], me)).toBe(true);
    expect(avalonNoteMine(note, [line("copy")], me)).toBe(true);
    expect(avalonNoteMine(note, [line("write", maya), line("make")], me)).toBe(false);
    expect(avalonNoteMine(note, [line("make", me, "Laptop")], me)).toBe(false);
    // Its first version isn't among the lines read: who began it isn't known.
    expect(avalonNoteMine(note, [line("write")], me)).toBe(false);
    expect(avalonNoteMine(item({ name: "Plan.pdf" }), [line("make")], me)).toBe(false);
    expect(avalonNoteMine(item({ bySpace: true }), [line("make")], me)).toBe(false);
  });
});

describe("avalonFileActions", () => {
  it("offers a document a copy only to a Files holder, whom the host lets make one, and Trash only Restore", () => {
    const offered = (patch: Partial<AvalonFileItem>, copyDocs = false) =>
      avalonFileActions(item(patch), copyDocs).map(({ action, off }) =>
        off === null ? action : `${action}:off`,
      );
    expect(offered({})).toEqual(["open", "rename", "move", "copy", "trash"]);
    expect(offered({ doc: { key: "D-1" as never } })).toEqual(["open", "rename", "move", "trash"]);
    expect(offered({ doc: { key: "D-1" as never } }, true)).toEqual([
      "open",
      "rename",
      "move",
      "copy",
      "trash",
    ]);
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
    expect(
      avalonFileActions({ ...folder, canTrash: false }, false).map((one) => one.action),
    ).toEqual(["open", "rename", "move", "copy"]);
    expect(avalonFileActions(folder, false).map((one) => one.action)).toContain("trash");
  });

  it("opens a file as each app asks, and a document always in place", () => {
    expect(avalonFileActionLabel("open", item({}), "download")).toBe("Download");
    expect(avalonFileActionLabel("open", item({}), "open")).toBe("Open");
    expect(avalonFileActionLabel("open", item({ doc: { key: "D-1" as never } }), "download")).toBe(
      "Open",
    );
    expect(avalonFileActionLabel("open", item({ kind: "folder" }), "download")).toBe("Open");
    expect(avalonFileActionLabel("trash", item({}), "open")).toBe("Move to Trash");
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
    const names = (sort?: Parameters<typeof avalonFilesSorted>[1]) =>
      avalonFilesSorted(items, sort).map((one) => one.name);
    expect(names()).toEqual(["Alpha", "zeta", "file 2.txt", "File 10.txt"]);
    expect(names("nameDesc")).toEqual(["zeta", "Alpha", "File 10.txt", "file 2.txt"]);
    expect(names("newest")).toEqual(["File 10.txt", "zeta", "file 2.txt", "Alpha"]);
    expect(names("oldest")).toEqual(["Alpha", "zeta", "file 2.txt", "File 10.txt"]);
  });

  it("names the top of the tree Files and walks down to the open folder", () => {
    expect(
      avalonFilesCrumbs({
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
      avalonFilesWhere([
        { id: "F-1", name: "" },
        { id: "F-2", name: "Clients" },
      ]),
    ).toBe("Files › Clients");
    expect(avalonFilesStemEnd("Price list 2027.pdf", "file")).toBe(15);
    expect(avalonFilesStemEnd(".env", "file")).toBe(4);
    expect(avalonFilesStemEnd("Q4.reports", "folder")).toBe(10);
  });
});

// The iPhone critique: from six deep the bar cut the end, so the real parents never showed.
describe("avalonFilesTrail", () => {
  it("keeps the top and the nearest two parents, and cuts the middle", () => {
    expect(avalonFilesTrail([])).toBe("");
    expect(avalonFilesTrail(["Files", "Company", "Projects"])).toBe("Files › Company › Projects");
    expect(
      avalonFilesTrail([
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
    expect(avalonFilesPutLabel(false, "Archive")).toBe("Move to Archive");
    expect(avalonFilesPutLabel(true, "Archive")).toBe("Copy to Archive");
  });

  it("says the host's name clash in plain words, and leaves any other refusal as said", () => {
    expect(
      avalonFilesClashText(
        "Something of that name is already on Avalon Flow's computer there, so nothing was changed.",
        "Archive",
        "Assigning work.md",
      ),
    ).toBe("Archive already has something called Assigning work.md, so nothing was changed.");
    expect(avalonFilesClashText("Only owners can change that.", "Archive", "a.md")).toBe(
      "Only owners can change that.",
    );
  });
});

describe("changes and refusals", () => {
  it("answers a change as done with its Undo, a question first, or the host's refusal", () => {
    const changed = { _tag: "changed" as const, batchId: "b-1", items: [item({})] };
    expect(avalonFilesOutcome("trash", AsyncResult.success(changed), null)).toEqual({
      _tag: "done",
      text: "Moved Brief.txt to Trash",
      batchId: "b-1",
    });
    expect(
      avalonFilesOutcome("move", AsyncResult.success(changed), { id: "F-1", name: "" }),
    ).toEqual({
      _tag: "done",
      text: "Moved Brief.txt to Files",
      batchId: "b-1",
    });
    expect(avalonFilesOutcome("undo", AsyncResult.success(changed), null)).toMatchObject({
      batchId: null,
    });
    // Someone else had made it so already: there is nothing of this tap's to undo.
    const already = AsyncResult.success({ ...changed, already: true as const });
    expect(avalonFilesOutcome("ownersOnly", already, null)).toMatchObject({ batchId: null });
    const gains = [{ personId: maya, name: "Maya Rossi" }];
    expect(
      avalonFilesOutcome(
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
      avalonFilesOutcome(
        "rename",
        AsyncResult.failure(
          Cause.fail(
            new AvalonChatError({ reason: "invalid_state", message: "A name can't hold / or \\." }),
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
    expect(avalonFilesChangedText("restore", restored, null)).toBe(
      "Restored Brief.txt to Files, as its old folder is gone",
    );
    expect(avalonFilesChangedText("restore", { items: [item({})] }, null)).toBe("Restored 1 item");
    expect(
      avalonFilesChangedText("restore", { items: [item({}), item({ id: "F-9" })] }, null),
    ).toBe("Restored 2 items");
    expect(
      avalonFilesChangedText("move", { items: [item({}), item({ id: "F-9" })] }, "Clients"),
    ).toBe("Moved 2 items to Clients");
  });

  it("passes on the host's own words, and a plain sentence for machine text", () => {
    const refusal = (message: string) =>
      avalonFilesRefusal(
        new AvalonChatError({ reason: "invalid_state", message }),
        "That didn't change.",
      );
    expect(refusal("A name can't hold / or \\.")).toBe("A name can't hold / or \\.");
    expect(refusal("EEXIST: rename_failed")).toBe("That didn't change. Check the details.");
  });

  it("names a clash with a name already in the folder, but not the item itself", () => {
    const siblings = [item({ id: "F-2", name: "Brief.txt" }), item({ id: "F-3", name: "Plan.md" })];
    expect(avalonFilesNameTaken(siblings, " Plan.md ", null)).toBe(
      "There's already something called Plan.md in this folder.",
    );
    expect(avalonFilesNameTaken(siblings, "Brief.txt", "F-2")).toBeNull();
    expect(avalonFilesNameTaken(siblings, "plan.md", null)).toBeNull();
  });

  it("refuses a move into the item itself or where it already is; a copy may stay", () => {
    const folder = item({ id: "F-5", kind: "folder", parentId: "F-1" });
    const path = [{ id: "F-1", name: "" }];
    expect(
      avalonFilesPickerProblem(
        [folder],
        { id: "F-6", path: [...path, { id: "F-5", name: "x" }] },
        false,
      ),
    ).toBe("A folder can't go inside itself.");
    expect(avalonFilesPickerProblem([folder], { id: "F-1", path: [] }, false)).toBe(
      "It's already here.",
    );
    expect(avalonFilesPickerProblem([folder], { id: "F-1", path: [] }, true)).toBeNull();
  });

  it("refuses an upload too large for the upload path, or empty, before it leaves the device", () => {
    expect(avalonFilesUploadRefused([{ name: "a.txt", size: 10 }])).toBeNull();
    expect(avalonFilesUploadRefused([{ name: "Film.mov", size: AVALON_FILES_MAX_BYTES + 1 }])).toBe(
      "Film.mov is larger than 50 MB, so nothing was uploaded.",
    );
    expect(avalonFilesUploadRefused([{ name: "Empty.txt", size: 0 }])).toBe(
      "Empty.txt is empty, so nothing was uploaded.",
    );
  });

  it("names who would gain sight, and what Empty Trash deletes", () => {
    const people = (count: number) =>
      Array.from({ length: count }, (_, index) => ({ name: `P${index + 1}` }));
    expect(avalonFilesWiderText([])).toBe(
      "Nobody new can open it there now. People given that place later would.",
    );
    expect(avalonFilesWiderTitle([])).toBe("More people could see this later");
    expect(avalonFilesWidenLabel([])).toBe("Go ahead");
    expect(avalonFilesWiderTitle(people(1))).toBe("More people would see this");
    expect(avalonFilesWidenLabel(people(1))).toBe("Let them see it");
    expect(avalonFilesWiderText(people(1))).toBe("P1 would be able to open it there.");
    expect(avalonFilesWiderText(people(3))).toBe("P1, P2 and P3 would be able to open it there.");
    expect(avalonFilesWiderText(people(5))).toBe(
      "P1, P2 and 3 others would be able to open it there.",
    );
    expect(avalonFilesEmptyTrashDetail(["a.txt"])).toBe(
      "a.txt will be deleted for good. This can't be undone.",
    );
    expect(avalonFilesEmptyTrashDetail(["a", "b", "c", "d", "e"])).toBe(
      "a, b, c and 2 more items will be deleted for good. This can't be undone.",
    );
  });
});

describe("the Owners only switch", () => {
  it("is off on a team item, on where its own label decides, and locked where its folder does", () => {
    expect(avalonFileOwnersOnlySwitch(item({ audience: "team" }))).toEqual({
      checked: false,
      off: null,
    });
    expect(avalonFileOwnersOnlySwitch(item({ audience: "owners", narrower: true }))).toEqual({
      checked: true,
      off: null,
    });
    expect(avalonFileOwnersOnlySwitch(item({ audience: "owners" }))).toEqual({
      checked: true,
      off: "Its folder is owners only.",
    });
  });

  it("is not offered where nobody may change it here: Avalon's own mark, Trash, the top", () => {
    for (const role of ["money", "money.bills", "mail", "found"])
      expect(avalonFileOwnersOnlySwitch(item({ kind: "folder", role, narrower: true }))).toBeNull();
    expect(avalonFileOwnersOnlySwitch(item({ untrusted: true, narrower: true }))).toBeNull();
    // A copy of a Money bill in Company: the host keeps its mark, so there is no switch to refuse.
    expect(
      avalonFileOwnersOnlySwitch(item({ audience: "owners", narrower: true, ownersFixed: true })),
    ).toBeNull();
    // A doc's goes both ways: what an owner shares here they can keep again here.
    expect(avalonFileOwnersOnlySwitch(item({ doc: { key: "D-1" as never } }))).toEqual({
      checked: false,
      off: null,
    });
    expect(
      avalonFileOwnersOnlySwitch(
        item({ doc: { key: "D-1" as never }, audience: "owners", narrower: true }),
      ),
    ).toEqual({ checked: true, off: null });
    expect(
      avalonFileOwnersOnlySwitch(
        item({
          doc: { key: "D-1" as never },
          audience: "owners",
          narrower: true,
          ownersFixed: true,
        }),
      ),
    ).toBeNull();
    expect(
      avalonFileOwnersOnlySwitch(
        item({ trashed: { at: "2026-12-05T10:00:00.000Z", by: { _tag: "system" } } }),
      ),
    ).toBeNull();
    expect(avalonFileOwnersOnlySwitch(item({ parentId: null }))).toBeNull();
  });

  it("says which way it went, from the host's answer", () => {
    const one = (audience: "team" | "owners") =>
      avalonFilesChangedText("ownersOnly", { items: [item({ name: "Pay.txt", audience })] }, null);
    expect(one("owners")).toBe("Made Pay.txt owners only");
    expect(one("team")).toBe("Pay.txt is no longer owners only");
  });
});

describe("a file's kind", () => {
  it("reads an uploaded Markdown file as a Document, as the written docs beside it", () => {
    const kind = (patch: Partial<AvalonFileItem>) => avalonFileRow(item(patch), names, now).kind;
    expect(kind({ name: "Notes.md", mimeType: "application/octet-stream" })).toBe("Document");
    expect(kind({ name: "Notes", mimeType: "text/markdown" })).toBe("Document");
    expect(kind({ name: "Notes.txt", mimeType: "text/plain" })).toBe("File");
  });

  it("tells sheets, documents, sound and video apart by type, then by ending", () => {
    const icon = (name: string, mimeType?: string) =>
      avalonFileRow(item({ name, mimeType }), names, now).icon;
    expect(icon("Rows.csv", "application/vnd.ms-excel")).toBe("sheet");
    expect(icon("Rows.xlsx", "application/octet-stream")).toBe("sheet");
    expect(icon("Terms.docx")).toBe("doc");
    expect(icon("Call.m4a")).toBe("audio");
    expect(icon("Call", "audio/mpeg")).toBe("audio");
    expect(icon("Tour.mov")).toBe("video");
    // A type that says something else wins over a name.
    expect(icon("Page.png", "text/html")).toBe("file");
  });

  it("asks for a tile only of a picture a row may draw", () => {
    const path = (patch: Partial<AvalonFileItem>) =>
      avalonFileTilePath("org" as never, item({ mimeType: "image/png", bytes: 10, ...patch }));
    expect(path({ name: "Bill.png" })).toMatch(
      /^\/api\/avalon\/files\/org\/.+\?avalonTile=256&v=.+$/,
    );
    // Replaced in place, a file keeps its id, name and type: its tile's address still moves on.
    const [was, is] = ["2026-12-05T10:00:00.000Z", "2026-12-05T10:00:01.000Z"];
    expect(path({ name: "Bill.png", changedAt: was })).toBe(
      path({ name: "Bill.png", changedAt: was }),
    );
    expect(path({ name: "Bill.png", changedAt: is })).not.toBe(
      path({ name: "Bill.png", changedAt: was }),
    );
    expect(path({ name: "Bill.png", bytes: 20 * 1024 * 1024 })).toBeNull();
    expect(path({ name: "Mark.svg", mimeType: "image/svg+xml" })).toBeNull();
    expect(path({ name: "Mark.svg" })).toBeNull();
    expect(path({ name: "Notes.txt", mimeType: "text/plain" })).toBeNull();
  });
});
