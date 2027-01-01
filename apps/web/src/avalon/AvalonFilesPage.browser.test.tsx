import { AvalonChatError, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonFileItem } from "@t3tools/contracts/avalonFiles";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const state = vi.hoisted(() => ({
  items: [] as Array<unknown>,
  trashRevision: undefined as string | undefined,
  refresh: () => {},
  recent: [] as Array<AvalonFileItem>,
  calls: [] as Array<{ readonly name: string; readonly input: unknown }>,
  answer: (_name: string, _input: unknown): unknown => null,
  inboxFails: false,
  refreshInbox: () => {},
}));

vi.mock(import("./useAvalonFiles"), async () => {
  const Effect = await import("effect/Effect");
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const Schema = await import("effect/Schema");
  const { AvalonChatError: Refusal } = await import("@t3tools/contracts/avalonChat");
  const isRefusal = Schema.is(Refusal);
  const command = (name: string) => ({
    label: name,
    run: (_registry: unknown, target: { readonly input: unknown }) =>
      Effect.suspend(() => {
        state.calls.push({ name, input: target.input });
        const answer = state.answer(name, target.input);
        if (answer instanceof Promise) return Effect.promise(() => answer);
        return isRefusal(answer) ? Effect.fail(answer) : Effect.succeed(answer);
      }),
    permissionAtom: () => Atom.make(true),
  });
  const listed = Atom.make(() =>
    AsyncResult.success({
      folder: {
        id: "F-1",
        kind: "folder",
        name: "Spring campaign",
        parentId: "F-0",
        audience: "team",
        changedAt: "2026-12-05T10:00:00.000Z",
        changedBy: { _tag: "system" },
      },
      path: [{ id: "F-0", name: "" }],
      items: state.items,
      trashRevision: state.trashRevision,
    }),
  );
  const { appAtomRegistry } = await import("../rpc/atomRegistry");
  state.refresh = () => appAtomRegistry.refresh(listed);
  const commands = [
    "get",
    "search",
    "makeFolder",
    "upload",
    "move",
    "copy",
    "rename",
    "trash",
    "reach",
  ];
  const recent = Atom.make(() => AsyncResult.success({ items: state.recent }));
  const avalonFiles = {
    list: ({ input }: { input: { view?: string } }) => (input.view === "recent" ? recent : listed),
    ...Object.fromEntries(
      [...commands, "restore", "emptyTrash", "undo", "bringBack", "label", "setAudience"].map(
        (name) => [name, command(name)],
      ),
    ),
  } as never;
  const { makeAvalonFilesHooks } =
    await import("@t3tools/client-runtime/avalon/react/avalonFilesHooks");
  const { useAtomCommand } = await import("../state/use-atom-command");
  const { avalonClient } = await import("./avalonClient");
  const hooks = makeAvalonFilesHooks({ useAtomCommand, avalonClient }, avalonFiles, {
    saved: Atom.make(null),
    save: () => {},
  });
  return {
    avalonFiles,
    useAvalonFilesChanges: hooks.useAvalonFilesChanges,
    useAvalonFilesDisplay: hooks.useAvalonFilesDisplay,
    useAvalonRecentFiles: hooks.useAvalonRecentFiles,
    useAvalonFilesSearch: hooks.useAvalonFilesSearch,
    useAvalonFolderReaders: () => null,
    uploadAvalonFile: (async () => {
      throw new Error("not in this test");
    }) as never,
  };
});

vi.mock(import("./avalonClient"), async (importOriginal) => {
  const real = await importOriginal();
  const Cause = await import("effect/Cause");
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const me = { _tag: "person", personId: "p-maya" };
  const chat = (chatId: string, title: string) => ({
    orgId: "org-1",
    chatId,
    kind: "team_group",
    title,
    teamId: null,
    createdAt: "2026-11-20T00:00:00.000Z",
    archivedAt: null,
    members: [
      {
        orgId: "org-1",
        chatId,
        memberId: `m-${chatId}`,
        principal: me,
        role: "member",
        joinedAt: "2026-11-20T00:00:00.000Z",
        leftAt: null,
        mutedUntil: null,
      },
    ],
    lastSeq: 1,
    lastMessageAt: "2026-12-10T09:00:00.000Z",
    lastMessage: null,
    unread: 0,
  });
  const inbox = Atom.make(() =>
    state.inboxFails
      ? AsyncResult.failure(Cause.fail(new Error("socket closed")))
      : AsyncResult.success({
          value: { chats: [chat("c-design", "Design team")], waiting: [] },
          live: true,
          savedAt: null,
        }),
  );
  const { appAtomRegistry } = await import("../rpc/atomRegistry");
  state.refreshInbox = () => appAtomRegistry.refresh(inbox);
  const allowed = Atom.make(true);
  const refused = Atom.make(false);
  const people = Atom.make(() =>
    AsyncResult.success({ people: [{ personId: "p-maya", displayName: "Maya Rossi" }] }),
  );
  return {
    ...real,
    avalonClient: {
      ...real.avalonClient,
      inbox: () => inbox,
      people: () => people,
      send: { ...real.avalonClient.send, permissionAtom: () => allowed },
      docStartWhatWeSell: {
        ...real.avalonClient.docStartWhatWeSell,
        permissionAtom: () => refused,
      },
    },
  } as never;
});
vi.mock(import("@t3tools/client-runtime/avalon/avalonScreenState"), async (importOriginal) => ({
  ...(await importOriginal()),
  avalonDirectory: (() => ({
    known: true,
    me: new Set(["p-maya"]),
    agentNames: new Map(),
    retiredAgents: new Set(),
  })) as never,
}));

import "~/index.css";
import { render } from "../../test/render";
import { ToastProvider } from "../components/ui/toast";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonFilesPage } from "./AvalonFilesPage";

const file = (id: string, name: string): AvalonFileItem => ({
  id,
  kind: "file",
  name,
  parentId: "F-1",
  audience: "team",
  bytes: 46,
  mimeType: "text/plain",
  changedAt: "2026-12-05T10:00:00.000Z",
  changedBy: { _tag: "person", personId: AvalonPersonId.make("p-maya") },
});

function setup(answer: (name: string, input: unknown) => unknown) {
  state.inboxFails = false;
  state.items = [file("F-2", "Brief.txt"), file("F-3", "Plan.md")];
  state.recent = [];
  state.trashRevision = undefined;
  state.calls = [];
  state.answer = answer;
}

const filesPage = (
  folderId: string | null = "F-1",
  onOpenFile: (id: string) => void = () => {},
  trash = false,
) => (
  <AppAtomRegistryProvider>
    <ToastProvider>
      <AvalonFilesPage
        environmentId={EnvironmentId.make("env-1")}
        orgId={AvalonOrgId.make("org-1")}
        folderId={folderId}
        trash={trash}
        onOpenFolder={() => {}}
        onOpenTrash={() => {}}
        onOpenDoc={() => {}}
        onOpenFile={onOpenFile}
        selected={null}
        hidden={false}
      />
    </ToastProvider>
  </AppAtomRegistryProvider>
);

it("only confirms the Trash page the owner saw, even after a live refresh", async () => {
  setup(() => ({ removed: 1 }));
  state.items = [file("F-2", "First.txt")];
  await using _screen = await render(filesPage(null, undefined, true));
  const empty = page.getByRole("button", { name: "Empty Trash" });
  await expect.element(page.getByText("First.txt", { exact: true })).toBeVisible();
  expect(empty.elements()).toHaveLength(0);
  state.trashRevision = "a".repeat(64);
  state.refresh();
  await userEvent.click(empty);
  state.items = [file("F-3", "Second.txt")];
  state.trashRevision = "b".repeat(64);
  state.refresh();
  await expect.element(page.getByText("Second.txt", { exact: true })).toBeInTheDocument();
  await expect.element(page.getByText(/First.txt will be deleted/)).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Delete for good" }));
  expect(state.calls).toEqual([
    { name: "emptyTrash", input: { orgId: "org-1", count: 1, trashRevision: "a".repeat(64) } },
  ]);
});

it("keeps Recent files actions when switching between list and grid", async () => {
  setup(() => ({ hits: [] }));
  state.recent = [
    file("F-3", "Plan.md"),
    ...["Brief.txt", "Photo.jpg", "Notes.md", "More.txt"].map((name, i) => ({
      ...file(`F-${i + 4}`, name),
      parentId: "F-9",
    })),
  ];
  const opened: string[] = [];
  await using _screen = await render(filesPage(null, (id) => opened.push(id)));
  const recent = page.getByRole("region", { name: "Recent files" });
  const browse = page.getByRole("region", { name: "Browse" });
  const layouts = () =>
    [recent, browse].map(
      (section) => getComputedStyle(section.getByRole("list").element()).display,
    );
  await expect.element(recent).toBeVisible();
  expect(recent.getByRole("listitem").elements()).toHaveLength(3);
  expect(recent.getByText("Plan.md").elements()).toHaveLength(0);
  await userEvent.click(page.getByRole("button", { name: "Grid view" }));
  expect(layouts()).toEqual(["grid", "grid"]);
  await userEvent.click(recent.getByRole("button", { name: "Show more" }));
  await expect.element(recent.getByText("More.txt")).toBeVisible();
  await userEvent.click(recent.getByRole("button", { name: "More actions for Brief.txt" }));
  await expect.element(page.getByRole("menuitem", { name: "Rename" })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect
    .element(browse.getByRole("button", { name: "More actions for Brief.txt" }))
    .toBeVisible();
  await userEvent.click(recent.getByText("Brief.txt"));
  await userEvent.click(page.getByRole("button", { name: /Sort by/ }));
  await userEvent.click(page.getByRole("menuitemradio", { name: "Name Z–A" }));
  await expect.element(browse.getByRole("listitem").first()).toHaveTextContent("Plan.md");
  await userEvent.click(browse.getByText("Brief.txt"));
  expect(opened).toEqual(["F-4", "F-2"]);
  await userEvent.click(page.getByRole("button", { name: "List view" }));
  expect(layouts()).toEqual(["flex", "flex"]);
  await userEvent.fill(page.getByRole("searchbox"), "Brief");
  await expect.element(recent).not.toBeInTheDocument();
  await expect.element(page.getByText("No files match that name.")).toBeVisible();
});

describe("Files, rename", () => {
  it("says a clash before asking, the host's refusal in its words, then offers Undo", async () => {
    setup((name, input) => {
      if (name === "undo") return { _tag: "changed", batchId: "b-2", items: [] };
      const wanted = (input as { readonly name: string }).name;
      if (wanted.includes("/"))
        return new AvalonChatError({
          reason: "invalid_state",
          message: "A name can't hold / or \\.",
        });
      return { _tag: "changed", batchId: "b-1", items: [file("F-2", wanted)] };
    });
    await using _screen = await render(filesPage());
    await userEvent.click(page.getByRole("button", { name: "More actions for Brief.txt" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Rename" }));
    const field = page.getByRole("textbox", { name: "Name" });

    await userEvent.fill(field, "Plan.md");
    await userEvent.keyboard("{Enter}");
    await expect
      .element(page.getByText("There's already something called Plan.md in this folder."))
      .toBeVisible();
    expect(state.calls).toEqual([]);

    await userEvent.fill(field, "Brief/final.txt");
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("A name can't hold / or \\.")).toBeVisible();

    await userEvent.fill(field, "Final brief.txt");
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("Renamed to Final brief.txt")).toBeVisible();
    await expect.element(field).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Undo" }));
    await expect.element(page.getByText("Undone")).toBeVisible();
    expect(state.calls.map((call) => call.name)).toEqual(["rename", "rename", "undo"]);
    expect(state.calls.at(-1)?.input).toEqual({ orgId: "org-1", batchId: "b-1" });
  });

  it("hides refused doc actions, shows Owners only for a narrowed doc, and pluralizes 1 restored item", async () => {
    const restrictedDoc: AvalonFileItem = {
      ...file("F-10", "Company playbook.md"),
      doc: { key: "D-10" as never, can: { rename: false, move: false, trash: false } },
    };
    const narrowedDoc: AvalonFileItem = {
      ...file("F-11", "Private note.md"),
      audience: "owners",
      narrower: true,
      doc: { key: "D-11" as never },
    };
    setup((name) =>
      name === "restore" ? { _tag: "changed", batchId: "b-r1", items: [narrowedDoc] } : null,
    );
    state.items = [
      restrictedDoc,
      narrowedDoc,
      {
        ...file("F-12", "Trashed doc.md"),
        doc: { key: "D-12" as never },
        trashed: { at: "2026-12-05T10:00:00.000Z", by: { _tag: "system" }, daysLeft: 29 },
      },
    ];
    await using _screen = await render(filesPage());
    // With rename, move and trash all refused, the doc's menu holds only a copy of it, for who holds Files.
    await userEvent.click(
      page.getByRole("button", { name: "More actions for Company playbook.md" }),
    );
    await expect.element(page.getByRole("menuitem", { name: "Make a copy" })).toBeVisible();
    expect(
      [...document.querySelectorAll("[role^=menuitem]")].map((one) => one.textContent?.trim()),
    ).toEqual(["Make a copy"]);
    await userEvent.keyboard("{Escape}");
    // Narrowed doc offers the Owners only switch (checked) to an owner.
    await userEvent.click(page.getByRole("button", { name: "More actions for Private note.md" }));
    await expect.element(page.getByRole("menuitemcheckbox", { name: "Owners only" })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    // Restoring 1 doc without `placed` reads "Restored 1 item", not "Restored 1 items".
    await userEvent.click(page.getByRole("button", { name: "Restore" }));
    await expect.element(page.getByText("Restored 1 item")).toBeVisible();
  });
});

describe("Files, search", () => {
  it("keeps the newest search's results when an older one answers last", async () => {
    let answerOlder = (_value: unknown) => {};
    const older = new Promise((resolve) => {
      answerOlder = resolve;
    });
    const hitsFor = (name: string) => ({ hits: [{ item: file("F-9", name), path: [] }] });
    setup((name, input) => {
      if (name !== "search") return null;
      return (input as { readonly query: string }).query === "Brief" ? older : hitsFor("Plan.md");
    });
    await using _screen = await render(filesPage());
    const field = page.getByRole("searchbox", { name: "Search files by name" });

    await userEvent.fill(field, "Brief");
    await expect.poll(() => state.calls.length).toBe(1);
    await userEvent.fill(field, "Plan");
    await expect.element(page.getByText("Plan.md")).toBeVisible();
    answerOlder(hitsFor("Brief.txt"));
    await older;

    await userEvent.click(page.getByRole("button", { name: "More actions for Plan.md" }));
    await expect.element(page.getByRole("menuitem", { name: "Rename" })).toBeVisible();
    expect(state.calls.map((call) => call.input)).toEqual([
      { orgId: "org-1", query: "Brief", limit: 50 },
      { orgId: "org-1", query: "Plan", limit: 50 },
    ]);
  });

  it("asks again after a change made from a hit", async () => {
    const hitsFor = (name: string) => ({ hits: [{ item: file("F-9", name), path: [] }] });
    setup((name) => {
      if (name === "trash") return { _tag: "changed", batchId: "b-3", items: [] };
      const asked = state.calls.filter((call) => call.name === "search").length;
      return asked === 1 ? hitsFor("Plan.md") : { hits: [] };
    });
    await using _screen = await render(filesPage());
    await userEvent.fill(page.getByRole("searchbox", { name: "Search files by name" }), "Plan");
    await expect.element(page.getByText("Plan.md")).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "More actions for Plan.md" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Move to Trash" }));
    await expect.element(page.getByText("Plan.md")).not.toBeInTheDocument();
    expect(state.calls.map((call) => call.name)).toEqual(["search", "trash", "search"]);
  });
});

describe("Files, send to chat", () => {
  const openSend = async () => {
    await userEvent.click(page.getByRole("button", { name: "More actions for Brief.txt" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Send to chat" }));
  };

  it("says the chat list didn't load and offers Try again instead of loading forever", async () => {
    setup(() => null);
    state.inboxFails = true;
    await using _screen = await render(filesPage());
    await openSend();
    await expect.element(page.getByText(/Couldn't load your chats/)).toBeVisible();
    expect(page.getByText("Loading chats…").elements()).toHaveLength(0);
    state.inboxFails = false;
    await userEvent.click(page.getByRole("button", { name: "Try again" }));
    await expect.element(page.getByRole("button", { name: "Design team" })).toBeVisible();
  });

  it("asks before people who can't open the file get a copy, and Back stages nothing", async () => {
    setup((name) =>
      name === "reach"
        ? {
            files: [
              {
                id: "F-2",
                cannotOpen: [
                  { personId: "p-ravi", name: "Ravi" },
                  { personId: "p-guest", name: "Guest" },
                ],
              },
            ],
          }
        : null,
    );
    await using _screen = await render(filesPage());
    await openSend();
    await userEvent.click(page.getByRole("button", { name: "Design team" }));
    await expect
      .element(
        page.getByText(
          "2 people in Design team can't open this file. Sending it gives them a copy.",
        ),
      )
      .toBeVisible();
    expect(state.calls).toEqual([
      { name: "reach", input: { orgId: "org-1", chatId: "c-design", ids: ["F-2"] } },
    ]);
    await userEvent.click(page.getByRole("button", { name: "Back" }));
    expect(state.calls.map((call) => call.name)).toEqual(["reach"]);
    await expect.element(page.getByRole("button", { name: "Design team" })).toBeVisible();
  });
});
