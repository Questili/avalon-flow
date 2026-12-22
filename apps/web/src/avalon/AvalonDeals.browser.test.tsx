import {
  EnvironmentId,
  AvalonAgentId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordId,
  AvalonRecordKey,
  type AvalonDealPage as AvalonDealPageValue,
  type AvalonDealRow,
  type AvalonDealsResult,
  type AvalonDealStagesResult,
  type AvalonShell,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const state = vi.hoisted(() => ({
  deals: null as unknown,
  page: null as unknown,
  stages: null as unknown,
  move: null as unknown as (...args: Array<unknown>) => unknown,
  update: null as unknown as (...args: Array<unknown>) => unknown,
  setStages: null as unknown as (...args: Array<unknown>) => unknown,
  setQuietDays: null as unknown as (...args: Array<unknown>) => unknown,
}));

vi.mock(import("./useAvalonDeals"), () => {
  const ready = (value: unknown) => ({
    state: { _tag: "ready", value, stale: false },
    refresh: () => {},
  });
  const done = (deal: unknown) => ({ ok: true, value: { deal } });
  return {
    useAvalonDeals: (() => ready(state.deals)) as never,
    useAvalonDealPage: (() => ready(state.page)) as never,
    useAvalonDealStages: (() => ready(state.stages)) as never,
    useAvalonDealSend: (() => ({
      move: async (deal: unknown, to: unknown) => {
        state.move(deal, to);
        return done(deal);
      },
      update: async (input: unknown) => {
        state.update(input);
        return done(null);
      },
      create: async () => done(null),
      step: async () => done(null),
    })) as never,
    useAvalonDealStagesSet: (() => async (input: unknown) => {
      state.setStages(input);
      return { ok: true, value: state.stages };
    }) as never,
    useAvalonDealQuietDaysSet: (() => async (days: unknown) => {
      state.setQuietDays(days);
      return { ok: true, value: state.stages };
    }) as never,
  };
});

vi.mock(import("./useAvalonMoney"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonRates: () => null,
  useAvalonHomeCurrency: () => "EUR",
  useAvalonAskAgent: () => null,
  useAvalonLists: (() => ({ state: { _tag: "loading" } })) as never,
}));

// The company's sections as `avalon.access.me` has them; the switch's save writes them here.
const shell = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    held: null as unknown,
    canSet: true,
    answer: null as null | ((sent: unknown) => unknown),
    listeners,
    put(next: unknown) {
      this.held = next;
      for (const listener of listeners) listener();
    },
  };
});
vi.mock(import("./useAvalonShell"), async () => {
  const { useSyncExternalStore } = await import("react");
  const { avalonSectionNamed, avalonSectionNamedWords, avalonSectionOn, avalonShellChanged } =
    await import("@t3tools/client-runtime/avalon/avalonShell");
  const useAvalonShell = () =>
    useSyncExternalStore(
      (listener) => {
        shell.listeners.add(listener);
        return () => shell.listeners.delete(listener);
      },
      () => shell.held,
    ) as never;
  return {
    useAvalonShell,
    useAvalonSectionOn: ((_: unknown, id: "deals") =>
      avalonSectionOn(useAvalonShell(), id)) as never,
    useAvalonSectionNamed: (() => {
      const held = useAvalonShell();
      return (text: string) => avalonSectionNamed(held, text);
    }) as never,
    useAvalonSectionWords: ((_: unknown, words: object) =>
      avalonSectionNamedWords(useAvalonShell(), words)) as never,
    useAvalonSectionCanSet: () => shell.canSet,
    useAvalonSectionSet: (() => async (held: never, change: never) => {
      const sent = avalonShellChanged(held, change);
      const answer = shell.answer?.(sent);
      if (answer !== undefined) return answer;
      const value = { rev: sent.rev + 1, sections: sent.shell.sections };
      shell.put(value);
      return { ok: true, value };
    }) as never,
  };
});
vi.mock(import("./useAvalonWork"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonWork: (() => ({
    _tag: "ready",
    live: { seq: 1, summary: { parties: {} } },
    stale: false,
  })) as never,
  useAvalonWorkDirectory: (() => ({
    names: { people: new Map(), agents: new Map(), me: null, zone: null },
  })) as never,
}));
vi.mock(import("./useAvalonPlaces"), () => ({
  useAvalonDestinations: (() => ({
    destinations: ["chats", "tasks", "money", "clients", "docs"],
    known: true,
  })) as never,
}));
vi.mock(import("./useAvalonOwnerLevel"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonOwnerLevel: () => true,
  useAvalonSeesClients: () => true,
}));
// The Clients tab's own list is its tests'; here it is only where a hidden Deals tab lands.
vi.mock(import("./AvalonWorkClients"), async (importOriginal) => ({
  ...(await importOriginal()),
  AvalonWorkClientsList: (() => <p>Every client</p>) as never,
}));

import "~/index.css";
import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonDealPage } from "./AvalonDealPage";
import { AvalonDealStagesSettings } from "./AvalonDealsSetting";
import { AvalonPlaceView } from "./AvalonPlaceView";
import { AvalonSectionsSettings } from "./settings/AvalonSectionSwitch";

const zoya = AvalonPersonId.make("person-zoya");
const target = { environmentId: EnvironmentId.make("env-1"), orgId: AvalonOrgId.make("org-1") };
const directory = {
  names: { people: new Map([[zoya, "Zoya"]]), agents: new Map(), me: zoya, zone: null },
} as never;
const stages = [
  { id: "new", name: "New" },
  { id: "in-talks", name: "In talks" },
  { id: "proposal", name: "Proposal" },
];
const deal = (n: number, title: string, over: Partial<AvalonDealRow> = {}): AvalonDealRow => ({
  recordId: AvalonRecordId.make(`rec-${n}`),
  key: AvalonRecordKey.make(`DL-${n}`),
  title,
  state: "open",
  stage: "new",
  expectedAt: null,
  expectedAllDay: false,
  party: {
    recordId: AvalonRecordId.make("rec-c1"),
    key: AvalonRecordKey.make("C-1"),
    title: "Brightwater Clinics",
  },
  owner: { _tag: "person", personId: zoya },
  sensitive: false,
  next: null,
  can: { edit: true, move: true, give: true, mark: false },
  rev: 3,
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
  closedAt: null,
  ...over,
});
const dealsOn: AvalonShell = {
  rev: 0,
  sections: ["clients", "deals", "money", "invoices", "docs"].map((id) => ({ id, on: true })),
};

function setup(input: {
  readonly deals?: ReadonlyArray<AvalonDealRow>;
  readonly page?: AvalonDealPageValue;
  readonly stages?: AvalonDealStagesResult;
  /** The company's sections; Deals on unless given. */
  readonly shell?: AvalonShell | undefined;
  readonly canSet?: boolean;
}) {
  state.deals = {
    stages,
    deals: input.deals ?? [],
    more: 0,
    open: { count: input.deals?.length ?? 0, values: [{ minor: 2_100_000, currency: "EUR" }] },
    canCreate: true,
    seq: 1,
    asOf: "2026-11-20T00:00:00.000Z",
  } satisfies AvalonDealsResult;
  state.page = input.page ?? null;
  state.stages = input.stages ?? null;
  state.move = vi.fn();
  state.update = vi.fn();
  state.setStages = vi.fn();
  state.setQuietDays = vi.fn();
  shell.put(input.shell === undefined ? dealsOn : input.shell);
  shell.canSet = input.canSet ?? true;
  shell.answer = null;
  return {
    move: state.move,
    update: state.update,
    setStages: state.setStages,
    setQuietDays: state.setQuietDays,
  };
}

const dealPage = (row: AvalonDealRow): AvalonDealPageValue => ({
  deal: row,
  stages,
  notes: "",
  changes: [],
  steps: [],
  seq: 1,
});

const rhea = AvalonPersonId.make("person-rhea");
const chief = AvalonAgentId.make("agent-chief");
const quote = (n: number, title: string, accepted = false) => ({
  recordId: AvalonRecordId.make(`rec-q${n}`),
  key: AvalonRecordKey.make(`QT-${n}`),
  title,
  accepted,
});
/** Rhea, the owner, looking at Ambermill with Zoya and the Chief of staff. */
const company = {
  orgs: {
    orgs: [
      {
        orgId: target.orgId,
        agents: [{ agentId: chief, displayName: "Chief of staff", retired: false }],
      },
    ],
    me: [{ orgId: target.orgId, personId: rhea }],
  },
  people: [
    { personId: rhea, orgId: target.orgId, displayName: "Rhea" },
    { personId: zoya, orgId: target.orgId, displayName: "Zoya" },
  ],
  joined: null,
  invited: null,
  names: {
    people: new Map([
      [rhea, "Rhea"],
      [zoya, "Zoya"],
    ]),
    agents: new Map([[chief, "Chief of staff"]]),
    me: rhea,
    zone: null,
  },
} as never;

describe("one deal's page", () => {
  const pageElement = (held: typeof directory = directory) => (
    <AppAtomRegistryProvider>
      <AvalonDealPage
        {...target}
        dealKey={AvalonRecordKey.make("DL-7")}
        frame="page"
        directory={held}
        onOpenTask={() => {}}
        onOpenClient={() => {}}
        onStartProject={null}
        onClose={() => {}}
      />
    </AppAtomRegistryProvider>
  );
  const renderPage = (held: typeof directory = directory) => render(pageElement(held));

  it("lists its promises, ours then theirs, each with where it was made, and Add opens the form for this deal", async () => {
    const pilot = deal(7, "Clinic scheduling pilot");
    const promise = (key: string, title: string, side: "ours" | "theirs", from: object) =>
      ({
        recordId: AvalonRecordId.make(`rec-${key}`),
        orgId: target.orgId,
        key: AvalonRecordKey.make(key),
        title,
        state: "open",
        waitingOn: null,
        owner: { _tag: "person", personId: zoya },
        category: "obligation",
        side,
        dueAt: null,
        dueAllDay: false,
        late: false,
        confirmed: true,
        sensitive: false,
        working: false,
        pullRequest: null,
        rev: 1,
        createdAt: "2026-11-01T00:00:00.000Z",
        updatedAt: "2026-11-01T00:00:00.000Z",
        closedAt: null,
        from,
      }) as never;
    setup({
      page: {
        ...dealPage(pilot),
        promises: [
          promise("W-1", "Send the revised quote", "ours", {
            kind: "note",
            note: "At the site visit",
          }),
          promise("W-2", "Signed order form", "theirs", { kind: "meeting" }),
        ],
      },
    });
    const onAddTask = vi.fn();
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonDealPage
          {...target}
          dealKey={AvalonRecordKey.make("DL-7")}
          frame="page"
          directory={directory}
          onOpenTask={() => {}}
          onOpenClient={() => {}}
          onStartProject={null}
          onAddTask={onAddTask}
          onClose={() => {}}
        />
      </AppAtomRegistryProvider>,
    );
    await expect.element(page.getByRole("heading", { name: "Promises" })).toBeVisible();
    const rows = page.getByRole("button", { name: /Send the revised quote|Signed order form/ });
    expect(rows.elements().map((one) => one.textContent?.includes("Send"))).toEqual([true, false]);
    await expect.element(page.getByText("We promised")).toBeVisible();
    await expect.element(page.getByText("They owe")).toBeVisible();
    await expect.element(page.getByText("At the site visit")).toBeVisible();
    await expect.element(page.getByText("From a meeting")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Add" }));
    const field = page.getByRole("textbox", { name: "What did you agree?" });
    const text =
      "I’ll send the proof Friday. Brightwater will send the logos Monday. We might do a second cover.";
    await userEvent.fill(field, text);
    await expect.element(page.getByText(/We: Send the proof/)).toBeVisible();
    await expect.element(page.getByText(/Brightwater Clinics: Send the logos/)).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Keep draft" }));
    await userEvent.click(page.getByRole("button", { name: "Resume draft" }));
    await expect.element(field).toHaveValue(text);
    expect(onAddTask).not.toHaveBeenCalled();
  });

  it("moves to the next stage, wins, and loses with a reason", async () => {
    const pilot = deal(7, "Clinic scheduling pilot", { stage: "in-talks" });
    const { move } = setup({ page: dealPage(pilot) });
    await using _screen = await renderPage();
    await userEvent.click(page.getByRole("button", { name: "Move to Proposal" }));
    expect(move).toHaveBeenLastCalledWith(pilot, { _tag: "stage", stage: "proposal" });
    await userEvent.click(page.getByRole("button", { name: "Won", exact: true }));
    expect(move).toHaveBeenLastCalledWith(pilot, { _tag: "won" });
    await userEvent.click(page.getByRole("button", { name: "Lost", exact: true }));
    await userEvent.type(page.getByRole("dialog").getByRole("textbox"), "No budget this year");
    await userEvent.click(page.getByRole("button", { name: "Mark lost" }));
    expect(move).toHaveBeenLastCalledWith(pilot, { _tag: "lost", reason: "No budget this year" });
  });

  it("keeps a lost deal's reason and offers Reopen alone", async () => {
    const lost = deal(2, "Winter campaign", {
      state: "lost",
      stage: "proposal",
      lostReason: "went with someone cheaper",
      closedAt: "2026-11-17T09:00:00.000Z",
    });
    const { move } = setup({ page: dealPage(lost) });
    await using _screen = await renderPage();
    await expect.element(page.getByText("Why: went with someone cheaper")).toBeVisible();
    expect(page.getByRole("button", { name: "Won", exact: true }).elements()).toHaveLength(0);
    await userEvent.click(page.getByRole("button", { name: "Reopen" }));
    expect(move).toHaveBeenLastCalledWith(lost, { _tag: "reopen" });
  });

  it("hands the deal to someone else from Looked after by, and back", async () => {
    const pilot = deal(7, "Clinic scheduling pilot");
    const { update } = setup({ page: dealPage(pilot) });
    await using _screen = await renderPage(company);
    await userEvent.click(page.getByRole("button", { name: "Change who looks after it" }));
    await expect
      .element(page.getByRole("menuitem", { name: /Zoya/ }))
      .toHaveAttribute("aria-disabled", "true");
    await expect.element(page.getByRole("menuitem", { name: "Chief of staff" })).toBeVisible();
    await userEvent.click(page.getByRole("menuitem", { name: "You" }));
    expect(update).toHaveBeenLastCalledWith({
      key: pilot.key,
      rev: pilot.rev,
      owner: { _tag: "person", personId: rhea },
    });
  });

  it("offers no hand-over, and no way to take a concern off, to whoever may not edit the deal", async () => {
    setup({
      page: dealPage(
        deal(7, "Clinic scheduling pilot", {
          can: { edit: false, move: false, give: false, mark: false },
          concerns: [{ label: "Staff confidence" }],
        }),
      ),
    });
    await using _screen = await renderPage(company);
    await expect.element(page.getByText("Zoya")).toBeVisible();
    await expect.element(page.getByText("Staff confidence")).toBeVisible();
    expect(page.getByRole("button", { name: "Change who looks after it" }).elements()).toHaveLength(
      0,
    );
    expect(page.getByRole("button", { name: /^Remove / }).elements()).toHaveLength(0);
  });

  it("takes one concern off through the deal's own edit, keeping the rest", async () => {
    const pilot = deal(7, "Clinic scheduling pilot", {
      concerns: [
        { label: "Past system failed", heard: "The last one never worked for us" },
        { label: "Staff confidence" },
      ],
    });
    const { update } = setup({ page: dealPage(pilot) });
    await using _screen = await renderPage();
    await expect.element(page.getByText("“The last one never worked for us”")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Remove Past system failed" }));
    expect(update).toHaveBeenLastCalledWith({
      key: pilot.key,
      rev: pilot.rev,
      concerns: [{ label: "Staff confidence" }],
    });
  });

  it("links one of the client's quotes from Details, and None unlinks it", async () => {
    const quotes = [quote(3, "Phase two quote"), quote(17, "Pilot quote", true)];
    const open = deal(7, "Clinic scheduling pilot");
    const { update } = setup({ page: { ...dealPage(open), quotes } });
    await using screen = await renderPage();
    await userEvent.click(page.getByRole("button", { name: "Change quote" }));
    await expect.element(page.getByRole("menuitemradio", { name: "None" })).toBeChecked();
    await userEvent.click(page.getByRole("menuitemradio", { name: "Pilot quote · accepted" }));
    expect(update).toHaveBeenLastCalledWith({ key: open.key, rev: open.rev, quote: "QT-17" });
    await expect.element(page.getByRole("menu")).not.toBeInTheDocument();

    const linked = deal(7, "Clinic scheduling pilot", { quote: quotes[1], rev: 4 });
    state.page = { ...dealPage(linked), quotes };
    await screen.rerender(pageElement());
    await expect.element(page.getByRole("button", { name: "Mark won" })).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Change quote" }));
    await userEvent.click(page.getByRole("menuitemradio", { name: "None" }));
    expect(update).toHaveBeenLastCalledWith({ key: linked.key, rev: 4, quote: null });
  });

  it("says when the client has no quotes, with nothing to type, and Edit sends what changed", async () => {
    const open = deal(7, "Clinic scheduling pilot");
    const { update } = setup({ page: { ...dealPage(open), quotes: [] } });
    await using _screen = await renderPage();
    await expect
      .element(page.getByText("No quotes for Brightwater Clinics to link."))
      .toBeVisible();
    expect(page.getByRole("button", { name: "Change quote" }).elements()).toHaveLength(0);
    await userEvent.click(page.getByRole("button", { name: "Edit", exact: true }));
    const form = page.getByRole("dialog");
    const what = form.getByRole("textbox", { name: "What" });
    await userEvent.clear(what);
    await userEvent.type(what, "Clinic scheduling, phase one");
    expect(form.getByRole("combobox", { name: "Quote" }).elements()).toHaveLength(0);
    await userEvent.click(form.getByRole("button", { name: "Save" }));
    expect(update).toHaveBeenLastCalledWith({
      key: open.key,
      rev: open.rev,
      title: "Clinic scheduling, phase one",
    });
  });

  it("offers Mark won once its quote is accepted", async () => {
    const quoted = deal(4, "Warehouse app", { quote: quote(17, "QT-17", true) });
    const { move } = setup({ page: dealPage(quoted) });
    await using _screen = await renderPage();
    await userEvent.click(page.getByRole("button", { name: "Mark won" }));
    expect(move).toHaveBeenLastCalledWith(quoted, { _tag: "won" });
  });

  it("asks before converting a prospect, including when winning from an accepted quote", async () => {
    const quoted = deal(4, "Warehouse app", {
      party: {
        recordId: AvalonRecordId.make("rec-c1"),
        key: AvalonRecordKey.make("C-1"),
        title: "Willow",
        prospect: true,
      },
      quote: quote(17, "QT-17", true),
    });
    const { move } = setup({ page: dealPage(quoted) });
    await using _screen = await renderPage();
    const ask = page.getByRole("alertdialog");
    await userEvent.click(page.getByRole("button", { name: "Won", exact: true }));
    await expect.element(ask.getByText("Mark as won and make Willow a client.")).toBeVisible();
    await userEvent.click(ask.getByRole("button", { name: "Cancel" }));
    await userEvent.click(page.getByRole("button", { name: "Move to… Warehouse app" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Won" }));
    await userEvent.click(ask.getByRole("button", { name: "Cancel" }));
    await userEvent.click(page.getByRole("button", { name: "Mark won" }));
    await expect.element(ask).toBeVisible();
    expect(move).not.toHaveBeenCalled();
    await userEvent.click(ask.getByRole("button", { name: "Mark won" }));
    expect(move).toHaveBeenLastCalledWith(quoted, { _tag: "won" });
  });
});

describe("Settings → Deals", () => {
  const held = (can: boolean): AvalonDealStagesResult => ({
    stages: [...stages, { id: "deciding", name: "Deciding" }],
    rev: 5,
    can,
    open: can ? { new: 3, "in-talks": 4, proposal: 2, deciding: 2 } : {},
    quietDays: 14,
  });

  const renderSettings = () =>
    render(
      <AppAtomRegistryProvider>
        <AvalonDealStagesSettings {...target} />
      </AppAtomRegistryProvider>,
    );

  it("lets the owner rename and move a stage in its own dialog", async () => {
    const { setStages } = setup({ stages: held(true) });
    await using _screen = await renderSettings();
    await userEvent.click(page.getByRole("button", { name: "Edit stage: In talks" }));
    const form = page.getByRole("dialog");
    const name = form.getByRole("textbox", { name: "Name" });
    await userEvent.clear(name);
    await userEvent.type(name, "Talking");
    await userEvent.click(form.getByRole("button", { name: "Move up" }));
    await expect.element(form.getByText("1 of 4")).toBeVisible();
    await userEvent.click(form.getByRole("button", { name: "Save stage" }));
    expect(setStages).toHaveBeenCalledWith({
      rev: 5,
      stages: [
        { id: "in-talks", name: "Talking" },
        { id: "new", name: "New" },
        { id: "proposal", name: "Proposal" },
        { id: "deciding", name: "Deciding" },
      ],
    });
  });

  it("adds a stage at the end, and waits for a name that isn't there already", async () => {
    const { setStages } = setup({ stages: held(true) });
    await using _screen = await renderSettings();
    await userEvent.click(page.getByRole("button", { name: "Add stage" }));
    const form = page.getByRole("dialog");
    const add = form.getByRole("button", { name: "Add stage" });
    await expect.element(add).toBeDisabled();
    await userEvent.type(form.getByRole("textbox", { name: "Name" }), "proposal");
    await expect.element(form.getByText("“proposal” is there twice.")).toBeVisible();
    await userEvent.clear(form.getByRole("textbox", { name: "Name" }));
    await userEvent.type(form.getByRole("textbox", { name: "Name" }), "Signed off");
    await userEvent.click(add);
    expect(setStages).toHaveBeenCalledWith({
      rev: 5,
      stages: [...held(true).stages, { name: "Signed off" }],
    });
  });

  it("asks where a removed stage's open deals go before removing it", async () => {
    const { setStages } = setup({ stages: held(true) });
    await using _screen = await renderSettings();
    await userEvent.click(page.getByRole("button", { name: "Edit stage: Deciding" }));
    await userEvent.click(page.getByRole("button", { name: "Remove stage" }));
    const ask = page.getByRole("alertdialog");
    await expect.element(ask.getByText("2 open deals are in it. They move to:")).toBeVisible();
    expect(setStages).not.toHaveBeenCalled();
    await userEvent.click(ask.getByRole("button", { name: "Move 2 and remove" }));
    expect(setStages).toHaveBeenCalledWith({
      rev: 5,
      stages: [
        { id: "new", name: "New" },
        { id: "in-talks", name: "In talks" },
        { id: "proposal", name: "Proposal" },
      ],
      moveTo: { deciding: "new" },
    });
  });

  it("lets the owner pick when a deal goes quiet, saved as it is picked", async () => {
    const { setQuietDays, setStages } = setup({ stages: held(true) });
    await using _screen = await renderSettings();
    const days = page.getByRole("combobox", { name: "Days before a deal is quiet" });
    await expect.element(days).toHaveTextContent("14 days");
    await userEvent.click(days);
    await userEvent.click(page.getByRole("option", { name: "21 days" }));
    expect(setQuietDays).toHaveBeenCalledWith(21);
    expect(setStages).not.toHaveBeenCalled();
  });

  it("offers stage editing but no removal, deal counts or reminder controls to a Prospects editor", async () => {
    setup({ stages: { ...held(false), editStages: true, open: {} } });
    await using _screen = await renderSettings();
    await expect.element(page.getByRole("button", { name: "Add stage" })).toBeVisible();
    await expect.element(page.getByText("14 days")).toBeVisible();
    expect(page.getByRole("combobox").elements()).toHaveLength(0);
    await userEvent.click(page.getByRole("button", { name: "Edit stage: Deciding" }));
    expect(page.getByRole("button", { name: /Remove/ }).elements()).toHaveLength(0);
  });
  it("shows a teammate the stages to read, not change", async () => {
    setup({ stages: held(false) });
    await using _screen = await renderSettings();
    await expect
      .element(page.getByText("Owners and Prospects editors set the stages for the team."))
      .toBeVisible();
    await expect.element(page.getByText("Deciding")).toBeVisible();
    expect(page.getByRole("button", { name: /Edit stage/ }).elements()).toHaveLength(0);
    expect(page.getByRole("button", { name: "Add stage" }).elements()).toHaveLength(0);
    await expect.element(page.getByText("14 days")).toBeVisible();
    expect(page.getByRole("combobox").elements()).toHaveLength(0);
  });
});

describe("The Deals switch", () => {
  const held: AvalonDealStagesResult = { stages, rev: 5, can: true, open: {}, quietDays: 14 };
  const off: AvalonShell = {
    rev: 1,
    sections: dealsOn.sections.map((one) => (one.id === "deals" ? { ...one, on: false } : one)),
  };
  const place = () => (
    <AvalonPlaceView
      {...target}
      place="clients"
      tab="clients"
      onTab={() => {}}
      record={null}
      onGo={() => {}}
      openKey={null}
      onOpenKey={() => {}}
      dialog={null}
      onDialog={() => {}}
      docLink={() => ""}
    />
  );

  it("leaves deals out of Clients' tabs, on or off, and Spaces' switch turns them off and on", async () => {
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    await using _restore = {
      [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
    };
    setup({ stages: held, deals: [deal(1, "Clinic rollout")] });
    await page.viewport(1440, 900);
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonSectionsSettings {...target} />
        <AvalonDealStagesSettings {...target} />
        {place()}
      </AppAtomRegistryProvider>,
      { router: "/avalon/env-1/org-1/clients" },
    );
    // Deals live in Prospects: Clients has its own two tabs only.
    await expect.element(page.getByRole("button", { name: "Projects", exact: true })).toBeVisible();
    expect(page.getByRole("button", { name: "Deals", exact: true }).elements()).toHaveLength(0);
    await expect.element(page.getByText("Every client")).toBeVisible();
    const toggle = page.getByRole("switch", { name: "Prospects", exact: true });
    await expect.element(toggle).toBeChecked();

    await userEvent.click(toggle);
    await expect.element(toggle).not.toBeChecked();
    await expect
      .element(
        page.getByText(
          "Prospects is off, so these settings aren't used until you turn it back on.",
        ),
      )
      .toBeVisible();
    // The stages stay there to change while off.
    await expect.element(page.getByRole("button", { name: "Edit stage: New" })).toBeVisible();

    await userEvent.click(toggle);
    await expect.element(toggle).toBeChecked();
    expect(page.getByRole("button", { name: "Deals", exact: true }).elements()).toHaveLength(0);
  });

  it("does not duplicate the Deals switch on the deal stages page", async () => {
    setup({ stages: held, canSet: true });
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonDealStagesSettings {...target} />
      </AppAtomRegistryProvider>,
    );
    await expect.element(page.getByText("Deciding").or(page.getByText("Proposal"))).toBeVisible();
    expect(page.getByRole("switch").elements()).toHaveLength(0);
  });

  it("keeps the switch in Spaces where it was when someone changed it since, and says so", async () => {
    setup({ stages: held, shell: dealsOn });
    shell.answer = () => {
      shell.put(off);
      return {
        ok: false,
        changed: true,
        problem:
          "This changed while you were looking at it. Here is the latest, so check it and try again.",
      };
    };
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonSectionsSettings {...target} />
      </AppAtomRegistryProvider>,
    );
    const toggle = page.getByRole("switch", { name: "Prospects", exact: true });
    await userEvent.click(toggle);
    await expect
      .element(page.getByText("This changed while you were looking at it.", { exact: false }))
      .toBeVisible();
    await expect.element(toggle).not.toBeChecked();
  });
});

describe("Settings › Spaces", () => {
  const sections = () => (
    <AppAtomRegistryProvider>
      <AvalonSectionsSettings {...target} />
    </AppAtomRegistryProvider>
  );

  it("switches Money off and on, and says Invoices and quotes is off because of it", async () => {
    setup({});
    await using _screen = await render(sections());
    const money = page.getByRole("switch", { name: "Money", exact: true });
    const invoices = page.getByRole("switch", { name: "Invoices and quotes" });
    await expect.element(money).toBeChecked();
    await userEvent.click(money);
    await expect.element(money).not.toBeChecked();
    // Held off by Money: it explains rather than offering a switch that would be refused.
    await expect.element(invoices).not.toBeChecked();
    await expect.element(invoices).toBeDisabled();
    await expect.element(page.getByText("Off because Money is off.")).toBeVisible();
    await userEvent.click(money);
    await expect.element(money).toBeChecked();
    await expect.element(invoices).toBeChecked();
    await expect.element(invoices).toBeEnabled();
  });

  it("shows the host's refusal in place and keeps the switch as saved", async () => {
    setup({});
    shell.answer = () => ({
      ok: false,
      changed: false,
      problem: "Turn off Invoices and quotes first: invoices need Clients.",
    });
    await using _screen = await render(sections());
    const clients = page.getByRole("switch", { name: "Clients", exact: true });
    await userEvent.click(clients);
    await expect
      .element(page.getByText("Turn off Invoices and quotes first: invoices need Clients."))
      .toBeVisible();
    await expect.element(clients).toBeChecked();
  });

  it("says the host's words when someone changed it since, and shows what they saved", async () => {
    setup({});
    const moneyOff: AvalonShell = {
      rev: 4,
      sections: dealsOn.sections.map((one) => (one.id === "money" ? { ...one, on: false } : one)),
    };
    shell.answer = () => {
      shell.put(moneyOff);
      return {
        ok: false,
        changed: true,
        problem:
          "Someone else changed the sections just now, so nothing was saved. Check them and save again.",
      };
    };
    await using _screen = await render(sections());
    await userEvent.click(page.getByRole("switch", { name: "Prospects", exact: true }));
    await expect
      .element(
        page.getByText(
          "Someone else changed the sections just now, so nothing was saved. Check them and save again.",
          { exact: true },
        ),
      )
      .toBeVisible();
    await expect
      .element(page.getByRole("switch", { name: "Prospects", exact: true }))
      .toBeChecked();
    await expect
      .element(page.getByRole("switch", { name: "Money", exact: true }))
      .not.toBeChecked();
  });

  it("calls Clients by the company's name, and goes back to Avalon's", async () => {
    setup({});
    await using _screen = await render(sections());
    await userEvent.click(page.getByRole("button", { name: "Rename" }));
    await userEvent.fill(page.getByLabelText("Plural"), "Patients");
    await userEvent.fill(page.getByLabelText("Singular"), "patient");
    await userEvent.click(page.getByRole("button", { name: "Save name" }));
    await expect.element(page.getByRole("switch", { name: "Patients" })).toBeVisible();
    await expect.element(page.getByText("Patients, one patient")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Use Avalon Flow's name" }));
    await expect.element(page.getByRole("switch", { name: "Clients", exact: true })).toBeVisible();
  });

  it("opens Pipeline stages from Spaces and omits the legacy list-section control", async () => {
    setup({});
    await using screen = await render(sections(), { router: "/avalon?settings=sections" });
    expect(page.getByText("Show a list as a section").query()).toBeNull();
    await userEvent.click(page.getByRole("button", { name: "Open pipeline stages" }));
    await vi.waitFor(() => expect(screen.router!.state.location.searchStr).toBe("?settings=deals"));
  });

  it("offers a teammate nothing to switch", async () => {
    setup({ canSet: false });
    await using _screen = await render(sections());
    expect(page.getByRole("switch").elements()).toHaveLength(0);
  });
});
