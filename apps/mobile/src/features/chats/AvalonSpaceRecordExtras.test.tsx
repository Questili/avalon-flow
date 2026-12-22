import {
  avalonSpaceChildFields,
  avalonSpaceChildHasMore,
  avalonSpaceChildPage,
  avalonSpaceChildReloadLimit,
  avalonSpaceChildStart,
  avalonSpaceChildWrites,
  avalonSpaceDraftRow,
  avalonSpaceDraftValues,
  type AvalonSpaceChildTable,
} from "@t3tools/client-runtime/avalon/avalonSpaceChildren";
import {
  avalonRecordDiscussChat,
  avalonSpaceActionInputFields,
  avalonSpaceMissingInputs,
  avalonSpaceRecordCollab,
  avalonSpaceRecordExtras,
} from "@t3tools/client-runtime/avalon/avalonSpaceRecordActions";
import { avalonSpaceRecordText } from "@t3tools/client-runtime/avalon/avalonSpaceDisplay";
import {
  EnvironmentId,
  AvalonChatId,
  AvalonOrgId,
  AvalonRecordKey,
  type AvalonSpaceField,
  type AvalonSpaceOpenedRecord,
  type AvalonSpaceRecordBlock,
  type AvalonSpaceRow,
  type AvalonSpaceView,
} from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

// What the phone's record page draws for a custom record: its child tables' pages and forms,
// an action's inputs, and its discussion and steps. The shared hooks that send these are driven
// end to end in apps/web/src/avalon/space/RecordExtras.browser.test.tsx.
const ENV = EnvironmentId.make("env");
const ORG = AvalonOrgId.make("org");
const PARENT = AvalonRecordKey.make("R-8");
const BLOCK: AvalonSpaceRecordBlock = {
  type: "record",
  id: "release",
  list: "list:releases",
  fields: ["title"],
};
const CHECK: AvalonSpaceField = { name: "title", label: "Check", kind: "text", writes: true };
const HOURS: AvalonSpaceField = { name: "hours", label: "Hours", kind: "number", writes: false };
const NOTE: AvalonSpaceField = { name: "note", label: "Note", kind: "text", writes: true };
const FILES: AvalonSpaceField = {
  name: "proof",
  label: "Proof",
  kind: "text",
  writes: true,
  attachment: true,
};

const check = (key: string, rev = 1): AvalonSpaceRow => ({
  key,
  rev,
  values: { title: key },
  can: { edit: true, remove: true },
});

function view(opened: Partial<AvalonSpaceOpenedRecord>, list = BLOCK.list): AvalonSpaceView {
  return {
    space: "launch",
    me: "reader",
    from: "starter",
    rev: 1,
    history: [],
    people: [],
    can: { add: [] },
    body: {
      name: "Launch",
      version: 1,
      pages: [{ id: "details", param: "key", blocks: [{ ...BLOCK, list }] }],
    },
    lists: [
      { list, rows: [], more: 0, fields: [CHECK, NOTE] },
      { list: "list:checks", rows: [], more: 0, fields: [CHECK, HOURS, FILES] },
    ],
    opened: [
      {
        list,
        row: {
          key: PARENT,
          rev: 7,
          values: { title: "Spring collection" },
          can: { edit: true, remove: false },
        },
        ...opened,
      },
    ],
  };
}

const extrasOf = (shown: AvalonSpaceView, list = BLOCK.list) =>
  avalonSpaceRecordExtras(
    {
      view: shown,
      target: { environmentId: ENV, orgId: ORG },
      param: PARENT,
      openKey: PARENT,
      openPage: "details",
      mayChange: true,
    },
    { ...BLOCK, list },
  );

const TABLE: AvalonSpaceChildTable = {
  list: "list:checks",
  childId: "checks:release",
  via: "release",
  label: "Quality checks",
  total: 5,
  fields: [CHECK],
  rows: [check("CK-1")],
};
const page = (rows: ReadonlyArray<AvalonSpaceRow>, nextCursor: string | null) => ({
  rows,
  total: 5,
  nextCursor,
  can: { add: true, edit: false, remove: true },
  editableFields: ["title", "hours", "proof", "gone"],
});

it("shows the record's own child rows first, then pages the host's without repeating one", () => {
  const start = avalonSpaceChildStart(TABLE);
  expect(start.rows).toEqual(TABLE.rows);
  // Until the host answers, there is no cursor to page with and nothing to change.
  expect(avalonSpaceChildHasMore(start)).toBe(false);
  expect(avalonSpaceChildWrites(start)).toBe(false);
  const first = avalonSpaceChildPage(start, page([check("CK-1"), check("CK-2")], "c2"), false);
  expect(first.rows.map((row) => row.key)).toEqual(["CK-1", "CK-2"]);
  expect(avalonSpaceChildHasMore(first)).toBe(true);
  expect(avalonSpaceChildWrites(first)).toBe(true);
  const more = avalonSpaceChildPage(first, page([check("CK-2", 2), check("CK-3")], null), true);
  expect(more.rows.map((row) => [row.key, row.rev])).toEqual([
    ["CK-1", 1],
    ["CK-2", 2],
    ["CK-3", 1],
  ]);
  expect(avalonSpaceChildHasMore(more)).toBe(false);
  // A reload after a change reads what was shown and one more, within the host's page cap.
  expect(avalonSpaceChildReloadLimit(more)).toBe(50);
  expect(avalonSpaceChildReloadLimit({ ...more, rows: Array(120).fill(check("CK-9")) })).toBe(100);
});

it("writes only the host's editable child fields this view can describe, never files", () => {
  const fields = avalonSpaceChildFields(view({}), TABLE, page([], null).editableFields);
  expect(fields).toEqual([CHECK, { ...HOURS, writes: true }]);
  expect(avalonSpaceDraftRow({ title: "New" })).toMatchObject({
    rev: 0,
    values: { title: "New" },
    can: { edit: true, remove: false },
  });
  expect(avalonSpaceDraftValues({ title: "New", hours: null, note: "" })).toEqual({ title: "New" });
});

it("asks for an action's named inputs, requiring the ones it marks", () => {
  const action = {
    id: "ship",
    label: "Ship release",
    requiresConfirm: true,
    inputs: [
      { field: "note", required: true, label: "Release note" },
      { field: "title" },
      { field: "unknown", required: true },
    ],
  };
  const shown = view({ actions: [action] });
  expect(extrasOf(shown).commands?.actions).toEqual([action]);
  const fields = avalonSpaceActionInputFields(action, shown.lists[0]!.fields);
  expect(fields).toEqual([
    { ...NOTE, label: "Release note", required: true },
    { ...CHECK, required: false },
  ]);
  expect(avalonSpaceMissingInputs(fields, { title: "Spring" })).toEqual(["Release note"]);
  expect(avalonSpaceMissingInputs(fields, { note: "Ready" })).toEqual([]);
  // A read-only reader is offered no action at all.
  const [held] = shown.opened!;
  const reader = {
    ...shown,
    opened: [{ ...held!, row: { ...held!.row, can: { edit: false, remove: false } } }],
  };
  expect(extrasOf(reader).commands).toBe(null);
});

it("offers a custom record's discussion and steps as its list turns them on", () => {
  const shown = view({ checklist: [{ title: "Verify time", done: true }] });
  const record = extrasOf(shown).record!;
  expect(record).toMatchObject({
    environmentId: ENV,
    orgId: ORG,
    registerId: "releases",
    key: PARENT,
    rev: 7,
    title: "Spring collection",
    canEdit: true,
  });
  expect(avalonSpaceRecordCollab(record, undefined)).toMatchObject({ discuss: false });
  expect(avalonSpaceRecordCollab(record, { discussion: true }).discuss).toBe(true);
  expect(avalonSpaceRecordCollab(record, { steps: false }).steps).toBe(null);
  // Every step ticked never tells a custom record to be marked done.
  expect(avalonSpaceRecordCollab(record, { steps: true }).steps).toMatchObject({
    count: "1 of 1",
    editable: true,
    allDone: null,
    items: [{ index: 0, title: "Verify time", done: true, label: "Untick: Verify time" }],
  });
  // Steps drawn as boxes are not read again as the record's text.
  const opened = shown.opened![0]!;
  expect(avalonSpaceRecordText(opened, String)).toContain("Verify time");
  expect(avalonSpaceRecordText(opened, String, { steps: false })).not.toContain("Verify time");
  // A host that keeps no checklist for the record shows none.
  expect(avalonSpaceRecordCollab(extrasOf(view({})).record!, { steps: true }).steps).toBe(null);
  // A built-in record keeps its own page's discussion and steps.
  expect(extrasOf(view({}, "work"), "work").record).toBe(null);
});

it("opens the chat a Discuss answer names, and none when the host had none to give", () => {
  const chat = AvalonChatId.make("chat-9");
  expect(
    avalonRecordDiscussChat({ _tag: "chat", created: true, chat: { chatId: chat } } as never),
  ).toBe(chat);
  expect(avalonRecordDiscussChat({ _tag: "direct", chatId: chat } as never)).toBe(chat);
  expect(avalonRecordDiscussChat({ _tag: "solo", agentChatId: chat, agentId: null } as never)).toBe(
    chat,
  );
  expect(avalonRecordDiscussChat({ _tag: "solo", agentChatId: null, agentId: null } as never)).toBe(
    null,
  );
});
