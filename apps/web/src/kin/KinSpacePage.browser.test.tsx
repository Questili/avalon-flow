import { RegistryContext } from "@effect/atom-react";
import { kinAccessMeAtom } from "@t3tools/client-runtime/kin/kinAccess";
import { kinDirectoryOrgsAtom } from "@t3tools/client-runtime/kin/kinRefresh";
import { kinTasksNarrowedTo } from "@t3tools/client-runtime/kin/kinTasksList";
import {
  EnvironmentId,
  KinOrgId,
  KinPersonId,
  KinRecordKey,
  type AuthSessionState,
  type KinShell,
  type KinSpaceBlock,
  type KinSpaceView,
} from "@t3tools/contracts";
import { useLocation, useRouter, useSearch } from "@tanstack/react-router";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../test/render";
import { ToastProvider } from "../components/ui/toast";
import { connectionAtomRuntime } from "../connection/runtime";
import { environmentSession } from "../state/session";
import { KinSpacePage } from "./KinSpacePage";
import { kinClient } from "./kinClient";
import type { KinSpaceForm } from "@t3tools/client-runtime/kin/kinSpaceBlocks";
import { kinPlacesAtom } from "./kinPlacesAtom";
import { environmentCatalog } from "../connection/catalog";
import { AVAILABLE_CONNECTION_STATE } from "@t3tools/client-runtime/connection";
import { kinWorkLiveAtom } from "./useKinWork";

const zoya = KinPersonId.make("person-zoya");
const SHELL: KinShell = {
  rev: 0,
  sections: ["clients", "deals", "money", "invoices", "docs"].map((id) => ({ id, on: true })),
};

const composedSpace = (space: string, blocks: ReadonlyArray<KinSpaceBlock>): KinSpaceView => ({
  space,
  body: { name: "Mine", version: 1, composed: true, pages: [{ id: "home", blocks: [...blocks] }] },
  from: "mine",
  rev: 1,
  history: [],
  can: { add: [] },
  me: `person:${zoya}`,
  people: [],
  lists: [],
});

function makeRegistry(environmentId: EnvironmentId, orgId: KinOrgId, space: KinSpaceView) {
  const yes = (atom: Atom.Atom<boolean>) => Atom.initialValue(atom, true);
  const answer = <A,>(atom: Atom.Atom<AsyncResult.AsyncResult<A, unknown>>, value: unknown) =>
    Atom.initialValue(atom, AsyncResult.success(value as A));
  return AtomRegistry.make({
    initialValues: [
      Atom.initialValue(kinPlacesAtom({ environmentId, orgId }), {
        destinations: ["chats", "tasks", "money", "clients", "files"],
      } as never),
      Atom.initialValue(kinDirectoryOrgsAtom(environmentId), [orgId]),
      // Seed the host streams, not the derived route. Discovery would replace that route after mount.
      Atom.initialValue(
        environmentCatalog.catalogAtom,
        AsyncResult.success({
          isReady: true,
          entries: new Map([
            [environmentId, { enabled: true, target: { environmentId, label: "Studio" } }],
          ]),
        } as never),
        { skipInitialRun: true },
      ),
      Atom.initialValue(
        environmentCatalog.stateAtom(environmentId),
        AsyncResult.success({
          ...AVAILABLE_CONNECTION_STATE,
          desired: true,
          phase: "connected" as const,
        }),
        { skipInitialRun: true },
      ),
      answer(kinClient.orgs({ environmentId, input: {} }), {
        orgs: [],
        me: [{ orgId, personId: zoya }],
      }),
      Atom.initialValue(kinClient.workRead.permissionStateAtom(environmentId), "granted" as const),
      yes(kinClient.workCreate.permissionAtom(environmentId)),
      yes(kinClient.workProjectCreate.permissionAtom(environmentId)),
      yes(kinClient.workUpdate.permissionAtom(environmentId)),
      yes(kinClient.workNewInvoice.permissionAtom(environmentId)),
      yes(kinClient.workNewExpense.permissionAtom(environmentId)),
      yes(kinClient.spaceShape.permissionAtom(environmentId)),
      answer(kinWorkLiveAtom({ environmentId, orgId }), {
        seq: 1,
        lists: {},
        changed: {},
        rows: null,
        unnamed: 0,
        unlisted: 0,
        failed: false,
        summary: { parties: { open: 0 }, edits: true },
      }),
      Atom.initialValue(kinAccessMeAtom(connectionAtomRuntime, environmentId), {
        personId: zoya,
        access: "owner",
        places: { clients: true, money: true, docs: true },
        shell: SHELL,
      } as never),
      answer(kinClient.spacesList({ environmentId, input: { orgId } }), {
        spaces: [{ id: space.space, name: "Mine", rev: 1, mine: true, dock: true }],
      }),
      answer(kinClient.people({ environmentId, input: { orgId } }), {
        people: [{ personId: zoya, displayName: "Zoya" }],
        joined: [],
        apart: [],
      }),
      answer(kinClient.workZone({ environmentId, input: { orgId } }), { timeZone: "UTC" }),
      answer(kinClient.workChoices({ environmentId, input: { orgId } }), {
        clients: [],
        projects: [],
      }),
      answer(kinClient.leads({ environmentId, input: { orgId } }), { leads: [] }),
      Atom.initialValue(
        environmentSession.sessionStateAtom(environmentId),
        AsyncResult.success<AuthSessionState>({
          authenticated: true,
          scopes: ["kin:chat"],
          auth: {
            policy: "loopback-browser",
            bootstrapMethods: [],
            sessionMethods: [],
            sessionCookieName: "test-session",
          },
        }),
      ),
      answer(
        kinClient.spaceLive({
          environmentId,
          input: { orgId, space: space.space, homeOnly: true },
        }),
        space,
      ),
      ...(space.opened ?? []).map(({ row }) =>
        answer(
          kinClient.spaceLive({
            environmentId,
            input: {
              orgId,
              space: space.space,
              homeOnly: true,
              openPage: "account",
              openKey: row.key,
            },
          }),
          space,
        ),
      ),
    ],
  });
}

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

async function renderSpace(space: KinSpaceView, id: string) {
  const environmentId = EnvironmentId.make(`env-${id}`);
  const orgId = KinOrgId.make(`org-${id}`);
  const registry = makeRegistry(environmentId, orgId, space);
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
