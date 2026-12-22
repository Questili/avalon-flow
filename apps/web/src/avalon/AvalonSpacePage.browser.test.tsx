import { avalonSessionEnds } from "@t3tools/client-runtime/avalon/avalonSessionEnd";
import { RegistryContext } from "@effect/atom-react";
import { avalonTeamAccessAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import { avalonTasksNarrowedTo } from "@t3tools/client-runtime/avalon/avalonTasksList";
import type { AvalonSpaceForm } from "@t3tools/client-runtime/avalon/avalonSpaceBlocks";
import {
  EnvironmentId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordKey,
  type AvalonSpaceBlock,
  type AvalonSpaceView,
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
import { AvalonSpacePage } from "./AvalonSpacePage";
import { avalonClient } from "./avalonClient";
import { makeSpaceTestRegistry, SPACE_TEST_ZOYA } from "./space/space.testkit";

const composedSpace = (
  space: string,
  blocks: ReadonlyArray<AvalonSpaceBlock>,
): AvalonSpaceView => ({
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
  readonly orgId: AvalonOrgId;
  readonly space: string;
  readonly closed: Array<unknown>;
}) {
  const search = useSearch({ strict: false }) as {
    form?: AvalonSpaceForm;
    open?: AvalonRecordKey;
    page?: string;
  };
  const router = useRouter();
  const pushed = useLocation({ select: (location) => location.state.avalonDialogPushed === true });
  return (
    <AvalonSpacePage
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
  space: AvalonSpaceView,
  id: string,
  extra?: (
    environmentId: EnvironmentId,
    orgId: AvalonOrgId,
  ) => NonNullable<Parameters<typeof makeSpaceTestRegistry>[0]["extra"]>,
) {
  const environmentId = EnvironmentId.make(`env-${id}`);
  const orgId = AvalonOrgId.make(`org-${id}`);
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

describe("AvalonSpacePage on a composed layout", () => {
  it("opens one new task from a shortcut even when the Space has no list or several adds", async () => {
    for (const withQueue of [false, true]) {
      const blocks: AvalonSpaceBlock[] = withQueue
        ? [
            { type: "slot", id: "work", slot: "taskQueue" },
            { type: "slot", id: "new", slot: "newTask" },
          ]
        : [];
      await using space = await renderSpace(
        composedSpace("tasks", blocks),
        withQueue ? "with-list" : "blank",
      );
      await space.go({ form: "new" }, { avalonDialogPushed: true });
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
    const key = AvalonRecordKey.make("C-7");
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
      .spyOn(avalonClient.workNewInvoice, "permissionAtom")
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
    await money.go({ form: "invoice" }, { avalonDialogPushed: true });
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
    using _list = vi.spyOn(avalonClient.workList, "run").mockImplementation((_registry, call) => {
      reads.push(call.input);
      return Effect.succeed({
        records: [],
        total: 0,
        nextCursor: null,
        seq: 1,
        asOf: "2026-12-14",
      });
    });
    const bakery = { key: AvalonRecordKey.make("C-7"), title: "Invented Bakery" };
    await using space = await renderSpace(
      composedSpace("tasks", [{ type: "slot", id: "add", slot: "newTask" }]),
      "narrow",
    );
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expect(reads).toHaveLength(0);
    await space.go(
      {},
      { avalonTasksNarrow: avalonTasksNarrowedTo({ party: bakery, project: null }) },
    );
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
    const access = avalonTeamAccessAtom(connectionAtomRuntime, space.environmentId, space.orgId);
    space.registry.ensureNode(access).setInitialValue(
      AsyncResult.success({
        ...AsyncResult.getOrThrow(space.registry.get(access)),
        personId: change === "person" ? AvalonPersonId.make("other") : SPACE_TEST_ZOYA,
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
    const directory = avalonClient.spacesList({ environmentId, input: { orgId } });
    const access = avalonTeamAccessAtom(connectionAtomRuntime, environmentId, orgId);
    const close = registry.mount(directory);
    using _close = { [Symbol.dispose]: close };
    registry.ensureNode(directory).setInitialValue(
      AsyncResult.success({
        spaces: [{ id: "mine", name: "Mine", mine: true, rev: 1, dock: true }],
      }),
    );
    expect(AsyncResult.getOrThrow(registry.get(directory)).spaces[0]?.name).toBe("Mine");
    if (change === "session") await avalonSessionEnds.end(environmentId, "sign_out");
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
  const access = avalonTeamAccessAtom(connectionAtomRuntime, environmentId, orgId);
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

it("says what archiving a private Space keeps", async () => {
  await using _mine = await renderSpace(
    { ...composedSpace("mine-inventedrota00001", []), privateArchived: false },
    "archive-private",
  );
  await page.getByRole("button", { name: "Your layout" }).click();
  await page.getByRole("menuitem", { name: "Archive space" }).click();
  const mine = page.getByRole("dialog", { name: "Archive space" });
  await expect.element(mine.getByText(/Your records and layout stay intact/)).toBeVisible();
  await mine.getByRole("button", { name: "Cancel" }).click();
  await expect.element(mine).not.toBeInTheDocument();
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
