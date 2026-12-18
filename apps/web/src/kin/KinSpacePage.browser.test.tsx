import { kinSessionEnds } from "@t3tools/client-runtime/kin/kinSessionEnd";
import { RegistryContext } from "@effect/atom-react";
import { kinTeamAccessAtom } from "@t3tools/client-runtime/kin/kinAccess";
import { kinTasksNarrowedTo } from "@t3tools/client-runtime/kin/kinTasksList";
import type { KinSpaceForm } from "@t3tools/client-runtime/kin/kinSpaceBlocks";
import {
  EnvironmentId,
  KinOrgId,
  KinPersonId,
  KinRecordKey,
  KinRecordId,
  kinSpaceStarterEntries,
  type KinRecordDetail,
  type KinProjectPage,
  type KinSpaceBlock,
  type KinSpaceView,
} from "@t3tools/contracts";
import { useLocation, useRouter, useSearch } from "@tanstack/react-router";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../test/render";
import { connectionAtomRuntime } from "../connection/runtime";
import { ToastProvider } from "../components/ui/toast";
import { KinSpacePage } from "./KinSpacePage";
import { kinClient } from "./kinClient";
import { kinHookApp } from "./kinHookApp";
import { makeSpaceTestRegistry, SPACE_TEST_ZOYA } from "./space/space.testkit";

const composedSpace = (space: string, blocks: ReadonlyArray<KinSpaceBlock>): KinSpaceView => ({
  space,
  body: { name: "Mine", version: 1, composed: true, pages: [{ id: "home", blocks: [...blocks] }] },
  from: "mine",
  rev: 1,
  history: [],
  can: { add: [] },
  me: `person:${SPACE_TEST_ZOYA}`,
  people: [],
  lists: [],
});

/** The Space's route as it is wired: the form rides the address and closing it is Back. */
function Routed(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly space: string;
  readonly closed: Array<unknown>;
}) {
  const search = useSearch({ strict: false }) as {
    form?: KinSpaceForm;
    open?: KinRecordKey;
    page?: string;
  };
  const router = useRouter();
  const pushed = useLocation({ select: (location) => location.state.kinDialogPushed === true });
  return (
    <KinSpacePage
      environmentId={props.environmentId}
      orgId={props.orgId}
      space={props.space}
      opensIn="main"
      form={search.form}
      openPage={search.open === undefined ? null : (search.page ?? "task")}
      openKey={search.open ?? null}
      owner={null}
      onOwner={() => {}}
      onOpen={(to) => {
        props.closed.push(to);
        if (to === null && pushed) router.history.back();
        else
          void router.navigate({
            to: "/",
            search: to === null ? {} : { open: to.key },
            replace: true,
          });
      }}
    />
  );
}

async function renderSpace(
  space: KinSpaceView,
  id: string,
  extra?: (
    environmentId: EnvironmentId,
    orgId: KinOrgId,
  ) => NonNullable<Parameters<typeof makeSpaceTestRegistry>[0]["extra"]>,
) {
  const environmentId = EnvironmentId.make(`env-${id}`);
  const orgId = KinOrgId.make(`org-${id}`);
  const registry = makeSpaceTestRegistry({
    environmentId,
    orgId,
    space,
    openPage: "account",
    connectedHost: true,
    extra: extra?.(environmentId, orgId) ?? [],
  });
  const closed: Array<unknown> = [];
  const screen = await render(
    <RegistryContext.Provider value={registry}>
      <ToastProvider>
        <div className="flex h-dvh flex-col">
          <Routed environmentId={environmentId} orgId={orgId} space={space.space} closed={closed} />
        </div>
      </ToastProvider>
    </RegistryContext.Provider>,
  );
  return {
    screen,
    registry,
    environmentId,
    orgId,
    closed,
    go: (search: Record<string, string>, state: Record<string, unknown> = {}) =>
      screen.router!.navigate({ to: "/", search, state: state as never }),
    [Symbol.asyncDispose]: async () => {
      await screen[Symbol.asyncDispose]();
      registry.dispose();
    },
  };
}

const dialogs = (name: string) => page.getByRole("dialog", { name }).elements();

describe("KinSpacePage on a composed layout", () => {
  it("opens one new task from a shortcut even when the Space has no list or several adds", async () => {
    for (const withQueue of [false, true]) {
      const blocks: KinSpaceBlock[] = withQueue
        ? [
            { type: "slot", id: "work", slot: "taskQueue" },
            { type: "slot", id: "new", slot: "newTask" },
          ]
        : [];
      await using space = await renderSpace(
        composedSpace("tasks", blocks),
        withQueue ? "with-list" : "blank",
      );
      await space.go({ form: "new" }, { kinDialogPushed: true });
      const form = page.getByRole("dialog", { name: "New task" });
      await expect.element(form).toBeVisible();
      expect(dialogs("New task")).toHaveLength(1);
      await userEvent.keyboard("{Escape}");
      await expect.element(form).not.toBeInTheDocument();
      expect(space.closed).toEqual([null]);
      space.screen.router!.history.forward();
      await expect.element(form).toBeVisible();
      expect(dialogs("New task")).toHaveLength(1);
      await userEvent.keyboard("{Escape}");
      await expect.element(form).not.toBeInTheDocument();
    }
  });

  it("starts record commands with the opened client even outside the picker’s first page", async () => {
    const key = KinRecordKey.make("C-7");
    const client = "Invented Bakery";
    const view = composedSpace("accounts", []);
    await using space = await renderSpace(
      {
        ...view,
        body: {
          ...view.body,
          pages: [
            ...view.body.pages,
            {
              id: "account",
              param: "key",
              blocks: [
                { type: "record", id: "customer", list: "clients", fields: ["title"] },
                { type: "slot", id: "follow-up", slot: "newTask" },
                { type: "slot", id: "plan", slot: "newProject" },
              ],
            },
          ],
        },
        lists: [
          {
            list: "clients",
            fields: [{ name: "title", label: "Name", kind: "text", writes: false }],
            rows: [],
            more: 1,
          },
        ],
        opened: [
          {
            list: "clients",
            row: { key, rev: 1, values: { title: client }, can: { edit: false, remove: false } },
          },
        ],
      },
      "record-commands",
    );
    await space.go({ page: "account", open: key });
    for (const name of ["New task", "New project"]) {
      const command = page.getByRole("button", { name, exact: true });
      await expect.element(command).toBeVisible();
      await command.click();
      const dialog = page.getByRole("dialog", { name });
      await expect.element(dialog).toBeVisible();
      await expect.element(dialog.getByRole("combobox", { name: /Client/ })).toHaveValue(client);
      await userEvent.keyboard("{Escape}");
      await expect.element(dialog).not.toBeInTheDocument();
      // The form's own autoFocus field must not stop focus coming back to what opened it.
      await expect.element(command).toHaveFocus();
    }
  });

  it("opens Money's invoice form once from its address, and closes it by Back when pushed", async () => {
    // Money's forms are the owner level's, which this harness's session doesn't carry.
    using _invoices = vi
      .spyOn(kinClient.workNewInvoice, "permissionAtom")
      .mockReturnValue(Atom.make(true));
    await using money = await renderSpace(
      composedSpace("money", [{ type: "slot", id: "add", slot: "newInvoice" }]),
      "invoice",
    );
    await money.go({ form: "invoice" });
    await expect.element(page.getByRole("dialog", { name: "New invoice" })).toBeVisible();
    expect(dialogs("New invoice")).toHaveLength(1);
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("dialog", { name: "New invoice" })).not.toBeInTheDocument();
    // Reached by address, closing leaves the address in place rather than going Back.
    expect(money.closed).toEqual([null]);
    expect(money.screen.router!.state.location.search).toEqual({});
    // Pushed over the Space (the palette from here), closing it is Back; Forward alone reopens it.
    await money.go({ form: "invoice" }, { kinDialogPushed: true });
    await expect.element(page.getByRole("dialog", { name: "New invoice" })).toBeVisible();
    const depth = money.screen.router!.history.length;
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("dialog", { name: "New invoice" })).not.toBeInTheDocument();
    expect(money.screen.router!.history.length).toBe(depth);
    expect(money.screen.router!.state.location.search).toEqual({});
    money.screen.router!.history.forward();
    await expect.element(page.getByRole("dialog", { name: "New invoice" })).toBeVisible();
    expect(dialogs("New invoice")).toHaveLength(1);
    money.screen.router!.history.back();
    await expect.element(page.getByRole("dialog", { name: "New invoice" })).not.toBeInTheDocument();
  });

  it("carries a client's narrowing on a layout without the task list, and Back returns the layout", async () => {
    const reads: Array<unknown> = [];
    using _list = vi.spyOn(kinClient.workList, "run").mockImplementation((_registry, call) => {
      reads.push(call.input);
      return Effect.succeed({
        records: [],
        total: 0,
        nextCursor: null,
        seq: 1,
        asOf: "2026-12-14",
      });
    });
    const bakery = { key: KinRecordKey.make("C-7"), title: "Invented Bakery" };
    await using space = await renderSpace(
      composedSpace("tasks", [{ type: "slot", id: "add", slot: "newTask" }]),
      "narrow",
    );
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expect(reads).toHaveLength(0);
    await space.go({}, { kinTasksNarrow: kinTasksNarrowedTo({ party: bakery, project: null }) });
    await vi.waitFor(() => expect(JSON.stringify(reads.at(-1))).toContain("C-7"));
    expect(reads.every((input) => JSON.stringify(input).includes("C-7"))).toBe(true);
    await expect.element(space.screen.getByText(/^Nothing open for Invented Bakery/)).toBeVisible();
    const narrowedReads = reads.length;
    space.screen.router!.history.back();
    await expect
      .element(space.screen.getByText(/^Nothing open for Invented Bakery/))
      .not.toBeInTheDocument();
    expect(reads).toHaveLength(narrowedReads);
  });
});

it.each(["person", "role"])(
  "drops a still-live answer on a %s switch before the replacement arrives",
  async (change) => {
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    await using _restore = {
      [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
    };
    await page.viewport(change === "person" ? 390 : 1280, 760);
    await using space = await renderSpace(composedSpace("tasks", []), "viewer-" + change);
    const heading = space.screen.getByRole("heading", { name: "Mine" });
    await expect.element(heading).toBeVisible();
    const access = kinTeamAccessAtom(connectionAtomRuntime, space.environmentId, space.orgId);
    space.registry.ensureNode(access).setInitialValue(
      AsyncResult.success({
        ...AsyncResult.getOrThrow(space.registry.get(access)),
        personId: change === "person" ? KinPersonId.make("other") : SPACE_TEST_ZOYA,
        access: change === "role" ? "member" : "owner",
      }),
    );
    await expect.element(heading).not.toBeInTheDocument();
    expect(document.querySelector('[data-slot="skeleton"]')).not.toBeNull();
  },
);

it.each(["role", "session"])(
  "drops the scoped Spaces directory after a %s change",
  async (change) => {
    await using space = await renderSpace(composedSpace("tasks", []), "directory-" + change);
    const { registry, environmentId, orgId } = space;
    const directory = kinClient.spacesList({ environmentId, input: { orgId } });
    const access = kinTeamAccessAtom(connectionAtomRuntime, environmentId, orgId);
    const close = registry.mount(directory);
    using _close = { [Symbol.dispose]: close };
    registry.ensureNode(directory).setInitialValue(
      AsyncResult.success({
        spaces: [{ id: "mine", name: "Mine", mine: true, rev: 1, dock: true }],
      }),
    );
    expect(AsyncResult.getOrThrow(registry.get(directory)).spaces[0]?.name).toBe("Mine");
    if (change === "session") await kinSessionEnds.end(environmentId, "sign_out");
    else
      registry.ensureNode(access).setInitialValue(
        AsyncResult.success({
          ...AsyncResult.getOrThrow(registry.get(access)),
          access: "member",
        }),
      );
    expect(registry.get(directory)._tag).toBe("Initial");
  },
);

it("keeps a Space mounted on a shell rename but clears it when a section is switched off", async () => {
  await using space = await renderSpace(composedSpace("tasks", []), "rename");
  const { registry, environmentId, orgId } = space;
  const access = kinTeamAccessAtom(connectionAtomRuntime, environmentId, orgId);
  const me = AsyncResult.getOrThrow(registry.get(access));
  const heading = space.screen.getByRole("heading", { name: "Mine" });
  await expect.element(heading).toBeVisible();
  const initial = heading.element();
  const setSection = (on: boolean) =>
    registry.ensureNode(access.initialValueTarget ?? access).setInitialValue(
      AsyncResult.success({
        ...me,
        shell: {
          rev: 1,
          sections: me.shell!.sections.map((section) =>
            section.id === "clients" ? { ...section, name: "Customers", on } : section,
          ),
        },
      }),
    );
  await act(() => setSection(true));
  expect(AsyncResult.getOrThrow(registry.get(access)).shell?.rev).toBe(1);
  expect(heading.element()).toBe(initial);
  await act(() => setSection(false));
  await expect.element(heading).not.toBeInTheDocument();
});

it("explains which private workflows will pause and that restore does not resume them", async () => {
  for (const privateArchived of [false, true]) {
    await using _route = await renderSpace(
      {
        ...composedSpace("mine-inventedrota00001", []),
        privateArchived,
        processes: privateArchived
          ? []
          : [
              {
                id: "flow-1",
                name: "Check the new rota",
                rev: 2,
                status: "active",
                summary: "When a task starts, send me a message.",
                manual: false,
              },
            ],
      },
      privateArchived ? "restore" : "archive",
    );
    await page.getByRole("button", { name: "Your layout" }).click();
    const name = privateArchived ? "Restore space" : "Archive space";
    await page.getByRole("menuitem", { name }).click();
    const dialog = page.getByRole("dialog", { name });
    await expect
      .element(dialog.getByText(privateArchived ? /Workflows stay paused/ : /Check the new rota/))
      .toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect.element(dialog).not.toBeInTheDocument();
  }
});

it("lists active team workflows on team Space archive, including peers’, and shows no list when none", async () => {
  const baseTeam: KinSpaceView = {
    ...composedSpace("team-inventedrota00001", []),
    body: {
      name: "Team rota",
      version: 1,
      composed: true,
      pages: [{ id: "home", blocks: [] }],
    },
    from: "starter",
    team: { rev: 1, edit: true, manage: true, shown: true },
  };
  {
    await using _route = await renderSpace(
      {
        ...baseTeam,
        processes: [
          {
            id: "flow-1",
            name: "Check the weekly rota",
            rev: 2,
            status: "active",
            summary: "When a task starts, send me a message.",
            manual: false,
          },
          {
            id: "flow-2",
            name: "Notify ops on urgent tasks",
            rev: 1,
            status: "active",
            otherMaker: "Meera",
            summary: "",
            manual: false,
          },
          {
            id: "flow-3",
            name: "Paused draft workflow",
            rev: 1,
            status: "paused",
            summary: "",
            manual: false,
          },
        ],
      },
      "team-archive-with-active",
    );
    await page.getByRole("button", { name: "Team layout" }).click();
    await page.getByRole("menuitem", { name: "Team layout" }).click();
    await page.getByRole("button", { name: "Archive space" }).click();
    const dialog = page.getByRole("dialog", { name: "Archive space" });
    await expect.element(dialog.getByText(/These workflows will pause:/)).toBeVisible();
    await expect.element(dialog.getByText(/Check the weekly rota/)).toBeVisible();
    await expect.element(dialog.getByText(/Notify ops on urgent tasks/)).toBeVisible();
    await expect.element(dialog.getByText(/Paused draft workflow/)).not.toBeInTheDocument();
    await dialog.getByRole("button", { name: "Cancel" }).click();
  }
  {
    await using _route = await renderSpace({ ...baseTeam, processes: [] }, "team-archive-none");
    await page.getByRole("button", { name: "Team layout" }).click();
    await page.getByRole("menuitem", { name: "Team layout" }).click();
    await page.getByRole("button", { name: "Archive space" }).click();
    const dialog = page.getByRole("dialog", { name: "Archive space" });
    await expect.element(dialog.getByText("Nothing runs from this Space.")).toBeVisible();
    await expect.element(dialog.getByText(/These workflows will pause:/)).not.toBeInTheDocument();
    await dialog.getByRole("button", { name: "Cancel" }).click();
  }
});

/** Sheets and dialogs on screen, counted as the UI walk's one-sheet rule counts them. */
const overlaysShown = () =>
  [...document.querySelectorAll("[data-slot=dialog-popup],[data-slot=sheet-popup]")].filter(
    (one) =>
      (one as HTMLElement).offsetParent !== null || getComputedStyle(one).position === "fixed",
  ).length;

it("opens Add field in place of Team layout, and Cancel brings Team layout back", async () => {
  await using _route = await renderSpace(
    {
      ...composedSpace("team-inventedrota00002", []),
      body: { name: "Team rota", version: 1, composed: true, pages: [{ id: "home", blocks: [] }] },
      from: "starter",
      team: { rev: 1, edit: true, manage: true, shown: true },
      lists: [
        {
          list: "clients",
          fields: [
            { name: "title", label: "Name", kind: "text", writes: false },
            { name: "state", label: "Status", kind: "text", writes: false },
          ],
          rows: [],
          more: 0,
        },
      ],
    },
    "team-add-field",
  );
  await page.getByRole("button", { name: "Team layout" }).click();
  await page.getByRole("menuitem", { name: "Team layout" }).click();
  await expect.element(page.getByRole("dialog", { name: "Team layout" })).toBeVisible();
  await page.getByRole("button", { name: "Add field" }).click();
  const form = page.getByRole("dialog", { name: "Add field" });
  await expect.element(form.getByRole("textbox", { name: "Field name" })).toBeVisible();
  await expect.poll(overlaysShown).toBe(1);
  // Focus moves with the view: to Field name, then back to the button that opened it.
  await expect.element(form.getByRole("textbox", { name: "Field name" })).toHaveFocus();
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect.element(page.getByRole("dialog", { name: "Team layout" })).toBeVisible();
  await expect.poll(overlaysShown).toBe(1);
  await expect.element(page.getByRole("button", { name: "Add field" })).toHaveFocus();
});

it("offers only the matching workflow on the opened record", async () => {
  const key = KinRecordKey.make("T-7");
  const view = composedSpace("tasks", []);
  const flow = {
    id: "follow-up",
    name: "Schedule follow-up",
    rev: 2,
    status: "active",
    manual: false,
    summary: "Create a follow-up task.",
    recordList: "work",
  } as const;
  await using space = await renderSpace(
    {
      ...view,
      body: {
        ...view.body,
        name: "Studio tasks",
        pages: [
          ...view.body.pages,
          {
            id: "account",
            param: "key",
            blocks: [{ type: "record", id: "task", list: "work", fields: ["title", "state"] }],
          },
        ],
      },
      lists: [
        {
          list: "work",
          fields: [
            { name: "title", label: "Title", kind: "text", writes: false },
            { name: "state", label: "Status", kind: "text", writes: false },
          ],
          rows: [],
          more: 1,
        },
      ],
      opened: [
        {
          list: "work",
          row: {
            key,
            rev: 1,
            values: { title: "Prepare studio tour", state: "Open" },
            can: { edit: false, remove: false },
          },
        },
      ],
      processes: [flow, { ...flow, id: "other", recordList: "projects", name: "Review project" }],
    },
    "record-workflow",
  );
  await space.go({ page: "account", open: key });
  await expect.element(page.getByText("Prepare studio tour").first()).toBeVisible();
  expect(page.getByRole("button", { name: "Review project" }).query()).toBeNull();
  await expect.element(page.getByRole("button", { name: flow.name })).toBeVisible();
});

it.each(["tasks", "projects"] as const)(
  "runs a workflow on the built-in %s detail, not its list",
  async (home) => {
    const task = home === "tasks";
    const key = KinRecordKey.make(task ? "W-8" : "P-4");
    const title = task ? "Book the studio" : "Spring exhibition";
    const name = task ? "Schedule follow-up" : "Prepare project update";
    const flow = {
      id: "follow-up",
      name,
      rev: 2,
      status: "active",
      manual: false,
      summary: "Check the next steps.",
      recordList: task ? "work" : "projects",
    } as const;
    const view = {
      ...composedSpace(home, []),
      from: "starter" as const,
      body: {
        name: task ? "Tasks" : "Projects",
        version: 1 as const,
        pages: [{ id: "home", blocks: [kinSpaceStarterEntries(home)] }],
      },
      processes: [
        flow,
        { ...flow, id: "paused", name: "Send reminder", status: "paused" as const },
      ],
    };
    const time = "2026-12-14T10:00:00.000Z";
    const owner = { _tag: "person", personId: SPACE_TEST_ZOYA } as const;
    const base = {
      recordId: KinRecordId.make("studio"),
      key,
      owner,
      state: "open",
      sensitive: false,
      rev: 7,
      createdAt: time,
      updatedAt: time,
      closedAt: null,
      seq: 1,
    } as const;

    using shape = vi
      .spyOn(kinClient.spaceShape, "run")
      .mockImplementation(() =>
        Effect.succeed({ ok: true as const, rev: 1, receipt: "Run requested." }),
      );
    await using space = await renderSpace(view, "builtin-" + home, (environmentId, orgId) => {
      const target = { environmentId, input: { orgId, key } };
      return task
        ? [
            Atom.initialValue(
              kinClient.workItem(target),
              AsyncResult.success<KinRecordDetail>({
                ...base,
                orgId,
                title,
                waitingOn: null,
                category: null,
                side: "ours",
                dueAt: null,
                dueAllDay: false,
                late: false,
                confirmed: true,
                shared: true,
                working: false,
                pullRequest: null,
                notes: "Reserve the room for Friday.",
                source: { chatId: null, messageId: null },
                assignedBy: null,
                assignedAt: null,
                createdBy: owner,
                links: [],
                changes: [],
              }),
            ),
          ]
        : [
            Atom.initialValue(
              kinClient.workProject(target),
              AsyncResult.success<KinProjectPage>({
                project: {
                  ...base,
                  name: title,
                  party: null,
                  targetAt: null,
                  targetAllDay: true,
                  open: 0,
                  late: 0,
                  health: "on_track",
                  sensitiveInherited: false,
                  notes: "",
                  repos: [],
                  healthBecause: { targetPassed: false, late: 0, waitingOverAWeek: 0 },
                },
                counts: { open: 0, doing: 0, waiting: 0, done: 0, dropped: 0, late: 0 },
                blocked: [],
                nextDue: null,
                pullRequests: [],
                changedThisWeek: { items: [], total: 0 },
                seq: 1,
                asOf: time,
              }),
            ),
          ];
    });
    const button = page.getByRole("button", { name, exact: true });
    expect(button.query()).toBeNull();
    await space.go({ page: task ? "task" : "project", open: key });
    await expect.element(page.getByText(title, { exact: true }).first()).toBeVisible();
    expect(page.getByRole("button", { name: "Send reminder" }).query()).toBeNull();
    await expect.element(button).toBeVisible();
    using _online = vi.spyOn(kinHookApp, "kinHostConnected").mockReturnValue(true);
    await userEvent.click(button);
    await expect.element(page.getByText(`Started · Workflows → ${name}`)).toBeVisible();
    expect(shape.mock.calls[0]?.[1].input).toMatchObject({
      space: home,
      processAction: { id: flow.id, rev: 2, action: "run", record: { key, rev: 7 } },
    });
  },
);
