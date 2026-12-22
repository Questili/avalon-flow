import {
  EnvironmentId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordId,
  AvalonRecordKey,
  type AvalonDocDetail,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { commandRun } from "../../test/commandRun";

const state = vi.hoisted(() => ({
  doc: null as AvalonDocDetail | null,
  history: [] as Array<unknown>,
  searchHits: [] as Array<{
    readonly item: { readonly id: string; readonly doc?: { readonly key: string } };
    readonly path: ReadonlyArray<unknown>;
  }>,
  trashed: [] as Array<ReadonlyArray<string>>,
  canRestore: false,
  canTrash: true,
}));

vi.mock(import("./useAvalonDocs"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonDoc: (() => ({
    state: { _tag: "ready", value: state.doc, stale: false },
    refresh: () => {},
  })) as never,
  useAvalonDocAsk: () => null,
  useAvalonDocHistory: (() => ({
    state: { loading: false, failed: null, records: state.history, more: false },
    list: { refresh: () => {}, loadMore: async () => {} },
  })) as never,
}));
vi.mock(import("./useAvalonOwnerLevel"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonOwnerLevel: () => true,
}));
vi.mock(import("./useAvalonShell"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonShell: () => null,
}));
vi.mock(import("./AvalonWorkShareRow"), async (importOriginal) => ({
  ...(await importOriginal()),
  AvalonWorkShareRow: () => null,
}));
vi.mock(import("./AvalonConfirm"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonDocLabel: () => ({
    action: null,
    ask: () => {},
    dialog: <></>,
    problem: null,
    dismiss: () => {},
  }),
}));
vi.mock(import("./useAvalonHost"), async (importOriginal) => ({
  ...(await importOriginal()),
  avalonHostConnected: () => true,
}));
vi.mock(import("./avalonClient"), async (importOriginal) => {
  const { commandRun } = await import("../../test/commandRun");
  const real = await importOriginal();
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const allowed = Atom.make(false);
  const canRestoreAtom = Atom.make(() => state.canRestore);
  return {
    ...real,
    avalonClient: {
      ...real.avalonClient,
      docRestore: {
        label: "test:docRestore",
        permissionAtom: () => canRestoreAtom,
        run: commandRun(async () => AsyncResult.success({})),
      },
      docRender: {
        label: "test:docRender",
        permissionAtom: () => allowed,
        run: commandRun(async () => AsyncResult.success({ documents: [] })),
      },
      docFile: {
        label: "test:docFile",
        permissionAtom: () => allowed,
        run: commandRun(async () => AsyncResult.success({})),
      },
      workLooked: {
        label: "test:workLooked",
        permissionAtom: () => allowed,
        run: commandRun(async () => AsyncResult.success({})),
      },
    } as never,
  };
});

import "~/index.css";
import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonDocPage } from "./AvalonDocPage";
import { scrollIntoViewRespectingMotion } from "./AvalonSinceLookedLine";
import { avalonFiles } from "./useAvalonFiles";

const box = (tag: string, css: string) => {
  const element = document.createElement(tag);
  element.style.cssText = css;
  return element;
};

const mounted = (element: HTMLElement) => {
  document.body.append(element);
  return { [Symbol.dispose]: () => element.remove() };
};

describe("scrollIntoViewRespectingMotion", () => {
  it("moves only the section's own scroller, never the clipped page around it", () => {
    using _reduced = vi
      .spyOn(window, "matchMedia")
      .mockReturnValue({ matches: true } as MediaQueryList);
    // The app shell: a clipped frame whose content runs past it, holding the sheet's scroller.
    const frame = box("main", "height: 300px; overflow: hidden");
    const scroller = box("div", "height: 300px; overflow-y: auto");
    // The section sits near the scroller's end, so the scroller alone can't bring it to the top.
    const section = box("section", "height: 100px");
    scroller.append(box("div", "height: 500px"), section);
    frame.append(scroller, box("div", "height: 200px"));
    using _frame = mounted(frame);

    scrollIntoViewRespectingMotion(section);

    expect(scroller.scrollTop).toBe(300);
    expect(frame.scrollTop).toBe(0);
  });
});

describe("AvalonDocPage since-looked line", () => {
  it("does not draw the since-looked line when the single change is the version Updated already names", async () => {
    const meeraId = AvalonPersonId.make("meera");
    const rheaId = AvalonPersonId.make("rhea");
    const meera = { _tag: "person", personId: meeraId } as const;
    const v2 = {
      version: 2,
      at: "2026-11-27T14:24:00.000Z",
      kind: "edited" as const,
      summary: 'Changed "When this applies" by hand',
      provenance: { by: meera },
    };
    state.doc = {
      recordId: AvalonRecordId.make("rec-d3"),
      key: AvalonRecordKey.make("D-3"),
      title: "Reviewing and merging code",
      owner: meera,
      kind: "playbook",
      sensitive: false,
      archived: false,
      bodyKind: "markdown",
      latest: { ...v2, bodyKind: "markdown" },
      version: { ...v2, bodyKind: "markdown" },
      lookedAt: "2026-11-27T10:00:00.000Z",
      sinceLooked: { total: 1, from: 1, versions: [v2] },
      body: "## When this applies\n\nEvery merge.",
      outline: [{ id: "when", level: 2, title: "When this applies" }],
      links: [],
      seq: 2,
    } as unknown as AvalonDocDetail;

    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonDocPage
          environmentId={EnvironmentId.make("env-1")}
          orgId={AvalonOrgId.make("tidewater")}
          where={{ doc: AvalonRecordKey.make("D-3") }}
          directory={
            {
              names: {
                people: new Map([
                  [rheaId, "Rhea"],
                  [meeraId, "Meera"],
                ]),
                agents: new Map(),
                me: rheaId,
                owner: rheaId,
                zone: "UTC",
                readerZone: "UTC",
              },
            } as never
          }
          onGo={() => {}}
          linkTo={() => ""}
          placeTitle="Docs"
          inPane={false}
          onOpenKey={() => {}}
          onOpenClient={() => {}}
          onOpenProject={() => {}}
        />
      </AppAtomRegistryProvider>,
      { router: "/avalon/env-1/tidewater/docs/D-3" },
    );

    await expect.element(page.getByText(/Updated .* by Meera/)).toBeVisible();
    expect(document.querySelector('[data-slot="avalon-since-looked"]')).toBeNull();
  });

  it("hides Restore, Export, and See changes on generated PDF docs and confirms Delete on deletable docs", async () => {
    const rheaId = AvalonPersonId.make("rhea");
    const rhea = { _tag: "person", personId: rheaId } as const;
    const pdfV1 = {
      attachmentId: "att-v1",
      name: "Invoice-001-v1.pdf",
      mimeType: "application/pdf",
      bytes: 12_000,
      sha256: "b".repeat(64),
      pages: 1,
    };
    const pdfV2 = {
      attachmentId: "att-v2",
      name: "Invoice-001-v2.pdf",
      mimeType: "application/pdf",
      bytes: 14_000,
      sha256: "c".repeat(64),
      pages: 1,
    };
    const v1 = {
      version: 1,
      at: "2026-11-26T10:00:00.000Z",
      kind: "created" as const,
      title: "Invoice 001",
      summary: "Draft PDF",
      baseVersion: null,
      restoredFrom: null,
      provenance: { by: rhea, answered: null },
      bodyKind: "markdown" as const,
      file: pdfV1,
    };
    const v2 = {
      version: 2,
      at: "2026-11-27T10:00:00.000Z",
      kind: "edited" as const,
      title: "Invoice 001",
      summary: "Issued PDF",
      baseVersion: 1,
      restoredFrom: null,
      provenance: { by: rhea, answered: null },
      bodyKind: "markdown" as const,
      file: pdfV2,
    };
    state.canRestore = true;
    state.canTrash = true;
    state.history = [v2, v1];
    state.trashed = [];
    state.searchHits = [{ item: { id: "F-99", doc: { key: "D-9" } }, path: [] }];
    const canTrashAtom = Atom.make(true);
    using _trashPerm = vi.spyOn(avalonFiles.trash, "permissionAtom").mockReturnValue(canTrashAtom);
    using _searchRun = vi
      .spyOn(avalonFiles.search, "run")
      .mockImplementation(
        commandRun(async () => AsyncResult.success({ hits: state.searchHits })) as never,
      );
    using _trashRun = vi.spyOn(avalonFiles.trash, "run").mockImplementation(
      commandRun(
        async (
          _registry: unknown,
          { input }: { readonly input: { readonly ids: ReadonlyArray<string> } },
        ) => {
          state.trashed.push(input.ids);
          return AsyncResult.success({ _tag: "changed", batchId: "b-1", items: [] });
        },
      ) as never,
    );
    using _undoRun = vi
      .spyOn(avalonFiles.undo, "run")
      .mockImplementation(
        commandRun(async () =>
          AsyncResult.success({ _tag: "changed", batchId: "b-2", items: [] }),
        ) as never,
      );
    state.doc = {
      recordId: AvalonRecordId.make("rec-d9"),
      key: AvalonRecordKey.make("D-9"),
      title: "Invoice 001",
      owner: rhea,
      kind: "quote",
      sensitive: false,
      archived: false,
      deletable: true,
      bodyKind: "markdown",
      latest: v2,
      version: v1,
      body: "",
      outline: [],
      links: [],
      seq: 2,
    } as unknown as AvalonDocDetail;

    const onGo = vi.fn();
    const renderDoc = (history: boolean) => (
      <AppAtomRegistryProvider>
        <AvalonDocPage
          environmentId={EnvironmentId.make("env-1")}
          orgId={AvalonOrgId.make("tidewater")}
          where={{
            doc: AvalonRecordKey.make("D-9"),
            version: 1,
            ...(history ? { history: true } : {}),
          }}
          directory={
            {
              names: {
                people: new Map([[rheaId, "Rhea"]]),
                agents: new Map(),
                me: rheaId,
                owner: rheaId,
                zone: "UTC",
                readerZone: "UTC",
              },
            } as never
          }
          onGo={onGo}
          linkTo={() => ""}
          placeTitle="Files"
          inPane={false}
          onOpenKey={() => {}}
          onOpenClient={() => {}}
          onOpenProject={() => {}}
        />
      </AppAtomRegistryProvider>
    );
    await using screen = await render(renderDoc(true), {
      router: "/avalon/env-1/tidewater/files?doc=D-9",
    });

    // Old-version banner and History sheet must never offer Restore or Compare on generated PDFs.
    expect(page.getByRole("button", { name: "Restore" }).query()).toBeNull();
    expect(page.getByRole("button", { name: "Compare" }).query()).toBeNull();
    expect(page.getByRole("button", { name: "See changes" }).query()).toBeNull();
    await expect.element(page.getByRole("button", { name: "Open PDF" }).first()).toBeVisible();

    // Close History sheet and check Doc actions menu hides Export and confirms Delete.
    await screen.rerender(renderDoc(false));
    await userEvent.click(page.getByRole("button", { name: "Doc actions" }));
    expect(page.getByRole("menuitem", { name: /Export/ }).query()).toBeNull();
    await userEvent.click(page.getByRole("menuitem", { name: "Delete" }));

    const confirm = page.getByRole("alertdialog");
    await expect.element(confirm.getByText("Delete this document?")).toBeVisible();
    await userEvent.click(confirm.getByRole("button", { name: "Cancel" }));
    await expect.element(confirm).not.toBeInTheDocument();
    expect(state.trashed).toEqual([]);

    await userEvent.click(page.getByRole("button", { name: "Doc actions" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Delete" }));
    await userEvent.click(page.getByRole("alertdialog").getByRole("button", { name: "Delete" }));
    await vi.waitFor(() => expect(state.trashed).toEqual([["F-99"]]));
    expect(onGo).toHaveBeenCalledWith(null);
  });
});
