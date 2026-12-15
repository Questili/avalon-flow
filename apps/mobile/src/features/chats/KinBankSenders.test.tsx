import type { KinBankSendersResult } from "@t3tools/contracts";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;
type Row = KinBankSendersResult["rows"][number];
type Confirm = {
  readonly title: string;
  readonly message?: string;
  readonly confirmText: string;
  readonly destructive?: boolean;
  readonly onConfirm: () => void;
};

const host = vi.hoisted(() => ({
  rows: [] as Array<Row>,
  allowed: true,
  asked: [] as Array<Confirm>,
  calls: [] as Array<unknown>,
  canExport: false,
  exportSays: null as string | null,
}));

vi.mock("react-native", () => ({
  View: ({ children }: Props) => <div>{children}</div>,
  AppState: { addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ goBack: () => {}, navigate: () => {} }),
  useIsFocused: () => true,
}));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: (atom: unknown) => (atom === "list" ? "granted" : host.allowed),
}));
vi.mock("./state/kinClient", () => ({
  kinClient: {
    bankSendersList: { permissionStateAtom: () => "list" },
    bankSendersAdd: { permissionAtom: () => "add" },
    bankSendersRemove: { permissionAtom: () => "remove" },
    bankSendersApprove: { permissionAtom: () => "approve" },
    bankSendersDecline: { permissionAtom: () => "decline" },
  },
  retryKinAccess: () => {},
}));
vi.mock("./state/useKinHost", () => ({ useKinGate: () => null }));
vi.mock("./state/useKinProfiles", () => ({ useKinProfiles: () => ({ held: null }) }));
vi.mock("./state/useKinMoney", () => ({
  useKinCompanyProfile: () => ({ state: { _tag: "loading" } }),
  useKinCompanyExport: () => ({
    allowed: host.canExport,
    save: async () => {
      host.calls.push("export");
      return host.exportSays;
    },
  }),
  useKinBankSenders: () => ({
    state: { _tag: "ready", value: { rows: host.rows } },
    refresh: () => {},
    add: async () => ({ ok: true }),
    remove: async () => ({ ok: true }),
    approve: async (address: string, accounts: ReadonlyArray<string>) => {
      host.calls.push({ approve: address, accounts });
      return { ok: true };
    },
    decline: async (address: string) => {
      host.calls.push({ decline: address });
      return { ok: true };
    },
  }),
}));
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: { refresh: () => {} } }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Props) => <span>{children}</span>,
}));
vi.mock("../../components/ui/Button", () => ({
  Button: ({ label, accessibilityLabel, onPress }: Props) => (
    <button
      type="button"
      aria-label={String(accessibilityLabel ?? label)}
      onClick={onPress as () => void}
    >
      {String(label)}
    </button>
  ),
}));
vi.mock("../../components/ui/Chip", () => ({ Chip: () => null }));
vi.mock("../../components/ui/Dialog", () => ({
  confirm: (request: Confirm) => host.asked.push(request),
}));
vi.mock("../../components/ui/ListActionRow", () => ({
  ListActionRow: ({ label, onPress }: Props) => (
    <button type="button" aria-label={String(label)} onClick={onPress as () => void}>
      {String(label)}
    </button>
  ),
}));
vi.mock("../../components/ui/ListRowLayout", () => ({ ListRowLayout: () => null }));
vi.mock("../../components/ui/ListSection", () => ({
  ListSection: ({ children }: Props) => <section>{children}</section>,
}));
vi.mock("../../components/ui/Notice", () => ({
  Notice: ({ message }: Props) => <p role="alert">{String(message)}</p>,
}));
vi.mock("./components/KinLoadFailed", () => ({ KinLoadFailedRow: () => null }));
vi.mock("./components/KinSenderAddress", () => ({
  KinSenderAddress: ({ address }: Props) => <p>{String(address)}</p>,
}));
vi.mock("./components/KinStatusChip", () => ({
  KinStatusChip: ({ label }: Props) => <span>{String(label)}</span>,
}));
vi.mock("./components/KinWorkPieces", () => ({
  KinGateView: () => null,
  KinWorkFrame: () => null,
  KinWorkLoading: () => null,
  KinWorkTextField: () => null,
  useKinAskBeforeDiscard: () => () => {},
}));
vi.mock("./KinWorkFormScreens", () => ({ NO_LINK: null, targetOf: () => null }));

const { KinBankSendersSection } = await import("./KinBankSenders");
const { KinCompanyExportSection } = await import("./KinCompanyExport");

const waiting = (address: string, accounts: ReadonlyArray<string>): Row => ({
  address,
  bankName: "Harbor Bank",
  state: "waiting",
  accounts: [...accounts],
  firstSeenAt: null,
  decidedAt: null,
  decidedBy: null,
  recordedCount: 0,
  heldCount: 2,
  askedInChat: true,
});

let unmount: (() => Promise<void>) | null = null;
beforeEach(() => {
  host.asked.length = 0;
  host.calls.length = 0;
  host.allowed = true;
  host.canExport = false;
  host.exportSays = null;
});
afterEach(async () => {
  await unmount?.();
  unmount = null;
});

async function render(Section = KinBankSendersSection) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () =>
    root.render(<Section environmentId={"env-1" as never} orgId={"org-1" as never} />),
  );
  unmount = () => act(async () => root.unmount());
  return container;
}

const button = (container: HTMLElement, name: string) =>
  container.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);

it("an owner answers a waiting address on the phone, after a confirm that names its endings", async () => {
  host.rows = [
    { ...waiting("counted@harbor.example", ["7777"]), state: "approved" },
    waiting("alerts@harbor.example", ["4821", "5530"]),
  ];
  const container = await render();
  expect(container.textContent).not.toContain("answer in chat");

  button(container, "Approve: alerts@harbor.example")?.click();
  expect(host.asked).toHaveLength(1);
  expect(host.asked[0]!.title).toBe("Count alerts from alerts@harbor.example?");
  expect(host.asked[0]!.message).toContain("Harbor Bank accounts ending 4821, 5530");
  expect(host.calls).toEqual([]);
  await act(async () => host.asked[0]!.onConfirm());
  expect(host.calls).toEqual([{ approve: "alerts@harbor.example", accounts: ["4821", "5530"] }]);

  button(container, "Decline: alerts@harbor.example")?.click();
  expect(host.asked[1]!.destructive).toBe(true);
  await act(async () => host.asked[1]!.onConfirm());
  expect(host.calls[1]).toEqual({ decline: "alerts@harbor.example" });

  await act(async () => button(container, "Show more")?.click());
  button(container, "Remove: counted@harbor.example")?.click();
  expect(host.asked[2]!.title).toBe("Remove counted@harbor.example?");
  expect(host.asked[2]!.destructive).toBe(true);
});

it("keeps the chat hint and no answers where the host sent no endings or refuses them", async () => {
  host.rows = [waiting("alerts@harbor.example", [])];
  let container = await render();
  expect(button(container, "Approve: alerts@harbor.example")).toBeNull();
  expect(container.textContent).toContain("Waiting for the owner to answer in chat");
  await unmount?.();
  unmount = null;

  host.rows = [waiting("alerts@harbor.example", ["4821"])];
  host.allowed = false;
  container = await render();
  expect(button(container, "Approve: alerts@harbor.example")).toBeNull();
  expect(button(container, "Decline: alerts@harbor.example")).toBeNull();
  expect(container.textContent).toContain("Waiting for the owner to answer in chat");
});

it("offers Download everything under Company details only to whoever may export, as on the web", async () => {
  let container = await render(KinCompanyExportSection);
  expect(container.innerHTML).toBe("");
  await unmount?.();
  unmount = null;

  host.canExport = true;
  container = await render(KinCompanyExportSection);
  button(container, "Download everything")?.click();
  expect(host.asked.map((one) => [one.title, one.confirmText])).toEqual([
    ["Download everything", "Download and share"],
  ]);
  expect(host.asked[0]!.message).toContain("It's not a full backup");
  expect(host.asked[0]!.message).toContain("private memory and the Trash.");
  expect(host.calls).toEqual([]);
  await act(async () => host.asked[0]!.onConfirm());
  expect(host.calls).toEqual(["export"]);
  expect(container.querySelector('[role="alert"]')).toBeNull();

  host.exportSays = "Couldn't start the download.";
  button(container, "Download everything")?.click();
  await act(async () => host.asked[1]!.onConfirm());
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(
    "Couldn't start the download.",
  );
});
