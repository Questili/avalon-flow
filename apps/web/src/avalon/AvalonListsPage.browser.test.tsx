import { EnvironmentId, AvalonOrgId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const state = vi.hoisted(() => ({
  lists: [] as Array<unknown>,
  canMakeList: false,
  createList: null as null | ((input: unknown) => Promise<unknown>),
  ask: null as null | ((draft: string) => void),
}));

vi.mock(import("./useAvalonMoney"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonLists: (() => ({
    state: { _tag: "ready", value: { lists: state.lists }, stale: false },
    refresh: () => {},
  })) as never,
  useAvalonListNew: (() => ({
    allowed: state.canMakeList,
    create: (input: unknown) => state.createList!(input),
  })) as never,
  useAvalonAskAgent: (() =>
    state.ask === null ? null : { name: "Growth", ask: state.ask }) as never,
}));

import "~/index.css";
import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonListsPage } from "./AvalonListsPage";

const def = (list: string, name: string, open: number, archivedAt: string | null = null) => ({
  list,
  name,
  prefix: "LR",
  builtIn: false,
  states: ["open", "done"],
  stateLabels: {},
  defaultState: "open",
  categories: [],
  fields: [],
  sensitive: false,
  amount: false,
  archivedAt,
  open,
});

function setup(options: {
  readonly lists: ReadonlyArray<unknown>;
  readonly canMakeList?: boolean;
  readonly createList?: (input: unknown) => Promise<unknown>;
  readonly ask?: (draft: string) => void;
}) {
  state.lists = [...options.lists];
  state.canMakeList = options.canMakeList ?? false;
  state.createList = options.createList ?? null;
  state.ask = options.ask ?? null;
}

const lists = (onOpenList = (_list: string) => {}) => (
  <AppAtomRegistryProvider>
    <AvalonListsPage
      environmentId={EnvironmentId.make("env-1")}
      orgId={AvalonOrgId.make("org-1")}
      onOpenList={onOpenList as never}
    />
  </AppAtomRegistryProvider>
);

describe("Lists", () => {
  it("opens a list from its row, and keeps put-away lists folded until asked", async () => {
    const opened = vi.fn((_list: string) => {});
    setup({
      lists: [
        def("equipment", "Equipment", 3),
        def("renewals", "Renewals", 0, "2026-11-01T00:00:00.000Z"),
      ],
    });
    await using _screen = await render(lists(opened));
    await expect.element(page.getByText("3 open")).toBeVisible();
    await expect.element(page.getByRole("button", { name: /Renewals/ })).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: /Equipment/ }));
    expect(opened).toHaveBeenCalledWith("equipment");
    await userEvent.click(page.getByRole("button", { name: /Put away/ }));
    await expect.element(page.getByRole("button", { name: /Renewals/ })).toBeVisible();
  });

  it("makes a new list for the owner level and opens it; anyone else asks an agent", async () => {
    const ask = vi.fn((_draft: string) => {});
    setup({ lists: [def("equipment", "Equipment", 1)], ask });
    {
      await using _member = await render(lists());
      await expect.element(page.getByRole("button", { name: "New list" })).not.toBeInTheDocument();
      await userEvent.click(page.getByRole("button", { name: "Ask an agent to start one" }));
      expect(ask).toHaveBeenCalledWith("Start tracking ");
    }
    const createList = vi.fn(async (_input: unknown) => ({
      ok: true,
      list: { list: "leave_requests" },
    }));
    const opened = vi.fn((_list: string) => {});
    setup({ lists: [], canMakeList: true, createList, ask });
    await using _owner = await render(lists(opened));
    await expect
      .element(page.getByRole("button", { name: "Ask an agent to start one" }))
      .not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "New list" }));
    await userEvent.fill(page.getByRole("textbox", { name: "Name" }), "Leave requests");
    await userEvent.click(page.getByRole("button", { name: "Add field" }));
    await userEvent.fill(page.getByRole("textbox", { name: "Field name" }), "Starts");
    await userEvent.click(page.getByRole("button", { name: "Create list" }));
    expect(createList).toHaveBeenCalledWith({
      orgId: "org-1",
      name: "Leave requests",
      fields: [{ label: "Starts", type: "text" }],
      accept: ["number", "yesno", "remindOn", "check"],
    });
    expect(opened).toHaveBeenCalledWith("leave_requests");
  });
});
