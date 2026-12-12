import {
  EnvironmentId,
  KinListId,
  KinOrgId,
  KinPersonId,
  KinWorkCreateInput,
  type KinAccessMeResult,
  type KinListDefinition,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { act, type ComponentProps, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import type { KinWorkFrame, KinWorkTextField } from "./components/KinWorkPieces";
import { KinListEntryNewScreen } from "./KinListEntryNew";

const phone = vi.hoisted(() => ({
  goBack: vi.fn(),
  create: vi.fn(),
  allowed: true,
  me: null as KinAccessMeResult | null,
  lists: [] as KinListDefinition[],
}));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => phone }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => phone.me }));
vi.mock("./state/kinChatOnly", () => ({ useKinListViewer: () => phone.me }));
vi.mock("../../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("../../lib/uuid", () => {
  let next = 0;
  return { uuidv4: () => `request-${++next}` };
});
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => phone.create }));
vi.mock("./state/kinClient", () => ({
  kinClient: { workCreate: { permissionStateAtom: () => null } },
}));
vi.mock("./state/useKinHost", () => ({
  useKinGate: () => (phone.allowed ? null : "refused"),
  kinHostConnected: () => true,
}));
vi.mock("./state/useKinMoney", () => ({
  useKinLists: () => ({ state: { _tag: "ready", stale: false, value: { lists: phone.lists } } }),
  kinListsOf: () => phone.lists,
}));
vi.mock("./state/useKinWork", () => ({
  useKinWorkDirectory: () => ({ orgs: null, people: [], names: {} }),
}));

type Children = { readonly children: ReactNode };
vi.mock("../../components/ui/ListSection", () => ({
  ListSection: ({ children }: Children) => <section>{children}</section>,
}));
vi.mock("../../components/ui/Notice", () => ({
  Notice: ({ message }: { message: string }) => <p role="alert">{message}</p>,
}));
vi.mock("./components/KinCountryFirst", () => ({
  KinCountryFirstField: ({ children }: Children) => children,
}));
vi.mock("./components/KinLoadFailed", () => ({ KinLoadFailed: () => null }));
vi.mock("./components/KinDayField", () => ({ KinDayField: () => null }));
vi.mock("./components/KinListPickRow", () => ({ KinListPickRow: () => null }));
vi.mock("./components/KinWorkPieces", () => ({
  KinGateView: () => <p role="alert">Refused</p>,
  KinWorkFrame: ({ children, confirm }: ComponentProps<typeof KinWorkFrame>) => (
    <>
      {children}
      {confirm && (
        <button type="button" disabled={confirm.disabled} onClick={() => confirm.onPress()}>
          {confirm.label}
        </button>
      )}
    </>
  ),
  useKinAskBeforeDiscard: () => () => {},
  KinWorkTextField: ({ label, value, onChangeText }: ComponentProps<typeof KinWorkTextField>) => (
    <input
      aria-label={label}
      value={value}
      onInput={(event) => onChangeText(event.currentTarget.value)}
      readOnly
    />
  ),
}));

const decodeCreate = Schema.decodeUnknownSync(KinWorkCreateInput);
const target = {
  environmentId: EnvironmentId.make("host"),
  orgId: KinOrgId.make("org"),
  list: KinListId.make("bookings"),
};
const booking: KinListDefinition = {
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
  const render = async (access: KinAccessMeResult["access"], def = booking, money = false) => {
    phone.me = {
      access,
      personId: KinPersonId.make("reader"),
      places: { clients: false, money, docs: true },
    };
    phone.lists = [def];
    await act(async () => root.render(<KinListEntryNewScreen route={{ params: target }} />));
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
