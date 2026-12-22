import {
  EnvironmentId,
  AvalonListId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordId,
  AvalonRecordKey,
  type AvalonListDefinition,
  type AvalonRecord,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

// What the host was asked by name, and every filter the list was given.
const host = vi.hoisted(() => ({
  searched: [] as Array<string>,
  filters: [] as Array<{ readonly party: unknown; readonly noParty: boolean }>,
}));

vi.mock(import("./avalonClient"), async (importOriginal) => {
  const { commandRun } = await import("../../test/commandRun");
  const real = await importOriginal();
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  const command = (answer: (input: unknown) => unknown) => ({
    label: "test",
    permissionAtom: () => allowed,
    run: commandRun(async (_registry: unknown, { input }: { readonly input: unknown }) =>
      answer(input),
    ),
  });
  const named = (input: unknown, rows: ReadonlyArray<readonly [string, string]>) => {
    const text = (input as { readonly text: string }).text.toLowerCase();
    host.searched.push(text);
    return rows
      .filter(([, name]) => name.toLowerCase().includes(text))
      .map(([key, name]) => ({ key, name }));
  };
  return {
    ...real,
    avalonClient: {
      ...real.avalonClient,
      // Past the first page each picker holds: only the host's search finds these.
      workClients: command((input) => {
        const parties = named(input, [
          ["C-1", "Orbit Dental"],
          ["C-120", "Zephyr Kitchens"],
        ]);
        return AsyncResult.success({ parties, total: parties.length, nextCursor: null, seq: 1 });
      }),
      workProjects: command((input) => {
        const projects = named(input, [
          ["P-1", "Bakery refit"],
          ["P-140", "Zephyr kitchen audit"],
        ]);
        return AsyncResult.success({ projects, total: projects.length, nextCursor: null, seq: 1 });
      }),
    } as never,
  };
});

vi.mock(import("./useAvalonWork"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonWorkChoices: (() => ({
    clients: [{ key: "C-1", title: "Orbit Dental" }],
    projects: [{ key: "P-1", title: "Bakery refit" }],
    doneProjects: [],
    projectClients: new Map(),
  })) as never,
}));

vi.mock(import("./useAvalonMoney"), async (importOriginal) => {
  const { useState } = await import("react");
  return {
    ...(await importOriginal()),
    useAvalonLists: (() => ({
      state: { _tag: "ready", value: { lists: [jobs] } },
      refresh: () => {},
    })) as never,
    useAvalonListContext: (() => ({ names: names(), refs: new Map(), now: new Date(0) })) as never,
    useAvalonListEntries: ((_target: unknown, _list: unknown, initial: AvalonListFilter) => {
      const [filter, setFilter] = useState(initial);
      const records =
        filter.noParty || (filter.party !== null && filter.party.key !== job.party.key)
          ? []
          : [job];
      return {
        state: {
          filter,
          records,
          total: records.length,
          more: false,
          seq: 1,
          loading: false,
          failed: null,
          refreshing: false,
          loadingMore: false,
          moreFailed: false,
          stale: false,
        },
        entries: {
          setFilter: (next: AvalonListFilter) => {
            host.filters.push(next);
            setFilter(next);
          },
          refresh: () => {},
          loadMore: async () => {},
        },
        totals: null,
      };
    }) as never,
  };
});

import {
  AVALON_LIST_DEFAULT_FILTER,
  type AvalonListFilter,
} from "@t3tools/client-runtime/avalon/avalonLists";

import "~/index.css";
import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonBudgetDialog } from "./AvalonMoneyAnswers";
import { AvalonProjectDialog } from "./AvalonWorkForms";
import { AvalonTaskPlaceMenu } from "./AvalonWorkItemSheet";
import { AvalonWorkListPage } from "./AvalonWorkLists";

// Ambermill, invented: owner Rhea.
const rhea = AvalonPersonId.make("ambermill-rhea");
const target = { environmentId: EnvironmentId.make("env-1"), orgId: AvalonOrgId.make("ambermill") };
const names = () => ({
  people: new Map([[rhea, "Rhea"]]),
  agents: new Map(),
  me: rhea,
  zone: "UTC",
});
const jobs = {
  list: AvalonListId.make("jobs"),
  name: "Jobs",
  prefix: "JOB",
  builtIn: false,
  states: ["open", "done", "dropped"],
  stateLabels: {},
  defaultState: "open",
  categories: [],
  fields: [],
  sensitive: false,
  amount: false,
  currency: "INR",
  archivedAt: null,
  rev: 1,
  open: 0,
} as unknown as AvalonListDefinition;

const job = {
  orgId: target.orgId,
  recordId: AvalonRecordId.make("job-1"),
  key: AvalonRecordKey.make("JOB-1"),
  title: "Review the appointment reminders",
  list: jobs.list,
  party: {
    recordId: AvalonRecordId.make("client-1"),
    key: AvalonRecordKey.make("C-1"),
    title: "Orbit Dental",
  },
  owner: { _tag: "person", personId: rhea },
  state: "open",
  waitingOn: null,
  category: null,
  side: "ours",
  dueAt: null,
  dueAllDay: false,
  late: false,
  confirmed: true,
  sensitive: false,
  working: false,
  pullRequest: null,
  rev: 1,
  createdAt: "2026-11-01T09:00:00.000Z",
  updatedAt: "2026-11-01T09:00:00.000Z",
  closedAt: null,
} satisfies AvalonRecord;

function setup() {
  host.searched = [];
  host.filters = [];
}

describe("A picker past the first page", () => {
  it("files a new project under a client only the host's search finds", async () => {
    setup();
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonProjectDialog
          {...target}
          editing={null}
          party={null}
          choices={{
            clients: [{ key: AvalonRecordKey.make("C-1"), title: "Orbit Dental" }],
            projects: [],
            doneProjects: [],
            projectClients: new Map(),
          }}
          onSaved={() => {}}
          onOpenExisting={() => {}}
          onClose={() => {}}
        />
      </AppAtomRegistryProvider>,
    );
    const client = page.getByRole("combobox", { name: "Client" });
    // Its list button has a name a screen reader can say.
    await expect.element(page.getByRole("button", { name: "Show options" })).toBeInTheDocument();
    await userEvent.click(client);
    await userEvent.fill(client, "zephyr");
    await userEvent.click(page.getByRole("option", { name: "Zephyr Kitchens" }));
    expect(host.searched).toEqual(["zephyr"]);
    await expect.element(client).toHaveValue("Zephyr Kitchens");
  });

  it("filters a list to a client only the host's search finds, and to no client", async () => {
    setup();
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonWorkListPage
          {...target}
          list={jobs.list}
          live={{ seq: 1 } as never}
          stale={false}
          directory={{ names: names() } as never}
          initial={AVALON_LIST_DEFAULT_FILTER}
          openKey={null}
          onOpenKey={() => {}}
          onGone={() => {}}
        />
      </AppAtomRegistryProvider>,
    );
    const client = page.getByRole("combobox", { name: "Client" });
    await userEvent.click(client);
    await userEvent.fill(client, "zephyr");
    await userEvent.click(page.getByRole("option", { name: "Zephyr Kitchens" }));
    await expect.element(client).toHaveValue("Zephyr Kitchens");
    expect(host.searched).toEqual(["zephyr"]);
    expect(host.filters.at(-1)).toMatchObject({
      party: { key: "C-120", title: "Zephyr Kitchens" },
      noParty: false,
    });
    await userEvent.click(client);
    await userEvent.click(page.getByRole("option", { name: "No client" }));
    await expect.element(client).toHaveValue("No client");
    expect(host.filters.at(-1)).toMatchObject({ party: null, noParty: true });
    // Every client again is a row of its own, not only the clear button.
    await userEvent.click(client);
    await userEvent.click(page.getByRole("option", { name: "Any client" }));
    expect(host.filters.at(-1)).toMatchObject({ party: null, noParty: false });
  });

  it("sets a budget on a project only the host's search finds", async () => {
    setup();
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonBudgetDialog
          {...target}
          seq={null}
          rates={null}
          expenses={null}
          budget={null}
          onClose={() => {}}
        />
      </AppAtomRegistryProvider>,
    );
    const project = page.getByRole("combobox", { name: "Project" });
    await userEvent.click(project);
    await userEvent.fill(project, "zephyr");
    await userEvent.click(page.getByRole("option", { name: "Zephyr kitchen audit" }));
    expect(host.searched).toEqual(["zephyr"]);
    await expect.element(project).toHaveValue("Zephyr kitchen audit");
    await userEvent.click(project);
    await userEvent.click(page.getByRole("option", { name: "Every project" }));
    await expect.element(project).toHaveValue("");
  });

  it("moves an existing task to a client found by typing, from the keyboard", async () => {
    setup();
    const picked: Array<unknown> = [];
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonTaskPlaceMenu
          target={target}
          noun="client"
          label="Client"
          value={{ key: AvalonRecordKey.make("C-1"), title: "Orbit Dental" }}
          choices={[{ key: AvalonRecordKey.make("C-1"), title: "Orbit Dental" }]}
          saving={false}
          onPick={(value) => picked.push(value)}
          onOpen={null}
        />
      </AppAtomRegistryProvider>,
    );
    const menu = page.getByRole("button", { name: "Client: Orbit Dental. Change" });
    await userEvent.click(menu);
    const find = page.getByRole("textbox", { name: "Find a client" });
    await expect.element(find).toHaveFocus();
    await userEvent.keyboard("zzzwombat");
    await expect.element(page.getByText("No client named “zzzwombat”")).toBeVisible();
    await userEvent.clear(find);
    await userEvent.keyboard("zephyr");
    await expect.element(page.getByRole("menuitem", { name: "Zephyr Kitchens" })).toBeVisible();
    await userEvent.keyboard("{Enter}");
    expect(picked).toEqual([{ key: "C-120", title: "Zephyr Kitchens" }]);
    await expect.element(find).not.toBeInTheDocument();

    await userEvent.click(menu);
    await expect.element(find).toHaveFocus();
    await userEvent.keyboard("zephyr");
    await expect.element(page.getByRole("menuitem", { name: "Zephyr Kitchens" })).toBeVisible();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    expect(picked).toHaveLength(2);
    await userEvent.click(menu);
    await expect.element(find).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect.element(find).not.toBeInTheDocument();
  });
});
