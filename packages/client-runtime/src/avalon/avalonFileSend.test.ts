import {
  AvalonAgentId,
  AvalonChatId,
  AvalonMemberId,
  AvalonOrgId,
  AvalonPersonId,
  type AvalonChatMember,
  type AvalonChatSummary,
} from "@t3tools/contracts/avalonChat";
import type { AvalonFileItem } from "@t3tools/contracts/avalonFiles";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { describe, expect, it } from "vite-plus/test";

import {
  avalonFileSendable,
  avalonFileSendChats,
  avalonFileSendMaxBytes,
  avalonFileSendToChat,
  type AvalonFileSendOpened,
} from "./avalonFileSend.ts";
import { selectAvalonInboxView } from "./avalonInboxModel.ts";
import type { AvalonDirectory } from "./avalonScreenState.ts";

const MB = 1024 * 1024;
const MAX = 50 * MB;
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const item = (patch: Partial<AvalonFileItem> = {}): AvalonFileItem => ({
  id: "F-2",
  kind: "file",
  name: "Harbourline brief.docx",
  parentId: "F-1",
  audience: "team",
  bytes: 2048,
  mimeType: DOCX,
  changedAt: "2026-12-05T14:02:00.000Z",
  changedBy: { _tag: "person", personId: AvalonPersonId.make("p-maya") },
  ...patch,
});

const bytes = new Uint8Array([80, 75, 3, 4]);

/** Records every step the flow takes, so a test can say what never ran. */
function harness(
  options: {
    readonly cannotOpen?: number | null | "fails";
    readonly opened?: Partial<AvalonFileSendOpened> | { readonly refused: string };
    readonly stageRefuses?: string;
  } = {},
) {
  const steps: string[] = [];
  const staged: Array<{ readonly name: string; readonly body: Uint8Array }> = [];
  const opened = options.opened ?? {};
  return {
    steps,
    staged,
    reach: async () => {
      steps.push("reach");
      if (options.cannotOpen === "fails") throw new Error("older host");
      return options.cannotOpen ?? 0;
    },
    open: async () => {
      steps.push("open");
      if ("refused" in opened) return { _tag: "refused" as const, message: opened.refused };
      return {
        _tag: "open" as const,
        name: "Harbourline brief.docx",
        mimeType: DOCX,
        bytes: bytes.byteLength,
        ...opened,
      };
    },
    fetch: async () => {
      steps.push("fetch");
      return { _tag: "read" as const, body: bytes };
    },
    stage: (file: AvalonFileSendOpened, body: Uint8Array) => {
      steps.push("stage");
      if (options.stageRefuses !== undefined) return options.stageRefuses;
      staged.push({ name: file.name, body });
      return null;
    },
  };
}

const send = (
  run: ReturnType<typeof harness>,
  patch: Partial<AvalonFileItem> = {},
  extra: {
    readonly confirmed?: boolean;
    readonly confirmedCannotOpen?: number | null;
    readonly chat?: string;
    readonly maxBytes?: number;
  } = {},
) =>
  avalonFileSendToChat({
    item: item(patch),
    chat: extra.chat ?? "Rhea",
    confirmed: extra.confirmed ?? false,
    ...(extra.confirmedCannotOpen === undefined
      ? {}
      : { confirmedCannotOpen: extra.confirmedCannotOpen }),
    maxBytes: extra.maxBytes ?? MAX,
    reach: run.reach,
    open: run.open,
    fetch: run.fetch,
    stage: run.stage,
  });

describe("avalonFileSendToChat", () => {
  it("stages one copy with the file's name and bytes when everyone there can open it", async () => {
    const run = harness();
    expect(await send(run)).toEqual({ _tag: "staged" });
    expect(run.staged).toEqual([{ name: "Harbourline brief.docx", body: bytes }]);
    expect(run.steps).toEqual(["reach", "open", "fetch", "stage"]);
  });

  it("asks first when people in the chat can't open it, and reads nothing until the yes", async () => {
    const run = harness({ cannotOpen: 2 });
    expect(await send(run, {}, { chat: "Harbourline project" })).toEqual({
      _tag: "confirm",
      line: "2 people in Harbourline project can't open this file. Sending it gives them a copy.",
      cannotOpen: 2,
    });
    expect(run.steps).toEqual(["reach"]);
    expect(await send(harness({ cannotOpen: 1 }), {}, { chat: "Ops" })).toEqual({
      _tag: "confirm",
      line: "1 person in Ops can't open this file. Sending it gives them a copy.",
      cannotOpen: 1,
    });

    const yes = harness({ cannotOpen: 2 });
    expect(await send(yes, {}, { confirmed: true })).toEqual({ _tag: "staged" });
    expect(yes.steps).toEqual(["open", "fetch", "stage"]);
  });

  it("asks for a team file in a gated folder that the host says some can't open", async () => {
    const run = harness({ cannotOpen: 1 });
    expect((await send(run, { audience: "team" }))._tag).toBe("confirm");
    expect(run.staged).toHaveLength(0);
  });

  it("falls back to asking for an owners-only file when the host can't say who can open it", async () => {
    const owners = harness({ cannotOpen: "fails" });
    expect(await send(owners, { audience: "owners", narrower: true }, { chat: "Ops" })).toEqual({
      _tag: "confirm",
      line: "Only owners can open this file. Sending it gives the people in Ops a copy.",
      cannotOpen: null,
    });
    expect(owners.steps).toEqual(["reach"]);
    const team = harness({ cannotOpen: "fails" });
    expect(await send(team)).toEqual({ _tag: "staged" });
  });

  it("says plainly when the listed size is too large, before asking or reading anything", async () => {
    const run = harness();
    expect(await send(run, { name: "Site walk.mov", bytes: MAX + 1 })).toEqual({
      _tag: "refused",
      message: "Site walk.mov is larger than 50 MB, the most a chat takes, so it wasn't added.",
    });
    expect(run.steps).toEqual([]);
  });

  it("refuses a file that grew past the limit since the list was read, before fetching bytes", async () => {
    const run = harness({ opened: { name: "Brief.docx", bytes: 100 * MB } });
    const outcome = await send(run);
    expect(outcome).toEqual({
      _tag: "refused",
      message: "Brief.docx is larger than 50 MB, the most a chat takes, so it wasn't added.",
    });
    expect(run.steps).toEqual(["reach", "open"]);
  });

  it("takes the limit the chat's message box takes, from the host's upload limit", async () => {
    expect(avalonFileSendMaxBytes(10 * MB)).toBe(10 * MB);
    expect(avalonFileSendMaxBytes(500 * MB)).toBe(MAX);
    expect(avalonFileSendMaxBytes(undefined)).toBe(MAX);
    const run = harness();
    const outcome = await send(
      run,
      { bytes: 20 * MB },
      { maxBytes: avalonFileSendMaxBytes(10 * MB) },
    );
    expect(outcome).toEqual({
      _tag: "refused",
      message:
        "Harbourline brief.docx is larger than 10 MB, the most a chat takes, so it wasn't added.",
    });
    expect(run.steps).toEqual([]);
  });

  it("passes on the host's refusal of a file this person can't open, and stages nothing", async () => {
    const run = harness({ opened: { refused: "This file isn't in Files any more." } });
    expect(await send(run)).toEqual({
      _tag: "refused",
      message: "This file isn't in Files any more.",
    });
    expect(run.steps).toEqual(["reach", "open"]);
  });

  it("says why when the box won't take the copy", async () => {
    const run = harness({ stageRefuses: "That chat's message is full." });
    expect(await send(run)).toEqual({ _tag: "refused", message: "That chat's message is full." });
    expect(run.staged).toHaveLength(0);
  });

  it("re-asks on confirm only when more people lack access than asked, not for a newer file alone", async () => {
    const first = harness({ cannotOpen: 1 });
    const question = await send(first);
    expect(question).toEqual({
      _tag: "confirm",
      line: "1 person in Rhea can't open this file. Sending it gives them a copy.",
      cannotOpen: 1,
    });
    expect(first.staged).toHaveLength(0);

    // More people lack access at confirm: re-ask with current count and stage nothing.
    const wider = harness({ cannotOpen: 2, opened: { name: "New version.docx" } });
    const reasked = await send(
      wider,
      {},
      {
        confirmed: true,
        confirmedCannotOpen: question._tag === "confirm" ? question.cannotOpen : 1,
      },
    );
    expect(reasked).toEqual({
      _tag: "confirm",
      line: "2 people in Rhea can't open this file. Sending it gives them a copy.",
      cannotOpen: 2,
    });
    expect(wider.steps).toEqual(["reach"]);
    expect(wider.staged).toHaveLength(0);

    // Confirming again with the updated count stages cleanly.
    const accepted = harness({ cannotOpen: 2, opened: { name: "New version.docx" } });
    expect(
      await send(
        accepted,
        {},
        {
          confirmed: true,
          confirmedCannotOpen: reasked._tag === "confirm" ? reasked.cannotOpen : 2,
        },
      ),
    ).toEqual({ _tag: "staged" });
    expect(accepted.staged.map((one) => one.name)).toEqual(["New version.docx"]);

    // Newer file version alone with same count: stages without a second question.
    const newerOnly = harness({ cannotOpen: 1, opened: { name: "New version.docx" } });
    expect(await send(newerOnly, {}, { confirmed: true, confirmedCannotOpen: 1 })).toEqual({
      _tag: "staged",
    });
    expect(newerOnly.staged.map((one) => one.name)).toEqual(["New version.docx"]);

    // Fewer people lacking access at confirm: stages without a second question.
    const fewer = harness({ cannotOpen: 0 });
    expect(await send(fewer, {}, { confirmed: true, confirmedCannotOpen: 2 })).toEqual({
      _tag: "staged",
    });
  });

  it("is offered on a file only: never a folder, a doc or something in Trash", () => {
    expect(avalonFileSendable(item())).toBe(true);
    expect(avalonFileSendable(item({ kind: "folder" }))).toBe(false);
    expect(avalonFileSendable(item({ doc: { key: "D-4" as never } }))).toBe(false);
    expect(
      avalonFileSendable(
        item({ trashed: { at: "2026-12-06T00:00:00.000Z", by: { _tag: "system" }, daysLeft: 30 } }),
      ),
    ).toBe(false);
  });
});

describe("avalonFileSendChats", () => {
  const orgId = AvalonOrgId.make("org-1");
  const me = AvalonPersonId.make("p-maya");
  const agent = AvalonAgentId.make("a-cos");
  const member = (chatId: string, principal: AvalonChatMember["principal"]): AvalonChatMember => ({
    orgId,
    memberId: AvalonMemberId.make(`m-${chatId}-${principal._tag}`),
    chatId: AvalonChatId.make(chatId),
    principal,
    role: "member",
    joinedAt: "2026-11-20T00:00:00.000Z",
    leftAt: null,
    mutedUntil: null,
  });
  const chat = (id: string, patch: Partial<AvalonChatSummary> = {}): AvalonChatSummary => ({
    orgId,
    chatId: AvalonChatId.make(id),
    kind: "team_group",
    title: id,
    teamId: null,
    createdAt: "2026-11-20T00:00:00.000Z",
    archivedAt: null,
    members: [member(id, { _tag: "person", personId: me })],
    lastSeq: 1,
    lastMessageAt: "2026-12-10T09:00:00.000Z",
    lastMessage: null,
    unread: 0,
    ...patch,
  });
  const task = (state: "open" | "dropped") => ({
    key: "W-12",
    space: "tasks",
    title: "Brief the client",
    state,
    dueAt: null,
    dueAllDay: false,
    late: false,
    closedAt: null,
  });
  const directory: AvalonDirectory = {
    known: true,
    me: new Set([me]),
    agentNames: new Map([[agent, "Chief of staff"]]),
    retiredAgents: new Set(),
  };

  it("lists people, group and agent chats, never a dropped task's chat or the notices chat", () => {
    const chats = [
      chat("c-person", {
        kind: "direct",
        title: null,
        members: [
          member("c-person", { _tag: "person", personId: me }),
          member("c-person", { _tag: "person", personId: AvalonPersonId.make("p-rhea") }),
        ],
      }),
      chat("c-group"),
      chat("c-agent", {
        kind: "direct",
        title: null,
        members: [
          member("c-agent", { _tag: "person", personId: me }),
          member("c-agent", { _tag: "agent", agentId: agent }),
        ],
      }),
      chat("c-task-open", { task: task("open") }),
      chat("c-task-dropped", { task: task("dropped") }),
      chat(`${STORED_ID.notices}p-maya`),
    ];
    const listed = avalonFileSendChats({
      orgId,
      inbox: selectAvalonInboxView({ chats, waiting: [] }),
      directory,
    }).map((one) => one.chatId);
    expect(new Set(listed)).toEqual(new Set(["c-person", "c-group", "c-agent", "c-task-open"]));
  });
});
