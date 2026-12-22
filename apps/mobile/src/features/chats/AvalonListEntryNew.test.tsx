import {
  EnvironmentId,
  AvalonListId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWorkCreateInput,
  type AvalonAccessMeResult,
  type AvalonListDefinition,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { act, type ComponentProps, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import type { AvalonWorkFrame, AvalonWorkTextField } from "./components/AvalonWorkPieces";
import { AvalonListEntryNewScreen } from "./AvalonListEntryNew";

const phone = vi.hoisted(() => ({
  goBack: vi.fn(),
  create: vi.fn(),
  allowed: true,
  me: null as AvalonAccessMeResult | null,
  lists: [] as AvalonListDefinition[],
}));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => phone }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => phone.me }));
vi.mock("./state/avalonChatOnly", () => ({ useAvalonListViewer: () => phone.me }));
vi.mock("../../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("../../lib/uuid", () => {
  let next = 0;
  return { uuidv4: () => `request-${++next}` };
});
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => phone.create }));
vi.mock("./state/avalonClient", () => ({
  avalonClient: { workCreate: { permissionStateAtom: () => null } },
}));
vi.mock("./state/useAvalonHost", () => ({
  useAvalonGate: () => (phone.allowed ? null : "refused"),
  avalonHostConnected: () => true,
}));
vi.mock("./state/useAvalonMoney", () => ({
  useAvalonLists: () => ({ state: { _tag: "ready", stale: false, value: { lists: phone.lists } } }),
  avalonListsOf: () => phone.lists,
}));
vi.mock("./state/useAvalonWork", () => ({
  useAvalonWorkDirectory: () => ({ orgs: null, people: [], names: {} }),
}));

type Children = { readonly children: ReactNode };
vi.mock("../../components/ui/ListSection", () => ({
  ListSection: ({ children }: Children) => <section>{children}</section>,
}));
vi.mock("../../components/ui/Notice", () => ({
  Notice: ({ message }: { message: string }) => <p role="alert">{message}</p>,
}));
vi.mock("./components/AvalonCountryFirst", () => ({
  AvalonCountryFirstField: ({ children }: Children) => children,
}));
vi.mock("./components/AvalonLoadFailed", () => ({ AvalonLoadFailed: () => null }));
vi.mock("./components/AvalonDayField", () => ({ AvalonDayField: () => null }));
vi.mock("./components/AvalonListPickRow", () => ({ AvalonListPickRow: () => null }));
vi.mock("./components/AvalonWorkPieces", () => ({
  AvalonGateView: () => <p role="alert">Refused</p>,
  AvalonWorkFrame: ({ children, confirm }: ComponentProps<typeof AvalonWorkFrame>) => (
    <>
      {children}
      {confirm && (
        <button type="button" disabled={confirm.disabled} onClick={() => confirm.onPress()}>
          {confirm.label}
        </button>
      )}
    </>
  ),
  useAvalonAskBeforeDiscard: () => () => {},
  AvalonWorkTextField: ({
    label,
    value,
    onChangeText,
  }: ComponentProps<typeof AvalonWorkTextField>) => (
    <input
      aria-label={label}
      value={value}
      onInput={(event) => onChangeText(event.currentTarget.value)}
      readOnly
    />
  ),
}));

const decodeCreate = Schema.decodeUnknownSync(AvalonWorkCreateInput);
const target = {
  environmentId: EnvironmentId.make("host"),
  orgId: AvalonOrgId.make("org"),
  list: AvalonListId.make("bookings"),
};
const booking: AvalonListDefinition = {
  list: target.list,
  name: "Bookings",
  prefix: "BK",
  builtIn: false,
  team: true,
  teamSince: 1,
  archivedAt: null,
  states: ["open", "done"],
  stateLabels: {},
  defaultState: "open",
  categories: [],
  sensitive: false,
  amount: true,
  currency: "EUR",
  rev: 1,
  open: 0,
  fields: [
    { key: "seats", label: "Seats", type: "number", sensitive: false },
    { key: "note", label: "Note", type: "text", sensitive: false },
    { key: "price", label: "Price", type: "money", sensitive: true },
    { key: "internal", label: "Internal", type: "text", sensitive: true },
    { key: "retired", label: "Retired", type: "text", sensitive: false, retired: true },
  ],
};

function mount() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  phone.create.mockReset();
  phone.goBack.mockReset();
  phone.allowed = true;
  const render = async (access: AvalonAccessMeResult["access"], def = booking, money = false) => {
    phone.me = {
      access,
      personId: AvalonPersonId.make("reader"),
      places: { clients: false, money, docs: true },
    };
    phone.lists = [def];
    await act(async () => root.render(<AvalonListEntryNewScreen route={{ params: target }} />));
  };
  const field = (label: string) =>
    container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  const type = (label: string, value: string) =>
    act(async () => {
      const input = field(label)!;
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const add = () => act(async () => container.querySelector("button")!.click());
  const close = async () => {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  };
  return { container, render, field, type, add, close };
}

it("adds an ordinary shared entry without Money, validates its fields and retries the same write", async () => {
  const screen = mount();
  try {
    await screen.render("member");
    for (const label of ["Price", "Internal", "Retired"]) expect(screen.field(label)).toBeNull();
    await screen.type("Title", "  Visit  ");
    await screen.type("Note", "  Upstairs ");
    await screen.type("Seats", "two");
    await screen.add();
    expect(screen.container.textContent).toContain("Seats takes a number");
    expect(phone.create).not.toHaveBeenCalled();
    await screen.type("Seats", "1,200");
    phone.create
      .mockResolvedValueOnce(AsyncResult.fail(new Error("offline")))
      .mockResolvedValueOnce(AsyncResult.success({}));
    await screen.add();
    expect(phone.goBack).not.toHaveBeenCalled();
    expect(screen.field("Note")?.value).toContain("Upstairs");
    await screen.add();
    const [first, retry] = phone.create.mock.calls;
    expect(retry).toEqual(first);
    expect(decodeCreate(retry?.[0].input)).toEqual({
      orgId: target.orgId,
      list: target.list,
      title: "Visit",
      fields: { seats: "1200", note: "Upstairs" },
      clientRequestId: expect.stringMatching(/^request-/),
    });
    expect(phone.goBack).toHaveBeenCalledOnce();
  } finally {
    await screen.close();
  }
});

it("discards a withdrawn Money draft and rejects an archived, private, or unauthorized target", async () => {
  const screen = mount();
  try {
    await screen.render("owner");
    expect(screen.field("Price")).not.toBeNull();
    await screen.render("co_owner");
    expect(screen.field("Internal")).not.toBeNull();
    await screen.render("member", booking, true);
    await screen.type("Price", "35");
    await screen.type("Title", "Private draft");
    await screen.render("member");
    expect(screen.field("Price")).toBeNull();
    expect(screen.field("Title")?.value).toBe("");
    for (const patch of [
      { team: false },
      { archivedAt: "2026-12-01T00:00:00.000Z" },
      { sensitive: true },
      { builtIn: true },
      { teamSince: null },
    ]) {
      await screen.render("owner", { ...booking, ...patch });
      expect(screen.field("Title")).toBeNull();
    }
    phone.allowed = false;
    await screen.render("owner");
    expect(screen.field("Title")).toBeNull();
    expect(phone.create).not.toHaveBeenCalled();
  } finally {
    await screen.close();
  }
});
