import { environmentConnectionAtom } from "@t3tools/client-runtime/state/runtime";
import {
  makeAvalonLiveHooks,
  useAvalonLiveViewer,
} from "@t3tools/client-runtime/avalon/react/avalonHookApp";
import * as Option from "effect/Option";
import * as Cause from "effect/Cause";
import {
  AVAILABLE_CONNECTION_STATE,
  EnvironmentRegistry,
} from "@t3tools/client-runtime/connection";
import { avalonLiveViewer } from "@t3tools/client-runtime/avalon/avalonScreenLive";
import { RegistryContext } from "@effect/atom-react";
import { avalonTeamAccessAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import { makeAvalonClient } from "@t3tools/client-runtime/avalon/avalonClient";
import { makeAvalonScreenReads } from "@t3tools/client-runtime/avalon/avalonScreenReads";
import { makeAvalonSpaceHooks } from "@t3tools/client-runtime/avalon/react/avalonSpaceHooks";
import * as Layer from "effect/Layer";
import * as Effect from "effect/Effect";
import { Atom, AtomRegistry, AsyncResult } from "effect/reactivity";
import {
  avalonSpaceAmount,
  avalonSpaceValueText,
} from "@t3tools/client-runtime/avalon/avalonSpace";
import {
  EnvironmentId,
  AvalonOrgId,
  AvalonPersonId,
  type AvalonSpaceFigure,
  type AvalonSpaceRecordBlock as RecordBlock,
  type AvalonSpaceView,
} from "@t3tools/contracts";
import { mSource } from "gt-react-native";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

import { AvalonSpaceFigureBlock, AvalonSpaceRecordBlock } from "./AvalonSpaceValues";
import type { AvalonSpaceKit } from "./state/avalonSpaceKit";

type Props = { readonly children?: ReactNode; readonly onPress?: () => void };
const alert = vi.hoisted(() => vi.fn());
vi.mock("react-native", () => ({
  Alert: { alert },
  Platform: { OS: "ios" },
  View: ({ children }: Props) => <div>{children}</div>,
  Pressable: ({ children, onPress }: Props) => (
    <button type="button" onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Props) => <span>{children}</span>,
}));
vi.mock("../../components/ui/ListActionRow", () => ({
  ListActionRow: ({ label, detail, onPress }: Props & { label: string; detail?: string }) => (
    <>
      <button type="button" onClick={onPress}>
        {label}
      </button>
      {detail}
    </>
  ),
}));
vi.mock("./components/AvalonWorkPieces", () => ({
  AvalonWorkPrivateMark: ({ label }: { label: string }) => <span>{label}</span>,
}));
vi.mock("./components/AvalonDayField", () => ({ AvalonDayField: () => null }));
vi.mock("./state/useAvalonShell", () => ({ useAvalonSectionOn: () => true }));

const block: AvalonSpaceFigure = {
  type: "figure",
  id: "pipeline",
  source: { list: "deals", where: [{ field: "party", op: "is", value: "$param.key" }] },
  agg: { op: "sum", field: "value" },
  groupBy: "stage",
};
const can = { edit: false, remove: false };
const list: AvalonSpaceView["lists"][number] = {
  list: "deals",
  fields: [
    { name: "title", kind: "text", label: "Name", writes: false },
    { name: "value", kind: "money", label: "Value", writes: false, note: "Open deals only" },
    {
      name: "stage",
      label: "Stage",
      kind: "choice",
      writes: true,
      options: [
        { id: "new", name: "New" },
        { id: "talks", name: "In talks" },
      ],
    },
  ],
  rows: [
    {
      key: "DL-1",
      rev: 1,
      can,
      values: { title: "Other", party: "C-2", value: { minor: 9900, currency: "EUR" } },
    },
    {
      key: "DL-2",
      rev: 1,
      can,
      values: {
        title: "Mine",
        party: "C-1",
        stage: "talks",
        value: { minor: 300, currency: "EUR" },
      },
    },
  ],
  more: 0,
};

function space(overrides: Partial<AvalonSpaceView>): AvalonSpaceKit {
  const view: AvalonSpaceView = {
    space: "prospects",
    me: "reader",
    rev: 0,
    from: "starter",
    body: { name: "Prospects", version: 1, pages: [{ id: "home", blocks: [block] }] },
    history: [],
    can: { add: [] },
    people: [],
    lists: [list],
    ...overrides,
  };
  return {
    view,
    target: { environmentId: EnvironmentId.make("env-1"), orgId: AvalonOrgId.make("org-1") },
    text: (field, value) => avalonSpaceValueText(view, field, value, { day: String, locale: "en" }),
    amount: (amount, currency) => avalonSpaceAmount(amount, currency, "en"),
    m: mSource,
    now: 0,
    param: "C-1",
    openKey: "C-1",
    owner: null,
    settling: false,
    narrowTo: vi.fn(),
    reshape: vi.fn(),
    open: vi.fn(),
    send: { rows: vi.fn(), change: vi.fn(), shape: vi.fn() },
  };
}

const text = (node: ReactNode) => renderToStaticMarkup(node).replace(/<[^>]+>/g, "");

it("uses the matching whole-block summary, keeps currencies separate and never calls a hidden sum zero", () => {
  const sums = [
    { amount: 7400, currency: "EUR" },
    { amount: 2500, currency: "GBP" },
  ];
  const kit = space({
    lists: [{ ...list, more: 12 }],
    summaries: [
      { id: "other", count: 80, sums: [{ amount: 8800, currency: "EUR" }] },
      {
        id: block.id,
        count: 14,
        currency: "EUR",
        sums,
        groups: [
          { value: "new", count: 2, unseen: true, sums: [{ amount: 0, currency: "EUR" }] },
          { value: "talks", count: 12, sums },
        ],
      },
    ],
  });
  const shown = text(<AvalonSpaceFigureBlock block={block} kit={kit} />);
  expect(shown).toContain("€74 + £25");
  expect(shown).toContain("NewNone");
  expect(shown).toContain("In talks€74 + £25");
  expect(shown).not.toMatch(/€0|€3|€88|€99/);
  const hidden = space({
    summaries: [{ id: block.id, count: 2, unseen: true, sums: [{ amount: 0, currency: "EUR" }] }],
  });
  const hiddenTotal = text(<AvalonSpaceFigureBlock block={block} kit={hidden} />);
  expect(hiddenTotal).toContain("TotalNone");
  expect(hiddenTotal).not.toContain(block.id);
  const denied = space({ lists: [], summaries: kit.view.summaries });
  expect(text(<AvalonSpaceFigureBlock block={block} kit={denied} />)).not.toContain("€");
});

it("filters a complete list to the open record, but never totals a partial page", () => {
  const shown = text(<AvalonSpaceFigureBlock block={block} kit={space({})} />);
  expect(shown).toContain("€3Open deals only");
  expect(shown).toContain("New€0");
  expect(shown).toContain("In talks€3");
  const partial = space({ lists: [{ ...list, more: 1 }] });
  expect(text(<AvalonSpaceFigureBlock block={block} kit={partial} />)).not.toContain("€");
});

it("shows the selected task brief directly without a second open button", () => {
  const row = { ...list.rows[0]!, key: "W-5", values: { title: "Reminders" } };
  const kit = space({
    lists: [{ ...list, list: "work", rows: [row] }],
    opened: [
      {
        list: "work",
        row,
        brief: "Check the proof.",
        project: "Spring",
        checklist: [{ title: "Verify date", done: true }],
      },
    ],
  });
  const shown = text(
    <AvalonSpaceRecordBlock
      kit={{ ...kit, param: "W-5" }}
      block={{ type: "record", id: "task", list: "work", fields: ["title"] }}
    />,
  );
  expect(shown).toContain("Check the proof.");
  expect(shown).toContain("Spring");
  expect(shown).toContain("✓ Verify date");
  expect(shown).not.toContain("Open task");
});
it("scopes a direct read to its record and list, respects privacy and shows only configured fields", () => {
  const record: RecordBlock = {
    type: "record",
    id: "record",
    list: "clients",
    fields: ["title", "stage"],
  };
  const row = {
    key: "C-1",
    rev: 1,
    can,
    sensitive: true as const,
    values: { title: "Direct", stage: "new", value: "Not selected" },
  };
  const kit = space({
    lists: [{ ...list, list: "clients", more: 1 }],
    opened: [
      { list: "deals", row: { ...row, values: { title: "Other record" } } },
      { list: "clients", row },
    ],
  });
  const shown = text(<AvalonSpaceRecordBlock block={record} kit={kit} />);
  expect(shown).toContain("Direct");
  expect(shown).toContain("Private");
  expect(shown).toContain("StageNew");
  expect(shown).not.toMatch(/Other record|Not selected/);
  expect(shown).not.toContain("Open details");
  const editable = space({
    lists: [{ ...list, list: "clients", rows: [{ ...row, can: { ...can, edit: true } }] }],
  });
  const edited = text(<AvalonSpaceRecordBlock block={record} kit={editable} />);
  expect(edited).toContain("StageNew");
  expect(edited).not.toContain("Open details");
  const gone = text(<AvalonSpaceRecordBlock block={record} kit={{ ...kit, param: "C-3" }} />);
  expect(gone).toContain("in this space.");
  expect(gone).not.toContain("Direct");
  expect(gone).not.toContain("Open details");
});

it("offers a team list entry's writable fields as editors, keeps its title and never a stuck status", () => {
  const fields: AvalonSpaceView["lists"][number]["fields"] = [
    { name: "title", kind: "text", label: "Release", writes: true },
    {
      name: "state",
      kind: "choice",
      label: "Status",
      writes: true,
      options: [
        { id: "open", name: "Planned" },
        { id: "done", name: "Shipped" },
      ],
    },
    { name: "days", kind: "number", label: "Days", writes: true },
    { name: "notes", kind: "text", label: "Notes", writes: false },
    { name: "remaining", kind: "number", label: "Remaining", writes: false },
  ];
  const record: RecordBlock = {
    type: "record",
    id: "release",
    list: "list:releases",
    fields: ["title", "state", "days", "notes", "remaining"],
  };
  const row = (states: ReadonlyArray<string>) => ({
    key: "R-1",
    rev: 1,
    can: { edit: true, remove: false, states },
    values: { title: "Spring launch", state: "open", days: 4, notes: "Proofed", remaining: 0 },
    rollups: {
      average_time: { count: 2, totals: [], value: 1.5 },
      parts_used: {
        count: 3,
        totals: [
          { currency: "EUR", minor: 7400 },
          { currency: "GBP", minor: 2500 },
        ],
      },
    },
  });
  const kitFor = (states: ReadonlyArray<string>, mayChange: boolean) => ({
    ...space({ lists: [{ list: "list:releases", fields, rows: [row(states)], more: 0 }] }),
    param: "R-1",
    mayChange,
  });
  const html = (kit: AvalonSpaceKit) =>
    renderToStaticMarkup(<AvalonSpaceRecordBlock block={record} kit={kit} />);
  const open = html(kitFor(["done"], true));
  expect(open).toContain("Spring launch");
  expect(open).toContain("Parts used");
  expect(open).not.toMatch(/<button[^>]*>Remaining<\/button>/);
  const projected = text(<AvalonSpaceRecordBlock block={record} kit={kitFor(["done"], true)} />);
  expect(projected).toContain("Remaining0");
  expect(projected).toContain("Average timeCount: 2 · 1.5");
  expect(open).toContain("Count: 3 · EUR €74 · GBP £25");
  expect(open).toMatch(/<button[^>]*>Release<\/button>/);
  expect(open).toMatch(/<button[^>]*>Status<\/button>/);
  expect(open).toMatch(/<button[^>]*>Days<\/button>/);
  expect(open).not.toMatch(/<button[^>]*>Notes<\/button>/);
  expect(text(<AvalonSpaceRecordBlock block={record} kit={kitFor(["done"], true)} />)).toContain(
    "NotesProofed",
  );
  const stuck = html(kitFor([], true));
  expect(stuck).not.toMatch(/<button[^>]*>Status<\/button>/);
  expect(stuck).toMatch(/<button[^>]*>Days<\/button>/);
  expect(text(<AvalonSpaceRecordBlock block={record} kit={kitFor([], true)} />)).toContain(
    "StatusPlanned",
  );
  expect(html(kitFor(["done"], false))).not.toContain("<button");
});

it("edits a prospect's fields only as its host allows, picks who looks after it and removes it with Undo", async () => {
  const fields: AvalonSpaceView["lists"][number]["fields"] = [
    { name: "title", kind: "text", label: "Name", writes: true },
    { name: "source", kind: "text", label: "Came from", writes: true },
    { name: "owner", kind: "person", label: "Looks after", writes: true },
    { name: "notes", kind: "text", label: "Notes", writes: true, multiline: true },
    { name: "updated", kind: "date", label: "Last changed", writes: false },
  ];
  const record: RecordBlock = {
    type: "record",
    id: "prospect-record",
    list: "clients",
    fields: ["title", "source", "owner", "notes", "updated"],
  };
  const change = vi.fn<AvalonSpaceKit["send"]["change"]>();
  // The host's own answers: the owner level edits, hands over and removes; a teammate who looks
  // after it edits but neither hands it on nor removes it.
  const kitFor = (ownerLevel: boolean, mayChange: boolean): AvalonSpaceKit => {
    const kit = space({
      people: [
        { id: "person:ana", name: "Ana" },
        { id: "person:bo", name: "Bo" },
      ],
      lists: [
        {
          list: "clients",
          fields: fields.map((f) => (f.name === "owner" ? { ...f, writes: ownerLevel } : f)),
          rows: [
            {
              key: "C-1",
              rev: 1,
              can: { edit: true, remove: ownerLevel },
              values: { title: "Acme", source: "Fair", owner: "person:ana", notes: null },
            },
          ],
          more: 0,
        },
      ],
    });
    return { ...kit, mayChange, send: { ...kit.send, change } };
  };
  const html = (kit: AvalonSpaceKit) =>
    renderToStaticMarkup(<AvalonSpaceRecordBlock block={record} kit={kit} />);
  const ownerKit = kitFor(true, true);
  const owner = html(ownerKit);
  expect(owner.match(/Acme/g)).toHaveLength(1);
  const row = ownerKit.view.lists[0]!.rows[0]!;
  const paired: AvalonSpaceKit = {
    ...ownerKit,
    view: {
      ...ownerKit.view,
      opened: [{ list: "clients", row }],
      body: {
        ...ownerKit.view.body,
        pages: [
          {
            id: "client",
            param: "key",
            blocks: [record, { type: "slot", id: "controls", slot: "clientActions" }],
          },
        ],
      },
    },
  };
  const extra = html(paired);
  expect(extra).not.toMatch(/Acme|Remove/);
  expect(extra).toContain("Came from");
  expect(extra).toContain("Notes");
  expect(
    text(<AvalonSpaceRecordBlock block={{ ...record, fields: ["title"] }} kit={paired} />),
  ).toBe("");
  for (const label of ["Name", "Came from", "Looks after", "Notes", "Remove"])
    expect(owner).toMatch(new RegExp(`<button[^>]*>${label}</button>`));
  const teammate = html(kitFor(false, true));
  for (const label of ["Name", "Came from", "Notes"])
    expect(teammate).toMatch(new RegExp(`<button[^>]*>${label}</button>`));
  expect(teammate).not.toMatch(/<button[^>]*>(Looks after|Remove)<\/button>/);
  expect(text(<AvalonSpaceRecordBlock block={record} kit={kitFor(false, true)} />)).toContain(
    "Looks afterAna",
  );
  expect(html(kitFor(true, false))).not.toContain("<button");

  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const press = (label: string) =>
    act(async () =>
      [...container.querySelectorAll("button")]
        .find((one) => one.textContent === label)
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true })),
    );
  try {
    await act(async () =>
      root.render(<AvalonSpaceRecordBlock block={record} kit={kitFor(true, true)} />),
    );
    await press("Looks after");
    expect(container.textContent).toContain("✓ Ana");
    expect(container.textContent).toContain("Bo");
    await press("Cancel");

    change
      .mockResolvedValueOnce({ ok: false, changed: false, problem: "Not now" })
      .mockResolvedValueOnce({ ok: true, value: { key: "C-1", rev: 2 } })
      .mockResolvedValueOnce({ ok: true, value: { key: "C-1", rev: 3 } });
    const confirm = async () => {
      const buttons = alert.mock.lastCall?.[2] as Array<{ style: string; onPress: () => void }>;
      expect(buttons.map((button) => button.style)).toEqual(["cancel", "destructive"]);
      await act(async () => buttons[1]!.onPress());
    };
    await press("Remove");
    expect(change).not.toHaveBeenCalled();
    await confirm();
    expect(container.textContent).toContain("Not now");
    await press("Remove");
    await confirm();
    expect(change).toHaveBeenLastCalledWith({
      _tag: "remove",
      list: "clients",
      key: "C-1",
      rev: 1,
    });
    expect(container.textContent).toContain("Removed: Acme");
    await press("Undo");
    expect(change).toHaveBeenLastCalledWith({
      _tag: "restore",
      list: "clients",
      key: "C-1",
      rev: 2,
    });
    expect(container.textContent).toContain("Came from");
    expect(container.textContent).not.toContain("Removed");
  } finally {
    await act(async () => root.unmount());
  }
});

function makeSpaceApp() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const registry = AtomRegistry.make();
  // No host reply until the test supplies one.
  const runtime = Atom.runtime(Layer.effect(EnvironmentRegistry.EnvironmentRegistry, Effect.never));
  const { avalonClient } = makeAvalonClient(runtime, registry);
  return {
    runtime,
    registry,
    avalonClient,
    avalonReads: makeAvalonScreenReads(avalonClient, registry),
    useLiveActive: () => true,
    useAtomCommand: () => vi.fn(),
    avalonHostConnected: () => true,
    newId: () => "id",
  };
}

it("never shows a former viewer's result while the next Space read is pending", async () => {
  const { target, view } = space({ me: "person:reader" });
  const { environmentId, orgId } = target;
  const app = makeSpaceApp();
  const { registry, runtime, avalonClient } = app;
  const { useAvalonSpace } = makeAvalonSpaceHooks(app);
  const access = avalonTeamAccessAtom(runtime, environmentId, orgId);
  const me = { personId: AvalonPersonId.make("reader"), access: "owner" as const };
  registry.ensureNode(access).setInitialValue(AsyncResult.success(me));
  const request = { environmentId, input: { orgId, space: view.space, homeOnly: true as const } };
  const atom = avalonClient.spaceLive(request, {
    viewer: avalonLiveViewer(target, me),
    active: true,
  });
  registry.ensureNode(atom).setInitialValue(AsyncResult.success(view));
  const next = { ...me, personId: AvalonPersonId.make("next") };
  function Read() {
    const result = useAvalonSpace(target, view.space);
    return result._tag === "ready" ? result.value.body.name : result._tag;
  }
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        <RegistryContext.Provider value={registry}>
          <Read />
        </RegistryContext.Provider>,
      ),
    );
    expect(container.textContent).toBe("Prospects");
    await act(async () => registry.ensureNode(access).setInitialValue(AsyncResult.success(next)));
    expect(container.textContent).toBe("loading");
    const replacement = avalonClient.spaceLive(request, {
      viewer: avalonLiveViewer(target, next),
      active: true,
    });
    await act(async () =>
      registry.ensureNode(replacement).setInitialValue(
        AsyncResult.success({
          ...view,
          me: "person:next",
          body: { ...view.body, name: "Next reader" },
        }),
      ),
    );
    expect(container.textContent).toBe("Next reader");
  } finally {
    await act(async () => root.unmount());
    registry.dispose();
  }
});

it("a replacement registration cannot replay a Space even with the same person and role", async () => {
  const app = makeSpaceApp();
  const { registry, runtime, avalonClient } = app;
  const { target, view } = space({ me: "person:reader" });
  const { environmentId, orgId } = target;
  const { useAvalonSpace } = makeAvalonSpaceHooks(app);
  const connection = environmentConnectionAtom(runtime, environmentId);
  const register = (supervisor: object) =>
    registry
      .ensureNode(connection)
      .setInitialValue(
        AsyncResult.success([AVAILABLE_CONNECTION_STATE, Option.none(), supervisor] as never),
      );
  const first = {};
  register(first);
  const access = avalonTeamAccessAtom(runtime, environmentId, orgId);
  const me = { personId: AvalonPersonId.make("reader"), access: "owner" as const };
  registry.ensureNode(access).setInitialValue(AsyncResult.success(me));
  function Read() {
    const result = useAvalonSpace(target, view.space);
    return result._tag === "ready" ? result.value.body.name : result._tag;
  }
  function Scope() {
    return useAvalonLiveViewer(app, target).viewer;
  }
  const container = document.createElement("div");
  const root = createRoot(container);
  const show = (node: ReactNode) =>
    act(async () =>
      root.render(<RegistryContext.Provider value={registry}>{node}</RegistryContext.Provider>),
    );
  try {
    await show(<Scope />);
    const viewer = container.textContent!;
    expect(viewer).not.toBe("");
    const atom = avalonClient.spaceLive(
      { environmentId, input: { orgId, space: view.space, homeOnly: true } },
      { viewer, active: true },
    );
    registry.ensureNode(atom.initialValueTarget ?? atom).setInitialValue(AsyncResult.success(view));
    await show(<Read />);
    expect(container.textContent).toBe("Prospects");
    await show(null);
    register(first);
    registry.ensureNode(access).setInitialValue(AsyncResult.success(me));
    await show(<Read />);
    expect(container.textContent).toBe("Prospects");
    await show(null);
    register({});
    registry.ensureNode(access).setInitialValue(AsyncResult.success(me));
    await show(<Read />);
    expect(container.textContent).toBe("loading");
  } finally {
    await act(async () => root.unmount());
    registry.dispose();
  }
});

it("uses a plain Money read on an older host even when access.me failed", async () => {
  const app = makeSpaceApp();
  const { registry, runtime, avalonClient } = app;
  const { target } = space({});
  const { environmentId, orgId } = target;
  const { useAvalonMoneyLive } = makeAvalonLiveHooks(app);
  registry
    .ensureNode(avalonTeamAccessAtom(runtime, environmentId, orgId))
    .setInitialValue(AsyncResult.failure(Cause.die("unavailable")));
  const streamed = avalonClient.moneyStreamed({ environmentId, input: { orgId } });
  registry.ensureNode(streamed).setInitialValue(false);
  function Read() {
    return useAvalonMoneyLive(target, "cash") === null ? "plain" : "not plain";
  }
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        <RegistryContext.Provider value={registry}>
          <Read />
        </RegistryContext.Provider>,
      ),
    );
    expect(container.textContent).toBe("plain");
    await act(async () => registry.ensureNode(streamed).setInitialValue(true));
    expect(container.textContent).toBe("not plain");
  } finally {
    await act(async () => root.unmount());
    registry.dispose();
  }
});
