import {
  EnvironmentId,
  AvalonAgentId,
  AvalonListId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordId,
  AvalonRecordKey,
  type AvalonRecordDetail,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

// The host: the task as read, what each update was sent, and a refusal it answers with when set.
const host = vi.hoisted(() => ({
  item: null as unknown,
  updates: [] as Array<Record<string, unknown>>,
  confirms: [] as Array<Record<string, unknown>>,
  ticks: [] as Array<Record<string, unknown>>,
  looked: [] as Array<Record<string, unknown>>,
  refuse: null as string | null,
  /** Who Work can name, beyond the reader; set by a test that puts people on a task. */
  people: [] as Array<{ readonly personId: string; readonly displayName: string }>,
}));

vi.mock(import("./useAvalonWork"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonWork: (() => ({
    _tag: "ready",
    live: { seq: 1, summary: null },
    stale: false,
  })) as never,
  useAvalonWorkDirectory: (() => ({
    people: host.people.length === 0 ? null : host.people,
    names: {
      people: new Map([
        ["rhea", "Rhea"],
        ...host.people.map((one) => [one.personId, one.displayName] as const),
      ]),
      agents: new Map([[AvalonAgentId.make("chief"), "Chief of staff"]]),
      me: AvalonPersonId.make("rhea"),
      zone: "UTC",
      readerZone: "UTC",
    },
  })) as never,
  useAvalonWorkItemWatch: () => {},
}));
vi.mock(import("./useAvalonPlaces"), () => ({
  useAvalonDestinations: (() => ({
    destinations: ["chats", "tasks", "money", "clients", "docs"],
    known: true,
  })) as never,
}));
vi.mock(import("./useAvalonMoney"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonAskAgent: () => null,
  useAvalonLists: (() => ({ state: { _tag: "loading" } })) as never,
}));
vi.mock(import("./useAvalonHost"), async (importOriginal) => ({
  ...(await importOriginal()),
  avalonHostConnected: () => true,
}));
// The list's own reads are its tests'; here the task is opened by its address.
vi.mock(import("./AvalonWorkTasks"), async (importOriginal) => ({
  ...(await importOriginal()),
  AvalonWorkTaskList: (() => <ul />) as never,
}));
vi.mock(import("./avalonClient"), async (importOriginal) => {
  const { commandRun } = await import("../../test/commandRun");
  const real = await importOriginal();
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const { AvalonChatError: Refused } = await import("@t3tools/contracts");
  const allowed = Atom.make(true);
  const workItem = Atom.make(() => AsyncResult.success(host.item));
  const inbox = Atom.make(() =>
    AsyncResult.success({ value: { chats: [] }, live: true, savedAt: null }),
  );
  return {
    ...real,
    avalonClient: {
      ...real.avalonClient,
      workItem: () => workItem,
      inbox: () => inbox,
      workDiscuss: { ...real.avalonClient.workDiscuss, permissionAtom: () => allowed },
      workAssign: { ...real.avalonClient.workAssign, permissionAtom: () => allowed },
      workConfirm: {
        label: "test:workConfirm",
        permissionAtom: () => allowed,
        run: commandRun(
          async (_registry: unknown, { input }: { readonly input: Record<string, unknown> }) => {
            host.confirms.push(input);
            return AsyncResult.success({
              ...(host.item as AvalonRecordDetail),
              confirmed: true,
              rev: Number(input.rev) + 1,
            });
          },
        ),
      },
      workUpdate: {
        label: "test:workUpdate",
        permissionAtom: () => allowed,
        run: commandRun(
          async (_registry: unknown, { input }: { readonly input: Record<string, unknown> }) => {
            host.updates.push(input);
            if (host.refuse !== null)
              return AsyncResult.failure(
                Cause.fail(new Refused({ reason: "not_allowed", message: host.refuse })),
              );
            const { orgId: _org, key: _key, rev, ...changed } = input;
            return AsyncResult.success({
              ...(host.item as AvalonRecordDetail),
              ...changed,
              rev: Number(rev) + 1,
            });
          },
        ),
      },
      workTickStep: {
        label: "test:workTickStep",
        permissionAtom: () => allowed,
        run: commandRun(
          async (_registry: unknown, { input }: { readonly input: Record<string, unknown> }) => {
            host.ticks.push(input);
            const item = host.item as AvalonRecordDetail;
            const checklist = (item.checklist ?? []).map((step, index) =>
              index === input.index ? { ...step, done: input.done === true } : step,
            );
            return AsyncResult.success({ ...item, checklist, rev: item.rev + 1 });
          },
        ),
      },
      workLooked: {
        label: "test:workLooked",
        permissionAtom: () => allowed,
        run: commandRun(
          async (_registry: unknown, { input }: { readonly input: Record<string, unknown> }) => {
            host.looked.push(input);
            return AsyncResult.success({});
          },
        ),
      },
    } as never,
  };
});

import "~/index.css";
import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonListSectionPage } from "./AvalonListSection";
import { AvalonPlaceView } from "./AvalonPlaceView";

const orgId = AvalonOrgId.make("ambermill");
const rhea = { _tag: "person", personId: AvalonPersonId.make("rhea") } as const;

// Each test opens its own task: answers the host gave are shared by every screen on the page.
function setup(key: string, refuse: string | null, extra: Partial<AvalonRecordDetail> = {}) {
  const item: AvalonRecordDetail = {
    recordId: AvalonRecordId.make(`rec-${key}`),
    orgId,
    key: AvalonRecordKey.make(key),
    title: "Book the Ambermill van",
    state: "open",
    waitingOn: null,
    owner: rhea,
    category: null,
    side: "ours",
    dueAt: null,
    dueAllDay: false,
    late: false,
    confirmed: true,
    sensitive: false,
    working: false,
    pullRequest: null,
    rev: 4,
    createdAt: "2026-11-09T09:00:00.000Z",
    updatedAt: "2026-11-15T09:00:00.000Z",
    closedAt: null,
    notes: "For the Saturday fair.",
    source: { chatId: null, messageId: null },
    assignedBy: rhea,
    assignedAt: "2026-11-09T09:00:00.000Z",
    createdBy: rhea,
    links: [],
    changes: [],
    seq: 4,
    ...extra,
  } as unknown as AvalonRecordDetail;
  host.item = item;
  host.updates = [];
  host.confirms = [];
  host.ticks = [];
  host.looked = [];
  host.refuse = refuse;
  host.people = [];
  return item;
}

const screen = (key: string, onOpenKey: (key: AvalonRecordKey | null) => void = () => {}) =>
  render(
    <AppAtomRegistryProvider>
      <AvalonPlaceView
        environmentId={EnvironmentId.make("env-1")}
        orgId={orgId}
        place="tasks"
        tab="clients"
        onTab={() => {}}
        record={null}
        onGo={() => {}}
        openKey={AvalonRecordKey.make(key)}
        onOpenKey={onOpenKey}
        dialog={null}
        onDialog={() => {}}
        docLink={() => ""}
      />
    </AppAtomRegistryProvider>,
    { router: "/avalon/env-1/ambermill/tasks" },
  );

async function retitle(title: string) {
  await userEvent.click(page.getByRole("button", { name: "More", exact: true }));
  await userEvent.click(page.getByRole("menuitem", { name: "Rename the task" }));
  const box = page.getByRole("textbox", { name: "Title" });
  await userEvent.clear(box);
  await userEvent.type(box, title);
  return box;
}

it("keeps a list section's entry visible in the side pane and on the full page", async () => {
  await page.viewport(1440, 900);
  const list = AvalonListId.make("bookings");
  const item = setup("B-31", null, { list });
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <AvalonListSectionPage
        environmentId={EnvironmentId.make("env-1")}
        orgId={orgId}
        list={list}
        openKey={item.key}
        onOpenKey={() => {}}
        onOpenClient={() => {}}
        onOpenProject={() => {}}
        onOpenDoc={() => {}}
        onGone={() => {}}
      />
    </AppAtomRegistryProvider>,
  );
  const entry = page.getByRole("region", { name: item.key });
  const title = entry.getByRole("heading", { name: item.title });
  await expect.element(title).toBeVisible();
  await expect.element(entry.getByRole("button", { name: /^Close / })).toBeVisible();
  await page.viewport(600, 900);
  await expect.element(page.getByRole("button", { name: /^Back to / })).toBeVisible();
  await expect.element(title).toBeVisible();
});

it("opens a list entry from Tasks in the record pane without a modal", async () => {
  await page.viewport(1440, 900);
  const item = setup("B-32", null, { list: AvalonListId.make("bookings") });
  await using _screen = await screen(item.key);
  const entry = page.getByRole("region", { name: item.key });
  await expect.element(entry.getByRole("heading", { name: item.title })).toBeVisible();
  expect(page.getByRole("dialog").elements()).toHaveLength(0);
});

describe("changing a task from its sheet", () => {
  it("saves the edited title at the revision it was read at, then a double click marks it done once", async () => {
    await page.viewport(1440, 900);
    setup("T-41", null);
    await using _screen = await screen("T-41");

    await retitle("Book the Ambermill van and driver");
    await userEvent.click(page.getByRole("button", { name: "Save" }));
    await expect.element(page.getByRole("textbox", { name: "Title" })).not.toBeInTheDocument();
    expect(host.updates).toEqual([
      { orgId, key: "T-41", rev: 4, title: "Book the Ambermill van and driver" },
    ]);

    await userEvent.dblClick(page.getByRole("button", { name: "Mark done" }).first());
    await expect.element(page.getByRole("button", { name: "Reopen" }).first()).toBeVisible();
    expect(host.updates.slice(1)).toEqual([{ orgId, key: "T-41", rev: 5, state: "done" }]);
    // From the keyboard, each button that gives way leaves focus on the title, not the page.
    const title = page.getByRole("heading", { name: /^Book the Ambermill van/, level: 2 });
    for (const [press, next] of [
      ["Reopen", "Mark done"],
      ["Mark done", "Reopen"],
    ] as const) {
      page.getByRole("button", { name: press }).first().element().focus();
      await userEvent.keyboard("{Enter}");
      await expect.element(page.getByRole("button", { name: next }).first()).toBeVisible();
      await expect.element(title).toHaveFocus();
    }
  });

  it("edits the brief where it stands, keeping the title, with Save and Cancel beside it", async () => {
    await page.viewport(1440, 900);
    setup("T-45", null);
    await using _screen = await screen("T-45");

    await userEvent.click(page.getByRole("button", { name: "Edit the brief" }));
    const brief = page.getByRole("textbox", { name: "Brief" });
    await expect.element(brief).toHaveValue("For the Saturday fair.");
    await expect
      .element(page.getByRole("heading", { name: "Book the Ambermill van", level: 2 }))
      .toBeVisible();
    expect(page.getByRole("textbox", { name: "Title" }).elements()).toHaveLength(0);
    await userEvent.click(page.getByRole("button", { name: "Cancel" }));
    await expect.element(brief).not.toBeInTheDocument();
    expect(host.updates).toEqual([]);

    await userEvent.click(page.getByRole("button", { name: "Edit the brief" }));
    await userEvent.clear(brief);
    await userEvent.type(brief, "For the Saturday fair, back by six.");
    await userEvent.click(page.getByRole("button", { name: "Save" }));
    await expect.element(brief).not.toBeInTheDocument();
    expect(host.updates).toEqual([
      { orgId, key: "T-45", rev: 4, notes: "For the Saturday fair, back by six." },
    ]);
  });

  it("shows the host's refusal and keeps the title as typed", async () => {
    await page.viewport(1440, 900);
    setup("T-42", "Only Rhea can change this task.");
    await using _screen = await screen("T-42");

    const box = await retitle("Book the Ambermill van and driver");
    await userEvent.click(page.getByRole("button", { name: "Save" }));
    await expect.element(page.getByText("Only Rhea can change this task.")).toBeVisible();
    await expect.element(box).toHaveValue("Book the Ambermill van and driver");
  });

  it("ticks a step by its box without a revision, and marks the task urgent from More", async () => {
    await page.viewport(1440, 900);
    const can = {
      states: ["done"],
      edit: true,
      party: true,
      project: true,
      clearProject: true,
      give: true,
      takeBack: false,
      mark: true,
      unmark: true,
      share: false,
      confirm: false,
    } as const;
    setup("T-43", null, {
      can: { ...can, states: [...can.states] },
      checklist: [
        { title: "Fields and states", done: true },
        { title: "Wireframe", done: false },
      ],
      steps: { done: 1, of: 2 },
    });
    await using _screen = await screen("T-43");

    await expect.element(page.getByText("Steps · 1 of 2")).toBeVisible();
    await userEvent.click(page.getByRole("checkbox", { name: "Tick: Wireframe" }));
    await expect.element(page.getByRole("checkbox", { name: "Untick: Wireframe" })).toBeChecked();
    expect(host.ticks).toEqual([{ orgId, key: "T-43", index: 1, title: "Wireframe", done: true }]);
    await expect
      .element(page.getByText("Every step is ticked. Mark the task done when it's finished."))
      .toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "More", exact: true }));
    await userEvent.click(page.getByRole("menuitem", { name: "More details" }));
    await userEvent.click(page.getByRole("switch", { name: "Urgent" }));
    await expect.element(page.getByRole("switch", { name: "Urgent" })).toBeChecked();
    expect(host.updates).toEqual([{ orgId, key: "T-43", rev: 5, urgent: true }]);
  });

  it("puts someone on a task beside its holder, takes them off, and the reader leaves it", async () => {
    await page.viewport(1440, 900);
    const dev = { _tag: "person", personId: AvalonPersonId.make("dev") } as const;
    const meera = { _tag: "person", personId: AvalonPersonId.make("meera") } as const;
    setup("T-44", null, {
      owner: dev,
      alsoOn: [rhea],
      can: {
        states: ["done"],
        edit: true,
        party: true,
        project: true,
        clearProject: true,
        give: true,
        takeBack: false,
        mark: true,
        unmark: true,
        share: false,
        confirm: false,
      },
    });
    host.people = [
      { personId: "dev", displayName: "Dev Malhotra" },
      { personId: "meera", displayName: "Meera Rao" },
    ];
    const opened = vi.fn();
    await using _screen = await screen("T-44", opened);

    // The holder isn't offered, nor whoever is already on it. From the keyboard it is a
    // searchable list, not a menu: Escape gives focus back, typing narrows, Enter picks.
    await userEvent.click(page.getByRole("button", { name: "More", exact: true }));
    await userEvent.click(page.getByRole("menuitem", { name: "More details" }));
    const add = page.getByRole("combobox", { name: "Put someone on it" });
    await expect.element(add).toBeVisible();
    add.element().focus();
    await userEvent.keyboard("{Enter}");
    await expect
      .element(page.getByRole("combobox", { name: "Search people and agents" }))
      .toHaveFocus();
    expect(document.querySelector('[role="menu"]')).toBeNull();
    await expect.element(page.getByRole("option", { name: /^Meera Rao/ })).toBeVisible();
    expect(page.getByRole("option", { name: /^Dev Malhotra/ }).query()).toBeNull();
    await userEvent.keyboard("{Escape}");
    await expect.element(add).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("Mee{Enter}");
    await expect.element(page.getByText("Meera Rao is on it.")).toBeVisible();
    await vi.waitFor(() => expect(document.body.textContent).toContain("Meera Rao chosen"));
    expect(host.updates).toEqual([{ orgId, key: "T-44", rev: 4, alsoOn: [rhea, meera] }]);

    await userEvent.click(page.getByRole("button", { name: "Take Meera off it" }));
    await expect.element(page.getByText("Meera Rao is off it.")).toBeVisible();
    expect(host.updates.slice(1)).toEqual([{ orgId, key: "T-44", rev: 5, alsoOn: [rhea] }]);

    // Leaving may hide the task from the reader, so the sheet closes and the list says so.
    await userEvent.click(page.getByRole("button", { name: "Leave this task" }));
    await vi.waitFor(() => expect(opened.mock.calls.at(-1)?.[0]).toBeNull());
    expect(host.updates.slice(2)).toEqual([{ orgId, key: "T-44", rev: 6, alsoOn: [] }]);
  });

  it("gives a suggested task from ⋯ through a searchable list under ⋯", async () => {
    await page.viewport(1440, 900);
    setup("T-49", null, { confirmed: false });
    await using _screen = await screen("T-49");

    await userEvent.click(page.getByRole("button", { name: "More", exact: true }));
    await userEvent.click(page.getByRole("menuitem", { name: /^Give/ }));
    const search = page.getByRole("combobox", { name: "Search people and agents" });
    await expect.element(search).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("button", { name: "More", exact: true })).toHaveFocus();
  });

  it("shows changes since the last look, including by the reader's agent, and posts looked once when visible", async () => {
    await page.viewport(1440, 900);
    const meera = { _tag: "person", personId: AvalonPersonId.make("meera") } as const;
    const chief = { _tag: "agent", agentId: AvalonAgentId.make("chief") } as const;
    setup("T-45", null, {
      lookedAt: "2026-11-10T09:00:00.000Z",
      updatedAt: "2026-11-15T09:00:00.000Z",
      changes: [
        {
          seq: 5,
          at: "2026-11-15T09:00:00.000Z",
          by: chief,
          via: "lead",
          askedBy: rhea.personId,
          kind: "updated",
          fields: [{ field: "state", from: "open", to: "doing" }],
        },
        {
          seq: 4,
          at: "2026-11-14T09:00:00.000Z",
          by: meera,
          via: "owner",
          kind: "updated",
          fields: [{ field: "title", from: "Old", to: "Book the Ambermill van" }],
        },
      ],
    });
    host.people = [{ personId: "meera", displayName: "Meera" }];
    await using _screen = await screen("T-45");

    const line = page.getByRole("button", {
      name: /2 changes since .*: Chief of staff, for you, started on it · Meera renamed it\. Open history\./,
    });
    await expect.element(line).toBeVisible();
    await vi.waitFor(() =>
      expect(host.looked).toEqual([
        {
          orgId,
          recordId: "rec-T-45",
          upTo: "2026-11-15T09:00:00.000Z",
        },
      ]),
    );
  });

  it("omits the since-looked line and skips looked on an older host without lookedAt", async () => {
    await page.viewport(1440, 900);
    setup("T-46", null);
    await using _screen = await screen("T-46");

    await expect.element(page.getByText("Book the Ambermill van")).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: /Open history\./ }))
      .not.toBeInTheDocument();
    expect(host.looked).toEqual([]);
  });

  it("renders a Keep button wired to workConfirm when can.confirm is true on a suggested task", async () => {
    await page.viewport(1440, 900);
    setup("T-50", null, {
      confirmed: false,
      state: "done",
      can: {
        states: ["open"],
        edit: true,
        party: true,
        project: true,
        clearProject: true,
        give: false,
        takeBack: false,
        mark: true,
        unmark: true,
        share: true,
        confirm: true,
        repeat: true,
        links: true,
      },
    });
    await using _screen = await screen("T-50");

    const keep = page.getByRole("button", { name: "Keep", exact: true });
    await expect.element(keep).toBeVisible();
    await userEvent.click(keep);
    await vi.waitFor(() => expect(host.confirms).toEqual([{ orgId, key: "T-50", rev: 4 }]));
  });
});
