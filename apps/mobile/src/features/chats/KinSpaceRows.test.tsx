import { kinSpaceValueText } from "@t3tools/client-runtime/kin/kinSpace";
import {
  EnvironmentId,
  KinAgentId,
  KinOrgId,
  type KinSpaceListBlock,
  type KinSpaceRow,
  type KinSpaceView,
} from "@t3tools/contracts";
import { mFallback } from "gt-react-native";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { KinSpaceRows } from "./KinSpaceRows";
import type { KinSpaceKit } from "./state/kinSpaceKit";

type Props = {
  readonly children?: ReactNode;
  readonly onPress?: () => void;
  readonly accessibilityLabel?: string;
};
vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  useWindowDimensions: () => ({ fontScale: 1 }),
  ActivityIndicator: () => null,
  View: ({ children }: Props) => <div>{children}</div>,
  Pressable: ({ children, onPress, accessibilityLabel }: Props) => (
    <button type="button" onClick={onPress} aria-label={accessibilityLabel}>
      {children}
    </button>
  ),
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Props) => <span>{children}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("./components/KinWorkPieces", () => ({ KinWorkPrivateMark: () => null }));
vi.mock("./state/useKinShell", () => ({ useKinSectionOn: () => true }));

const block: KinSpaceListBlock = {
  id: "pipeline",
  type: "list",
  layout: "board",
  title: "Pipeline",
  groupBy: "stage",
  source: { list: "deals", sort: { field: "title" } },
  columns: ["title", "stage"],
  total: "value",
  opens: "deal",
};
const row = (title: string, value = 20): KinSpaceRow => ({
  key: title,
  rev: 1,
  can: { edit: false, remove: false },
  values: { title, stage: "new", value },
});
const view: KinSpaceView = {
  space: "prospects",
  me: "reader",
  rev: 0,
  from: "starter",
  body: { name: "Prospects", version: 1, pages: [{ id: "home", blocks: [block] }] },
  history: [],
  can: { add: [] },
  people: [],
  seq: 3,
  stamp: "same",
  lists: [
    {
      list: "deals",
      fields: [
        {
          kind: "choice",
          name: "stage",
          label: "Stage",
          writes: false,
          options: [{ id: "new", name: "New" }],
        },
      ],
      rows: [row("Unsorted")],
      more: 1,
      nextCursor: "raw",
    },
  ],
  summaries: [
    {
      id: block.id,
      count: 2,
      sums: [{ amount: 67, currency: null }],
      groups: [{ value: "new", count: 2, sums: [{ amount: 67, currency: null }] }],
    },
  ],
};

type Read = KinSpaceKit["send"]["rows"];
const page = (title: string, nextCursor: string | null): Awaited<ReturnType<Read>> => ({
  ok: true,
  value: {
    rows: [row(title, nextCursor === null ? 20 : 47)],
    total: 2,
    seq: 3,
    stamp: "same",
    nextCursor,
    asOf: "2026-01-01T00:00:00.000Z",
  },
});

it("pages the sorted block, preserves whole-group totals and drops in-flight rows on an owner switch", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const late = Promise.withResolvers<Awaited<ReturnType<Read>>>();
  const rows = vi
    .fn<Read>()
    .mockResolvedValueOnce(page("Everyone", "cursor"))
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce(page("Narrowed", "cursor"))
    .mockResolvedValueOnce({ ok: false, changed: false, problem: "Disconnected" })
    .mockResolvedValueOnce(page("Next", null));
  const kit: KinSpaceKit = {
    view,
    target: { environmentId: EnvironmentId.make("env-1"), orgId: KinOrgId.make("org-1") },
    text: (field, value) => kinSpaceValueText(view, field, value, { day: String, locale: "en" }),
    amount: String,
    m: mFallback,
    now: 0,
    param: undefined,
    openKey: null,
    owner: null,
    settling: false,
    narrowTo: vi.fn(),
    reshape: vi.fn(),
    open: vi.fn(),
    send: { rows, change: vi.fn(), shape: vi.fn() },
  };
  const press = (label: string) =>
    act(async () => {
      container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click();
    });
  try {
    await act(async () => root.render(<KinSpaceRows block={block} kit={kit} />));
    expect(container.textContent).toContain("Everyone");
    expect(container.textContent).not.toContain("Unsorted");
    expect(container.textContent).toContain("New (2)67");
    await press("Show more");
    const owner = { _tag: "agent" as const, agentId: KinAgentId.make("agent-1") };
    await act(async () => root.render(<KinSpaceRows block={block} kit={{ ...kit, owner }} />));
    await act(async () => late.resolve(page("Old owner", null)));
    expect(container.textContent).not.toMatch(/Everyone|Old owner/);
    expect(container.textContent).toContain("Narrowed");
    await press("Show more");
    expect(container.textContent).toContain("Disconnected");
    expect(rows.mock.calls.at(-1)?.[0]).toEqual({ part: "pipeline", cursor: "cursor" });
    await press("Try again");
    expect(container.textContent).toContain("Next");
    expect(container.textContent).not.toMatch(/Disconnected|Show more/);
    await press("Next. 20");
    expect(kit.open).toHaveBeenCalledWith("deal", "Next");
    await act(async () =>
      root.render(
        <KinSpaceRows block={block} kit={{ ...kit, owner, view: { ...view, lists: [] } }} />,
      ),
    );
    expect(container.textContent).not.toMatch(/Narrowed|Next|67/);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
