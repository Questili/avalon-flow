import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonFileItem } from "@t3tools/contracts/avalonFiles";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

const maya = AvalonPersonId.make("p-maya");

const state = vi.hoisted(() => ({
  items: [] as Array<unknown>,
  /** The owner level: the "Owners only" switch is theirs. */
  canLabel: true,
  /** Lifting "owners only" answers "who would see it" until it carries the plan. */
  asks: false,
  /** Who the host names as gaining; empty when nobody can today. */
  gains: [{ personId: "p-meera", name: "Meera Iyer" }] as Array<{ personId: string; name: string }>,
  calls: [] as Array<{ id: string; on: boolean; plan?: string }>,
  path: [{ id: "F-0", name: "" }] as Array<{ id: string; name: string }>,
  /** The folder is gone, or hidden: the host answers not found either way. */
  gone: false,
  opened: [] as Array<string | null>,
}));

vi.mock(import("./useAvalonFiles"), async (importOriginal) => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const { AvalonChatError } = await import("@t3tools/contracts/avalonChat");
  const folder = {
    id: "F-1",
    kind: "folder",
    name: "Company",
    parentId: "F-0",
    role: "company",
    audience: "team",
    changedAt: "2026-12-05T10:00:00.000Z",
    changedBy: { _tag: "system" },
  };
  const listed = Atom.make(() =>
    state.gone
      ? AsyncResult.failure(
          Cause.fail(new AvalonChatError({ reason: "not_found", message: "Not found." })),
        )
      : AsyncResult.success({ folder, path: state.path, items: state.items }),
  );
  const none = Atom.make(() => AsyncResult.initial());
  return {
    avalonFiles: { list: () => listed, item: () => none, activity: () => none } as never,
    useAvalonFilesChanges: (() => ({
      canChange: true,
      canEmpty: false,
      canLabel: state.canLabel,
      ownersOnly: async (item: { id: string; name: string }, on: boolean, plan?: string) => {
        state.calls.push({ id: item.id, on, ...(plan === undefined ? {} : { plan }) });
        if (state.asks && !on && plan === undefined) {
          const { avalonFilesWiderText } =
            await import("@t3tools/client-runtime/avalon/avalonFiles");
          return {
            _tag: "wider",
            text: avalonFilesWiderText(state.gains),
            gains: state.gains,
            planId: "plan-1",
          };
        }
        return {
          _tag: "done",
          text: on ? `Made ${item.name} owners only` : `${item.name} is no longer owners only`,
          batchId: "b-label",
        };
      },
      moveOrCopy: async () => ({ _tag: "done", text: "Moved", batchId: "b-move" }),
    })) as never,
    useAvalonFilesDisplay: (await importOriginal()).useAvalonFilesDisplay,
    useAvalonRecentFiles: () => [],
    useAvalonFolderReaders: () => null,
    useAvalonFilesSearch: (() => ({
      query: "",
      searching: false,
      hits: null,
      setQuery: () => {},
      clear: () => {},
    })) as never,
    uploadAvalonFile: (async () => {
      throw new Error("not in this test");
    }) as never,
  };
});

vi.mock(import("./useAvalonDocs"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonWhatWeSellStart: (() => null) as never,
}));

vi.mock(import("./useAvalonWork"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonWorkDirectory: (() => ({
    names: { people: new Map([[maya, "Maya Rossi"]]), agents: new Map(), me: null },
  })) as never,
}));

import "~/index.css";
import { render } from "../../test/render";
import { ToastProvider } from "../components/ui/toast";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonFilesPage } from "./AvalonFilesPage";

const environmentId = EnvironmentId.make("env-1");
const orgId = AvalonOrgId.make("org-1");

const item = (id: string, name: string, patch: Partial<AvalonFileItem> = {}): AvalonFileItem => ({
  id,
  kind: "file",
  name,
  parentId: "F-1",
  audience: "team",
  bytes: 64,
  mimeType: "text/plain",
  changedAt: "2026-12-05T10:00:00.000Z",
  changedBy: { _tag: "person", personId: maya },
  ...patch,
});

const page = () =>
  render(
    <AppAtomRegistryProvider>
      <ToastProvider>
        <AvalonFilesPage
          environmentId={environmentId}
          orgId={orgId}
          folderId={"F-1"}
          trash={false}
          onOpenFolder={(id) => state.opened.push(id)}
          onOpenTrash={() => {}}
          onOpenDoc={() => {}}
          onOpenFile={() => {}}
          selected={null}
          hidden={false}
        />
      </ToastProvider>
    </AppAtomRegistryProvider>,
  );

describe("Owners only in Files", () => {
  it("an owner marks a team file owners only from its menu", async () => {
    state.items = [item("F-2", "Pay.txt")];
    state.canLabel = true;
    state.calls = [];
    await using screen = await page();
    await userEvent.click(screen.getByRole("button", { name: "More actions for Pay.txt" }));
    const toggle = screen.getByRole("menuitemcheckbox", { name: "Owners only" });
    await expect.element(toggle).not.toBeChecked();
    await userEvent.click(toggle);
    await vi.waitFor(() => expect(state.calls).toEqual([{ id: "F-2", on: true }]));
    await expect.element(screen.getByText("Made Pay.txt owners only")).toBeVisible();
  });

  it("lifting it asks who would see it, with no keeping it narrow, and lifts it on the tap", async () => {
    state.items = [item("F-2", "Pay.txt", { audience: "owners", narrower: true })];
    state.canLabel = true;
    state.asks = true;
    state.calls = [];
    await using screen = await page();
    await userEvent.click(screen.getByRole("button", { name: "More actions for Pay.txt" }));
    const toggle = screen.getByRole("menuitemcheckbox", { name: "Owners only" });
    await expect.element(toggle).toBeChecked();
    await userEvent.click(toggle);
    await expect.element(screen.getByText("More people would see this")).toBeVisible();
    await expect
      .element(screen.getByText("Meera Iyer would be able to open it there."))
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Keep it owners only" }))
      .not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Let them see it" }));
    await vi.waitFor(() =>
      expect(state.calls).toEqual([
        { id: "F-2", on: false },
        { id: "F-2", on: false, plan: "plan-1" },
      ]),
    );
    state.asks = false;
  });

  it("with nobody gaining today it says so, and the go-ahead names no one", async () => {
    state.items = [item("F-2", "Pay.txt", { audience: "owners", narrower: true })];
    state.canLabel = true;
    state.asks = true;
    state.gains = [];
    state.calls = [];
    await using screen = await page();
    await userEvent.click(screen.getByRole("button", { name: "More actions for Pay.txt" }));
    await userEvent.click(screen.getByRole("menuitemcheckbox", { name: "Owners only" }));
    await expect.element(screen.getByText("More people could see this later")).toBeVisible();
    await expect
      .element(
        screen.getByText("Nobody new can open it there now. People given that place later would."),
      )
      .toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Let them see it" }))
      .not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Go ahead" }));
    await vi.waitFor(() =>
      expect(state.calls).toEqual([
        { id: "F-2", on: false },
        { id: "F-2", on: false, plan: "plan-1" },
      ]),
    );
    state.asks = false;
    state.gains = [{ personId: "p-meera", name: "Meera Iyer" }];
  });

  it("is locked, saying why, where the folder keeps it to the owners", async () => {
    state.items = [item("F-2", "Pay.txt", { audience: "owners" })];
    state.canLabel = true;
    await using screen = await page();
    await userEvent.click(screen.getByRole("button", { name: "More actions for Pay.txt" }));
    await expect
      .element(screen.getByRole("menuitemcheckbox", { name: "Owners only" }))
      .toHaveAttribute("aria-disabled", "true");
    await expect.element(screen.getByText("Its folder is owners only.")).toBeVisible();
  });

  it("a member is not offered it", async () => {
    state.items = [item("F-2", "Pay.txt")];
    state.canLabel = false;
    await using screen = await page();
    await userEvent.click(screen.getByRole("button", { name: "More actions for Pay.txt" }));
    await expect.element(screen.getByRole("menuitem", { name: "Rename" })).toBeVisible();
    await expect
      .element(screen.getByRole("menuitemcheckbox", { name: "Owners only" }))
      .not.toBeInTheDocument();
  });

  it("the Move dialog marks an owners-only folder as the list does", async () => {
    state.items = [
      item("F-3", "Money", { kind: "folder", role: "money", audience: "owners", narrower: true }),
      item("F-4", "Plans", { kind: "folder" }),
      item("F-2", "Pay.txt"),
    ];
    state.canLabel = true;
    await using screen = await page();
    await userEvent.click(screen.getByRole("button", { name: "More actions for Pay.txt" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Move to…" }));
    const dialog = screen.getByRole("dialog");
    await expect.element(dialog.getByRole("button", { name: /Money/ })).toBeVisible();
    await expect.element(dialog.getByRole("button", { name: /Money.*Owners only/ })).toBeVisible();
    await expect
      .element(dialog.getByRole("button", { name: /Plans.*Owners only/ }))
      .not.toBeInTheDocument();
  });

  it("a folder that's gone or hidden says so in plain words, with a way back and nothing to search", async () => {
    state.gone = true;
    state.opened = [];
    await using screen = await page();
    await expect.element(screen.getByText("This folder isn't here any more")).toBeVisible();
    await expect
      .element(screen.getByText("It may have been deleted, or it isn't shared with you."))
      .toBeVisible();
    await expect.element(screen.getByRole("searchbox")).not.toBeInTheDocument();
    await expect.element(screen.getByRole("button", { name: "Trash" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Go to Files" }));
    expect(state.opened).toEqual([null]);
    state.gone = false;
  });
});
