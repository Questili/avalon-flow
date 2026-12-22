import {
  EnvironmentId,
  AvalonAgentId,
  AvalonOrgId,
  AvalonPersonId,
  type AvalonRecordKey,
  type AvalonFileChange,
  type AvalonFileItem,
} from "@t3tools/contracts";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const maya = AvalonPersonId.make("p-maya");
const finance = AvalonAgentId.make("a-finance");

const state = vi.hoisted(() => ({
  items: [] as Array<unknown>,
  under: null as unknown,
  lines: [] as Array<unknown>,
  undone: [] as Array<string>,
  brought: [] as Array<string>,
  /** Undo answers "who would see it" until it carries the plan. */
  undoAsks: false,
  undoPlans: [] as Array<string | undefined>,
}));

vi.mock(import("./useAvalonFiles"), async (importOriginal) => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const folder = {
    id: "F-1",
    kind: "folder",
    name: "Harbourline",
    parentId: "F-0",
    role: "client:c-1",
    audience: "team",
    changedAt: "2026-12-05T10:00:00.000Z",
    changedBy: { _tag: "system" },
  };
  const listed = Atom.make(() =>
    AsyncResult.success({ folder, path: [{ id: "F-0", name: "" }], items: state.items }),
  );
  const rev = Atom.make(null);
  const none = Atom.make(() => AsyncResult.initial());
  const allowed = Atom.make(true);
  const { commandRun } = await import("../../test/commandRun");
  return {
    avalonFiles: {
      rev: () => rev,
      list: () => listed,
      item: () => none,
      activity: () => none,
      search: {
        label: "test:filesSearch",
        permissionAtom: () => allowed,
        run: commandRun(async () => AsyncResult.success({ hits: [] })),
      },
      trash: {
        label: "test:filesTrash",
        permissionAtom: () => allowed,
        run: commandRun(async () =>
          AsyncResult.success({ _tag: "changed", batchId: "b-trash", items: [] }),
        ),
      },
      undo: {
        label: "test:filesUndo",
        permissionAtom: () => allowed,
        run: commandRun(async () =>
          AsyncResult.success({ _tag: "changed", batchId: "b-undo", items: [] }),
        ),
      },
    } as never,
    useAvalonFilesChanges: (() => ({
      canChange: true,
      canEmpty: false,
      undo: async (batchId: string, plan?: string) => {
        state.undoPlans.push(plan);
        if (state.undoAsks && plan === undefined)
          return {
            _tag: "wider",
            text: "Meera Iyer would see it.",
            gains: [{ personId: "p-meera", name: "Meera Iyer" }],
            planId: "plan-1",
          };
        state.undone.push(batchId);
        return { _tag: "done", text: "Undone", batchId: null };
      },
      bringBack: async (fileId: string, version: string) => {
        state.brought.push(`${fileId}:${version}`);
        return { _tag: "done", text: "Brought the earlier version back", batchId: "b-back" };
      },
      trash: async () => ({ _tag: "done", text: "Moved to Trash", batchId: "b-trash" }),
    })) as never,
    useAvalonFilesDisplay: (await importOriginal()).useAvalonFilesDisplay,
    useAvalonRecentFiles: () => [],
    useAvalonFilesSearch: (() => ({
      query: "",
      searching: false,
      hits: null,
      setQuery: () => {},
      clear: () => {},
    })) as never,
    useAvalonFileItem: ((_target: unknown, id: string) => {
      const item = (state.items as Array<AvalonFileItem>).find((one) => one.id === id)!;
      return AsyncResult.success({
        item,
        path: [],
        open: {
          url: `/api/avalon/files/org-1/${id}`,
          name: item.name,
          mimeType: item.mimeType ?? "application/octet-stream",
          bytes: item.bytes ?? 0,
        },
      });
    }) as never,
    useAvalonFileLines: (() => AsyncResult.success({ changes: state.lines })) as never,
    useAvalonFilesUnder: (() => AsyncResult.success(state.under)) as never,
    uploadAvalonFile: (async () => {
      throw new Error("not in this test");
    }) as never,
  };
});

vi.mock(import("./avalonFileDownload"), () => ({
  avalonFileDownloadUrl: async () => "https://host.invalid/bytes",
}));

// The previewer itself is T3's; these tests ask only that the file is handed to it in place.
vi.mock(import("./AvalonLazyFilePreview"), () => ({
  LazyAttachmentFilePreview: ((props: { readonly name: string; readonly mimeType: string }) => (
    <div role="document" aria-label={`Preview of ${props.name}`}>
      {props.mimeType}
    </div>
  )) as never,
}));

vi.mock(import("./useAvalonDocs"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonWhatWeSellStart: (() => null) as never,
}));

vi.mock(import("./useAvalonWork"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonWorkDirectory: (() => ({ names })) as never,
}));

import "~/index.css";
import { render, stubGlobal } from "../../test/render";
import { ToastProvider } from "../components/ui/toast";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { Route as DocsRoute } from "../routes/_chat.avalon.$environmentId.$orgId._places.docs";
import { AvalonFileList } from "./AvalonFileList";
import { AvalonDocPage } from "./AvalonDocPage";
import { AvalonFilesPage } from "./AvalonFilesPage";
import { AvalonFileVersionsPanel, AvalonFileViewer } from "./AvalonFileViewer";
import { AvalonDocFileCard } from "./AvalonInvoice";

const names = {
  people: new Map([[maya, "Maya Rossi"]]),
  agents: new Map([[finance, "Finance"]]),
  me: null,
};
const environmentId = EnvironmentId.make("env-1");
const orgId = AvalonOrgId.make("org-1");

const item = (id: string, name: string, patch: Partial<AvalonFileItem> = {}): AvalonFileItem => ({
  id,
  kind: "file",
  name,
  parentId: "F-1",
  audience: "team",
  bytes: 4096,
  mimeType: "application/pdf",
  changedAt: "2026-12-05T10:00:00.000Z",
  changedBy: { _tag: "person", personId: maya },
  ...patch,
});

const line = (patch: Partial<AvalonFileChange>): AvalonFileChange => ({
  id: "b/write/F-2",
  batchId: "b",
  at: "2026-12-05T10:00:00.000Z",
  by: { _tag: "person", personId: maya },
  op: "write",
  item: { id: "F-2", name: "Brief.pdf", kind: "file" },
  ...patch,
});

describe("Files replaces Docs", () => {
  it("lands an old Docs address on the same doc and section in Files", () => {
    const params = { environmentId: "env-1", orgId: "org-1" };
    let thrown: unknown = null;
    try {
      DocsRoute.options.beforeLoad?.({
        params,
        search: { doc: "D-4", section: "pricing" },
      } as never);
    } catch (redirect) {
      thrown = redirect;
    }
    expect(thrown).not.toBeNull();
    expect((thrown as { readonly options: unknown }).options).toMatchObject({
      to: "/avalon/$environmentId/$orgId/files",
      params,
      search: { doc: "D-4", section: "pricing" },
      replace: true,
    });
  });

  it("opens a doc and a PDF in place, and Back returns to the same folder and scroll", async () => {
    state.items = [
      item("F-2", "Brief.pdf"),
      item("F-3", "Proposal", { doc: { key: "D-3" as never }, mimeType: "text/markdown" }),
      ...Array.from({ length: 40 }, (_, index) =>
        item(`F-${10 + index}`, `Receipt ${index + 1}.pdf`),
      ),
    ];
    using _fetch = stubGlobal(
      "fetch",
      async () => new Response(new Blob(["%PDF-1.4"]), { status: 200 }),
    );
    const { innerWidth, innerHeight } = window;
    await using _viewport = { [Symbol.asyncDispose]: () => page.viewport(innerWidth, innerHeight) };
    await page.viewport(390, 844);
    const opened: Array<string> = [];
    function Place() {
      const [doc, setDoc] = useState<AvalonRecordKey | null>(null);
      const [file, setFile] = useState<string | null>(null);
      return (
        <div style={{ display: "flex", flexDirection: "column", height: 480 }}>
          <AvalonFilesPage
            environmentId={environmentId}
            orgId={orgId}
            folderId={"F-1"}
            trash={false}
            onOpenFolder={() => {}}
            onOpenTrash={() => {}}
            onOpenDoc={(key) => {
              opened.push(key);
              setDoc(key);
            }}
            onOpenFile={setFile}
            selected={doc ?? file}
            hidden={file !== null || doc !== null}
          />
          {doc === null ? null : (
            <AvalonDocPage
              environmentId={environmentId}
              orgId={orgId}
              directory={{ names } as never}
              where={{ doc }}
              onGo={(where) => setDoc(where?.doc ?? null)}
              linkTo={() => ""}
              placeTitle="Files"
              inPane={false}
              onOpenKey={() => {}}
              onOpenClient={() => {}}
              onOpenProject={() => {}}
            />
          )}
          {file === null ? null : (
            <AvalonFileViewer
              environmentId={environmentId}
              orgId={orgId}
              fileId={file}
              directory={{ names } as never}
              onBack={() => setFile(null)}
              backLabel="Back to Files"
            />
          )}
        </div>
      );
    }
    await using screen = await render(
      <AppAtomRegistryProvider>
        <ToastProvider>
          <Place />
        </ToastProvider>
      </AppAtomRegistryProvider>,
    );
    const proposal = screen.getByRole("button", { name: /^Proposal,/ });
    await expect.element(proposal).toBeVisible();
    (proposal.element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    expect(opened).toEqual(["D-3"]);
    const back = screen.getByRole("button", { name: "Back to Files" });
    await expect.element(back).toBeVisible();
    await expect.element(back).toHaveFocus();
    await userEvent.click(back);
    await expect.element(proposal).toBeVisible();
    await expect.element(proposal).toHaveFocus();

    const list = () =>
      screen.container.querySelector<HTMLElement>(".overflow-y-auto.scrollbar-gutter-both")!;
    list().scrollTop = 300;
    await vi.waitFor(() => expect(list().scrollTop).toBe(300));
    const row = screen.getByRole("button", { name: /^Receipt 9\.pdf,/ });
    const left = list().scrollTop;
    expect(left).toBeGreaterThan(0);
    await userEvent.click(row);
    await expect
      .element(screen.getByRole("document", { name: "Preview of Receipt 9.pdf" }))
      .toBeVisible();
    await expect.element(screen.getByText("Harbourline")).not.toBeVisible();
    // The row went with the list; the file's name takes focus, not the page.
    await expect.element(screen.getByRole("heading", { name: "Receipt 9.pdf" })).toHaveFocus();

    await userEvent.click(screen.getByRole("button", { name: "Back to Files" }));
    await expect.element(screen.getByText("Harbourline")).toBeVisible();
    expect(list().scrollTop).toBe(left);
    await expect.element(row).toHaveFocus();
  });

  it("reads a file's bytes again on Retry after a failed download", async () => {
    state.items = [item("F-2", "Brief.pdf")];
    let calls = 0;
    using _fetch = stubGlobal("fetch", async (input: RequestInfo | URL) => {
      // The app's own environment discovery also fetches while this runs; only the file counts.
      const url = input instanceof Request ? input.url : String(input);
      if (!url.startsWith("https://host.invalid/")) return new Response(null, { status: 404 });
      calls += 1;
      return calls === 1
        ? new Response(null, { status: 502 })
        : new Response(new Blob(["%PDF-1.4"]), { status: 200 });
    });
    await using screen = await render(
      <AppAtomRegistryProvider>
        <ToastProvider>
          <AvalonFileViewer
            environmentId={environmentId}
            orgId={orgId}
            fileId="F-2"
            directory={{ names } as never}
            onBack={() => {}}
            backLabel="Back to Files"
          />
        </ToastProvider>
      </AppAtomRegistryProvider>,
    );
    const retry = screen.getByRole("button", { name: "Try again" });
    await expect.element(retry).toBeVisible();
    await userEvent.click(retry);
    await expect
      .element(screen.getByRole("document", { name: "Preview of Brief.pdf" }))
      .toBeVisible();
    expect(calls).toBe(2);
  });

  it("asks before an Undo that lets people back in, with no keeping it narrow, then undoes it", async () => {
    state.items = [item("F-2", "Brief.pdf")];
    state.undoAsks = true;
    state.undoPlans = [];
    await using screen = await render(
      <AppAtomRegistryProvider>
        <ToastProvider>
          <AvalonFilesPage
            environmentId={environmentId}
            orgId={orgId}
            folderId={"F-1"}
            trash={false}
            onOpenFolder={() => {}}
            onOpenTrash={() => {}}
            onOpenDoc={() => {}}
            onOpenFile={() => {}}
            selected={null}
            hidden={false}
          />
        </ToastProvider>
      </AppAtomRegistryProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "More actions for Brief.pdf" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Move to Trash" }));
    const undo = page.getByRole("button", { name: "Undo" });
    await expect.element(undo).toBeVisible();
    await userEvent.click(undo);
    await expect.element(page.getByText("More people would see this")).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Keep it owners only" }))
      .not.toBeInTheDocument();
    // Cancel leaves it as it is, with Undo still there to try again.
    await userEvent.click(page.getByRole("button", { name: "Cancel" }));
    const again = page.getByRole("button", { name: "Undo" });
    await expect.element(again).toBeVisible();
    await userEvent.click(again);
    await expect.element(page.getByText("More people would see this")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Let them see it" }));
    await vi.waitFor(() => expect(state.undoPlans).toEqual([undefined, undefined, "plan-1"]));
    expect(state.undone).toEqual(["b-trash"]);
    state.undoAsks = false;
  });

  it("names who saved each version, an agent's and a person's, and brings any earlier one back", async () => {
    state.items = [item("F-2", "Brief.pdf")];
    const agent = { _tag: "agent", agentId: finance, for: maya } as const;
    // Two agent saves over Maya's upload; an older save of hers whose copy is gone.
    state.lines = [
      line({ id: "b3/write/F-2", batchId: "b3", by: agent, undoable: true }),
      line({ id: "b2/write/F-2", batchId: "b2", by: agent, copy: "kept" }),
      line({ id: "b1/write/F-2", batchId: "b1", copy: "gone" }),
      line({ id: "b0/make/F-2", batchId: "b0", op: "make", copy: "kept" }),
    ];
    state.brought = [];
    await using screen = await render(
      <AppAtomRegistryProvider>
        <ToastProvider>
          <AvalonFileVersionsPanel
            environmentId={environmentId}
            orgId={orgId}
            fileId={"F-2"}
            directory={{ names } as never}
            onClose={() => {}}
          />
        </ToastProvider>
      </AppAtomRegistryProvider>,
    );
    await expect.element(screen.getByText("Finance, for Maya Rossi").first()).toBeVisible();
    await expect.element(screen.getByText("Its copy is gone, so it can't come back")).toBeVisible();
    expect(screen.getByRole("button", { name: /^Bring this back/ }).elements()).toHaveLength(2);
    await userEvent.click(screen.getByRole("button", { name: /^Bring this back: Maya Rossi/ }));
    expect(state.brought).toEqual(["F-2:b0/make/F-2"]);
  });

  it("unfolds client files in place and opens the selected file or project document directly", async () => {
    state.under = {
      folder: { ...item("F-7", "Harbourline", { kind: "folder" }), parentId: "F-5" },
      path: [],
      items: [
        item("F-8", "Scope", { parentId: "F-7", doc: { key: "D-9" as never } }),
        item("F-9", "Signed terms.pdf", { parentId: "F-7" }),
      ],
    };
    const section = (fold: boolean, shown = 5) => (
      <AppAtomRegistryProvider>
        <AvalonFileList
          environmentId={environmentId}
          orgId={orgId}
          filedUnder={"C-1" as never}
          directory={{ names } as never}
          shown={shown}
          fold={fold}
        />
      </AppAtomRegistryProvider>
    );
    {
      await using client = await render(section(true));
      const fold = client.getByRole("button", { name: /^Files\s*2 · newest: / });
      const before = client.router!.state.location.href;
      await userEvent.click(fold);
      await expect.element(fold).toHaveAttribute("aria-expanded", "true");
      await expect.element(client.getByText("Scope")).toBeVisible();
      expect(client.router!.state.location.href).toBe(before);
      await expect.element(client.getByText("See all in Files")).not.toBeInTheDocument();
      await userEvent.click(client.getByRole("button", { name: /^Signed terms.pdf,/ }));
      await vi.waitFor(() =>
        expect(client.router!.state.location.href).toBe(
          "/avalon/env-1/org-1/files?folder=F-7&file=F-9",
        ),
      );
    }
    {
      await using client = await render(section(true, 1));
      await userEvent.click(client.getByRole("button", { name: /^Files\s*2 · newest: / }));
      await userEvent.click(client.getByRole("button", { name: "See all in Files" }));
      await vi.waitFor(() =>
        expect(client.router!.state.location.href).toBe("/avalon/env-1/org-1/files?folder=F-7"),
      );
    }
    await using project = await render(section(false));
    await expect.element(project.getByText("Files · 2")).toBeVisible();
    await userEvent.click(project.getByRole("button", { name: /^Scope,/ }));
    await vi.waitFor(() =>
      expect(project.router!.state.location.href).toBe(
        "/avalon/env-1/org-1/files?folder=F-7&doc=D-9",
      ),
    );
  });

  it("shows an invoice's PDF in place in its doc, with its Download", async () => {
    await using screen = await render(
      <AppAtomRegistryProvider>
        <AvalonDocFileCard
          environmentId={environmentId}
          file={
            {
              attachmentId: "att-1",
              name: "INV-0042.pdf",
              mimeType: "application/pdf",
              bytes: 20_000,
            } as never
          }
        />
      </AppAtomRegistryProvider>,
    );
    await expect
      .element(screen.getByRole("document", { name: "Preview of INV-0042.pdf" }))
      .toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Download" })).toBeInTheDocument();
  });
});
