import { avalonSpaceRecordExtras } from "@t3tools/client-runtime/avalon/avalonSpaceRecordActions";
import {
  EnvironmentId,
  AvalonOrgId,
  type AvalonSpaceActions as Actions,
  type AvalonSpaceBlock,
  type AvalonSpaceList,
} from "@t3tools/contracts";
import { mSource } from "gt-react-native";
import { act, type ComponentProps, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import type { AvalonListPickRow } from "./components/AvalonListPickRow";
import type { AvalonWorkTextField } from "./components/AvalonWorkPieces";
import {
  AvalonSpaceDraftProvider,
  AvalonSpaceAddDraft,
  useAvalonSpaceActionAdds,
  useAvalonSpaceRegisterAdds,
} from "./AvalonSpaceActions";
import type { AvalonSpaceKit } from "./state/avalonSpaceKit";
import type { AlertButton } from "react-native";

const phone = vi.hoisted(() => ({
  alert: vi.fn<(title: string, message?: string, buttons?: AlertButton[]) => void>(),
  navigate: vi.fn(),
  change: true,
  deal: true,
  entry: true,
  connected: true,
}));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => phone }));
vi.mock("./state/useAvalonHost", () => ({
  useAvalonHostAt: () => ({ _tag: "host", environmentId: "env-1", connected: phone.connected }),
}));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: (atom: "change" | "deal" | "entry" | object | boolean) =>
    typeof atom !== "string"
      ? atom
      : atom === "change"
        ? phone.change
          ? "granted"
          : "refused"
        : phone[atom],
}));
vi.mock("./components/AvalonDayField", () => ({ AvalonDayField: () => null }));
vi.mock("./state/avalonClient", () => ({
  avalonClient: {
    spaceChange: { permissionStateAtom: () => "change" },
    workDealCreate: { permissionAtom: () => "deal" },
    workCreate: { permissionAtom: () => "entry" },
  },
}));
vi.mock("../../lib/uuid", () => {
  let next = 0;
  return { uuidv4: () => `test-request-${++next}` };
});
type Children = { readonly children: ReactNode };
vi.mock("react-native", () => ({
  ActivityIndicator: () => null,
  Alert: { alert: phone.alert },
  Platform: { OS: "ios" },
  useWindowDimensions: () => ({ width: 390, fontScale: 1 }),
  View: ({ children }: Children) => <div>{children}</div>,
  Pressable: ({
    children,
    accessibilityLabel,
    onPress,
    disabled,
  }: Children & {
    readonly accessibilityLabel: string;
    readonly onPress: () => void;
    readonly disabled: boolean;
  }) => (
    <button type="button" aria-label={accessibilityLabel} disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Children) => <span>{children}</span>,
}));
vi.mock("../../components/ui/Notice", () => ({
  Notice: ({ message }: { message: string }) => <p role="alert">{message}</p>,
}));
vi.mock("./components/AvalonListPickRow", () => ({
  AvalonListPickRow: ({ choices, onPick }: ComponentProps<typeof AvalonListPickRow>) =>
    choices.map(({ value, label }) => (
      <button key={value} aria-label={label} type="button" onClick={() => onPick(value)} />
    )),
}));
vi.mock("./components/AvalonWorkPieces", () => ({
  useAvalonAskBeforeDiscard: () => () => {},
  AvalonWorkTextField: ({
    label,
    value,
    onChangeText,
    disabled,
  }: ComponentProps<typeof AvalonWorkTextField>) => (
    <input
      aria-label={label}
      disabled={disabled}
      value={value}
      onInput={(event) => onChangeText(event.currentTarget.value)}
      readOnly
    />
  ),
}));

const prospect: Actions["items"][number] = {
  id: "new-prospect",
  label: "New prospect",
  op: "record.add",
  list: "clients",
  ask: ["title", "source"],
  set: { kind: "prospect" },
};
const deal: Actions["items"][number] = {
  id: "new-deal",
  label: "New deal",
  op: "record.add",
  list: "deals",
  ask: ["title"],
};
const entry: Actions["items"][number] = {
  id: "new-lead",
  label: "New lead",
  op: "record.add",
  list: "list:leads",
  ask: ["title"],
};

// The bar's add menu, as a list: a refused add is greyed with its reason, not pressable.
function ActionAdds({ kit, block }: { readonly kit: AvalonSpaceKit; readonly block: Actions }) {
  return useAvalonSpaceActionAdds(kit, [block]).map((add) =>
    add.why === undefined ? (
      <button
        key={add.id}
        type="button"
        aria-label={add.title}
        data-same={add.same ?? ""}
        disabled={add.disabled === true}
        onClick={add.onPress}
      />
    ) : (
      <span key={add.id}>{add.why}</span>
    ),
  );
}

function RegisterAdds({ kit }: { readonly kit: AvalonSpaceKit }) {
  return useAvalonSpaceRegisterAdds(kit, kit.view.body.pages[0]).map((add) => (
    <button
      key={add.list}
      type="button"
      aria-label={add.title ?? add.list}
      data-same={add.same}
      disabled={add.disabled}
      onClick={add.onPress}
    />
  ));
}

function mount() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  phone.change = true;
  phone.deal = true;
  phone.entry = true;
  phone.connected = true;
  phone.navigate.mockReset();
  const container = document.createElement("div");
  const root = createRoot(container);
  const change = vi.fn<AvalonSpaceKit["send"]["change"]>();
  const target = { environmentId: EnvironmentId.make("env-1"), orgId: AvalonOrgId.make("org-1") };
  const render = (
    item = prospect,
    add: AvalonSpaceList[] = ["clients", "deals"],
    phase: "ready" | "loading" | "removed" | "other" = "ready",
  ) => {
    const block: Actions = { type: "actions", id: "start", items: [item, deal] };
    const leads: AvalonSpaceBlock = {
      type: "list",
      id: "entries",
      title: "Leads",
      columns: ["title"],
      source: { list: "list:leads" },
      layout: "rows",
      opens: "entry",
    };
    const kit: AvalonSpaceKit = {
      target,
      view: {
        me: phase === "other" ? "other-reader" : "reader",
        space: "prospects",
        rev: 0,
        from: "starter",
        history: [],
        people: [],
        body: {
          version: 1,
          name: "Prospects",
          pages: [{ id: "home", blocks: phase === "removed" ? [] : [block, leads] }],
        },
        can: { add },
        lists: [
          { list: "deals", fields: [], rows: [], more: 0 },
          {
            list: "list:leads",
            fields: [
              { name: "title", label: "Lead", kind: "text", writes: true },
              {
                name: "state",
                label: "Status",
                kind: "choice",
                writes: true,
                options: [{ id: "open", name: "Open" }],
              },
              {
                name: "region",
                label: "Region",
                kind: "choice",
                writes: true,
                options: [{ id: "north", name: "North" }],
              },
            ],
            rows: [],
            more: 0,
          },
          {
            list: "clients",
            rows: [],
            more: 0,
            fields: [
              { name: "title", kind: "text", label: "Name", writes: true },
              { name: "source", kind: "text", label: "Came from", writes: true },
              { name: "notes", kind: "text", label: "Notes", writes: true, multiline: true },
              { name: "owner", kind: "person", label: "Looks after", writes: false },
            ],
          },
        ],
      },
      now: 0,
      amount: String,
      text: (_, value) => String(value),
      m: mSource,
      openKey: null,
      owner: null,
      param: undefined,
      settling: false,
      narrowTo: vi.fn(),
      open: vi.fn(),
      reshape: vi.fn(),
      send: { change, rows: vi.fn(), shape: vi.fn() },
    };
    return act(async () =>
      root.render(
        <AvalonSpaceDraftProvider
          target={target}
          state={
            phase === "loading"
              ? { _tag: "loading" }
              : { _tag: "ready", value: kit.view, stale: false }
          }
        >
          {phase === "loading" ? null : (
            <>
              <AvalonSpaceAddDraft kit={kit} />
              {phase === "removed" ? null : <ActionAdds kit={kit} block={block} />}
              <RegisterAdds kit={kit} />
            </>
          )}
        </AvalonSpaceDraftProvider>,
      ),
    );
  };
  const button = (label: string) =>
    container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  const fill = (label: string, value: string) =>
    act(async () => {
      const input = container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const close = async () => {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  };
  return { render, button, change, target, container, fill, close };
}

it("keeps a prospect draft after failure and retries one trimmed add, even on a double tap", async () => {
  const { render, button, change, container, fill, close } = mount();
  const request = Promise.withResolvers<Awaited<ReturnType<typeof change>>>();
  change
    .mockReturnValueOnce(request.promise)
    .mockResolvedValueOnce({ ok: true, value: { key: "C-1", rev: 1 } });
  try {
    await render({ ...prospect, ask: ["source", "title", "notes"] });
    const add = () => button(prospect.label);
    await act(async () => add().click());
    await fill("Name", "   ");
    await fill("Came from", " Referral ");
    expect(add().disabled).toBe(true);
    await fill("Name", "Acme");
    await fill("Came from", " ");
    expect(add().disabled).toBe(true);
    await fill("Came from", " Referral ");
    await fill("Name", "x".repeat(201));
    expect(add().disabled).toBe(true);
    await fill("Name", " Acme ");
    await act(async () => {
      add().click();
      add().click();
    });
    expect(change).toHaveBeenCalledTimes(1);
    expect(button("Cancel").disabled).toBe(true);
    await render(prospect, ["clients", "deals"], "loading");
    await render(prospect, ["clients", "deals"], "removed");
    expect(container.querySelector<HTMLInputElement>('input[aria-label="Name"]')?.value).toBe(
      " Acme ",
    );
    expect(button("Cancel").disabled).toBe(true);
    await act(async () => request.resolve({ ok: false, changed: false, problem: "Disconnected" }));
    expect(container.textContent).toContain("Disconnected");
    await act(async () => add().click());
    const submission = change.mock.calls[0]![0];
    expect(submission).toEqual({
      _tag: "add",
      list: "clients",
      clientRequestId: expect.any(String),
      values: { kind: "prospect", title: "Acme", source: "Referral", notes: null },
    });
    expect(change.mock.calls[1]![0]).toEqual(submission);
    expect(container.querySelector("input")).toBeNull();
  } finally {
    await close();
  }
});

it("uses only authorized actions, keeps fixed values, and never silently runs a partial add", async () => {
  const { render, button, change, target, container, fill, close } = mount();
  try {
    await render(prospect, ["deals"]);
    expect(button(prospect.label)).toBeNull();
    await act(async () => button(deal.label).click());
    expect(phone.navigate).toHaveBeenCalledWith("AvalonDealNew", target);
    phone.deal = false;
    await render({ ...prospect, set: { kind: "prospect", owner: "person:other" } });
    expect(container.querySelector("button")).toBeNull();
    expect(container.textContent).toContain(
      "Looks after can't be filled in when adding from this space.",
    );
    await render({ ...prospect, set: { kind: "lead" } });
    expect(container.querySelector("button")).toBeNull();
    expect(container.textContent).toContain("doesn't accept");
    const custom = { ...prospect, ask: ["title"], set: { kind: "prospect", source: "Expo" } };
    await render(custom);
    await act(async () => button(prospect.label).click());
    await fill("Name", "Acme");
    phone.change = false;
    await render(custom);
    expect(container.querySelector("button")).toBeNull();
    expect(change).not.toHaveBeenCalled();
    phone.change = true;
    await render(custom);
    expect(container.querySelector("input")).toBeNull();
    await act(async () => button(prospect.label).click());
    await fill("Name", "Private");
    await render(custom, ["clients"], "other");
    expect(container.querySelector("input")).toBeNull();
    await render(custom);
    expect(container.querySelector("input")).toBeNull();
    await act(async () => button(prospect.label).click());
    expect(container.querySelector<HTMLInputElement>("input")?.value).toBe("");
    expect(container.textContent).toContain("Expo");
    await fill("Name", "Bee");
    change.mockResolvedValueOnce({ ok: true, value: { key: "C-2", rev: 1 } });
    await act(async () => button(prospect.label).click());
    expect(change.mock.calls[0]![0]).toMatchObject({
      values: { title: "Bee", source: "Expo", kind: "prospect" },
    });
  } finally {
    await close();
  }
});

it("opens a team list's own entry form for its add, never a prospect draft", async () => {
  const { render, button, change, target, container, close } = mount();
  const form = { environmentId: target.environmentId, orgId: target.orgId, list: "leads" };
  try {
    await render(entry, ["list:leads", "deals"]);
    await act(async () => button(entry.label).click());
    expect(phone.navigate).toHaveBeenLastCalledWith("AvalonListEntryNew", form);
    expect(button("Leads")).toBeNull();
    await render(prospect, ["list:leads"]);
    await act(async () => button("Leads").click());
    expect(phone.navigate).toHaveBeenLastCalledWith("AvalonListEntryNew", form);
    expect(container.querySelector("input")).toBeNull();
    await render({ ...entry, set: { state: "unknown" } }, ["list:leads"]);
    expect(button(entry.label)).toBeNull();
    expect(container.textContent).toContain(
      "This action sets Status to a value the list doesn't accept.",
    );
    phone.entry = false;
    await render(entry, ["list:leads"]);
    expect(button(entry.label)).toBeNull();
    expect(button("Leads")).toBeNull();
    phone.entry = true;
    await render(entry, ["deals"]);
    expect(button(entry.label)).toBeNull();
    expect(button("Leads")).toBeNull();
    expect(change).not.toHaveBeenCalled();
  } finally {
    await close();
  }
});

it("shows fixed register values and submits them only while both permissions hold", async () => {
  const { render, button, change, fill, container, close } = mount();
  const action = { ...entry, set: { state: "open", region: "north" } };
  try {
    await render(action, ["list:leads"]);
    expect(button("Leads")).toBeNull();
    await act(async () => button(entry.label).click());
    expect(container.textContent).toContain("north");
    await fill("Lead", "Sample");
    phone.entry = false;
    await render(action, ["list:leads"]);
    expect(container.querySelector("input")).toBeNull();
    expect(change).not.toHaveBeenCalled();
    phone.entry = true;
    await render(action, ["list:leads"]);
    await act(async () => button(entry.label).click());
    await fill("Lead", "Sample");
    change.mockResolvedValueOnce({ ok: true, value: { key: "LEA-1", rev: 1 } });
    await act(async () => button(entry.label).click());
    expect(change).toHaveBeenCalledTimes(1);
    expect(change.mock.calls[0]![0]).toMatchObject({
      list: "list:leads",
      values: { title: "Sample", region: "north", state: "open" },
    });
    await render({ ...entry, ask: ["region"], set: { title: "Inquiry" } }, ["list:leads"]);
    await act(async () => button(entry.label).click());
    await act(async () => button("North").click());
    change.mockResolvedValueOnce({ ok: true, value: { key: "LEA-2", rev: 1 } });
    await act(async () => button(entry.label).click());
    expect(change.mock.calls[1]![0]).toMatchObject({
      list: "list:leads",
      values: { title: "Inquiry", region: "north" },
    });
    expect(phone.navigate).not.toHaveBeenCalled();
  } finally {
    await close();
  }
});

it("adds a plain client from a custom action, as the computer does", async () => {
  const { render, button, change, fill, close } = mount();
  const client = { ...prospect, id: "new-client", label: "New client", ask: ["title", "notes"] };
  try {
    await render({ ...client, set: undefined });
    await act(async () => button(client.label).click());
    await fill("Name", " Acme ");
    change.mockResolvedValueOnce({ ok: true, value: { key: "C-3", rev: 1 } });
    await act(async () => button(client.label).click());
    expect(change.mock.calls[0]![0]).toMatchObject({
      list: "clients",
      values: { title: "Acme", notes: null },
    });
    expect(phone.navigate).not.toHaveBeenCalled();
  } finally {
    await close();
  }
});

it("disables action and register adds offline and assigns matching dedupe keys", async () => {
  const { render, button, close } = mount();
  try {
    phone.connected = false;
    await render(prospect, ["clients", "deals", "list:leads"]);
    expect(button(prospect.label).disabled).toBe(true);
    expect(button(deal.label).disabled).toBe(true);
    expect(button(deal.label).dataset.same).toBe("newDeal");
    expect(button("Leads").disabled).toBe(true);
    expect(button("Leads").dataset.same).toBe("entry:leads");

    await render(entry, ["list:leads", "deals"]);
    expect(button(entry.label).disabled).toBe(true);
    expect(button(entry.label).dataset.same).toBe("entry:leads");
  } finally {
    await close();
  }
});

it("binds register commands once to the visible opened record, never a stale key or a refused device", () => {
  const block = { type: "record", id: "lead", list: "list:leads", fields: ["title"] } as const;
  const next = { ...block, id: "extra", fields: ["region"] };
  const row = {
    key: "L-1",
    rev: 7,
    values: { title: "New studio" },
    can: { edit: true, remove: false },
  };
  const kit: Parameters<typeof avalonSpaceRecordExtras>[0] = {
    target: { environmentId: EnvironmentId.make("env"), orgId: AvalonOrgId.make("org") },
    view: {
      space: "sales",
      me: "reader",
      from: "starter",
      rev: 1,
      history: [],
      people: [],
      can: { add: [] },
      lists: [],
      body: {
        version: 1,
        name: "Sales",
        pages: [{ id: "detail", param: "key", blocks: [block, next] }],
      },
      opened: [
        {
          list: block.list,
          row,
          actions: [{ id: "win", label: "Mark won", requiresConfirm: true }],
        },
      ],
    },
    openKey: row.key,
    param: row.key,
    openPage: "detail",
    mayChange: true,
  };
  expect(avalonSpaceRecordExtras(kit, block).commands?.input).toEqual({
    orgId: kit.target.orgId,
    space: "sales",
    list: block.list,
    key: row.key,
    rev: 7,
  });
  expect(avalonSpaceRecordExtras(kit, next).commands).toBeNull();
  expect(avalonSpaceRecordExtras({ ...kit, openKey: "L-2" }, block).commands).toBeNull();
  expect(avalonSpaceRecordExtras({ ...kit, mayChange: false }, block).commands).toBeNull();
});
