import { EnvironmentId, KinOrgId, KinRecordId, KinRecordKey } from "@t3tools/contracts";
import type { KinSearchHitView, KinSearchState } from "@t3tools/client-runtime/kin/kinDocs";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const state = vi.hoisted(() => ({
  search: null as unknown,
  ownerLevel: true,
  reach: null as { readonly money: boolean; readonly clients: boolean } | null,
}));

vi.mock(import("./useKinDocs"), async (importOriginal) => ({
  ...(await importOriginal()),
  useKinSearch: (() => ({
    state: state.search,
    search: { setText: () => {}, setClosed: () => {}, retry: () => {} },
  })) as never,
}));
vi.mock(import("./useKinShell"), async (importOriginal) => ({
  ...(await importOriginal()),
  useKinShell: (() => null) as never,
}));
vi.mock(import("./useKinOwnerLevel"), async (importOriginal) => {
  const { KIN_SCOPE_ALL } = await import("@t3tools/client-runtime/kin/kinViewerScope");
  return {
    ...(await importOriginal()),
    useKinViewerScope: (() => KIN_SCOPE_ALL) as never,
    useKinOwnerLevel: (() => state.ownerLevel) as never,
    useKinPlaceReach: (() => state.reach) as never,
  };
});

import "~/index.css";
import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { KinSearchDialog } from "./KinSearchDialog";

const at = "2026-11-18T10:00:00.000Z";

function setup(
  search: Partial<KinSearchState>,
  viewer: { readonly ownerLevel: boolean; readonly money?: boolean } = { ownerLevel: true },
) {
  state.ownerLevel = viewer.ownerLevel;
  state.reach = viewer.ownerLevel ? null : { money: viewer.money ?? false, clients: true };
  state.search = {
    text: "",
    closed: false,
    hits: null,
    answered: "",
    loading: false,
    failed: null,
    ...search,
  } satisfies KinSearchState;
}

const dialog = (onOpen: (hit: KinSearchHitView) => void = () => {}) => (
  <AppAtomRegistryProvider>
    <KinSearchDialog
      environmentId={EnvironmentId.make("env-1")}
      orgId={KinOrgId.make("org-1")}
      onOpen={onOpen}
      onClose={() => {}}
    />
  </AppAtomRegistryProvider>
);

describe("KinSearchDialog", () => {
  it("says before anything is typed that an identifier finds a record", async () => {
    setup({});
    await using screen = await render(dialog());
    await expect
      .element(screen.getByText(/by any words in them or an identifier like W-12\./))
      .toBeVisible();
  });

  it("says what it searches and that chat messages aren't, before typing and on a miss", async () => {
    setup({});
    await using screen = await render(dialog());
    await expect.element(screen.getByText("Search your work")).toBeVisible();
    expect(screen.container.textContent).not.toContain("Search everything");
    await expect.element(screen.getByText(/Chat messages aren't searched here\.$/)).toBeVisible();
    setup({ text: "message 36", answered: "message 36", hits: [] });
    await screen.rerender(dialog());
    await expect.element(screen.getByText(/Try fewer or different words\./)).toBeVisible();
    await expect.element(screen.getByText(/Chat messages aren't searched here\.$/)).toBeVisible();
  });

  it("never names money to a teammate the host finds none for", async () => {
    setup({}, { ownerLevel: false, money: false });
    await using screen = await render(dialog());
    await expect
      .element(screen.getByRole("searchbox"))
      .toHaveAttribute("placeholder", "Search tasks, clients and docs");
    expect(screen.container.textContent).not.toMatch(/money/i);
  });

  it("shows each result's identifier beside its kind and state", async () => {
    setup({
      text: "w12",
      answered: "w12",
      hits: [
        {
          recordId: KinRecordId.make("r-w12"),
          key: KinRecordKey.make("W-12"),
          kind: "work",
          title: "Fix the tins",
          snippet: "Fix the tins",
          sensitive: false,
          closed: true,
          updatedAt: at,
        },
      ],
    });
    await using _screen = await render(dialog());
    const row = page.getByRole("button", { name: "Task: Fix the tins. W-12. Closed" });
    await expect.element(row).toBeVisible();
    await expect.element(row.getByText("Task · W-12", { exact: true })).toBeVisible();
  });

  it("opens the first result on Enter, and the one the arrows reach on Enter there", async () => {
    const hit = (key: string, title: string) => ({
      recordId: KinRecordId.make(`r-${key}`),
      key: KinRecordKey.make(key),
      kind: "work" as const,
      title,
      snippet: title,
      sensitive: false,
      closed: false,
      updatedAt: at,
    });
    setup({
      text: "sms",
      answered: "sms",
      hits: [hit("W-5", "SMS reminder integration"), hit("W-6", "SMS opt-out")],
    });
    const onOpen = vi.fn();
    await using screen = await render(dialog(onOpen));
    await userEvent.click(screen.getByRole("searchbox"));
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    await userEvent.keyboard("{ArrowUp}{ArrowUp}{ArrowDown}{Enter}");
    expect(onOpen.mock.calls.map(([opened]) => opened.identifier)).toEqual(["W-5", "W-6", "W-5"]);

    // A letter typed on a result goes into the box instead of being lost, and Space opens nothing.
    await userEvent.keyboard("{ArrowDown}");
    await userEvent.keyboard("x ");
    await expect.element(screen.getByRole("searchbox")).toHaveFocus();
    expect(onOpen).toHaveBeenCalledTimes(3);
  });

  it("opens nothing on Enter while the results still answer the words before", async () => {
    setup({
      text: "booking app",
      answered: "sms",
      hits: [
        {
          recordId: KinRecordId.make("r-W-5"),
          key: KinRecordKey.make("W-5"),
          kind: "work",
          title: "SMS reminder integration",
          snippet: "SMS reminder integration",
          sensitive: false,
          closed: false,
          updatedAt: at,
        },
      ],
    });
    const onOpen = vi.fn();
    await using screen = await render(dialog(onOpen));
    await userEvent.click(screen.getByRole("searchbox"));
    await userEvent.keyboard("{Enter}");
    expect(onOpen).not.toHaveBeenCalled();
  });
});
