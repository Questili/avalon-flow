import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonFileItem } from "@t3tools/contracts/avalonFiles";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import { page as browser, userEvent } from "vite-plus/test/browser";

const maya = AvalonPersonId.make("p-maya");

const state = vi.hoisted(() => ({
  items: [] as Array<unknown>,
  /** Each upload waits here until the test lets it go, or fails it. */
  pending: [] as Array<{ resolve: () => void; reject: (error: Error) => void }>,
  sent: [] as Array<string>,
  downloads: 0,
  /** Where the viewer reads the bytes; unreachable unless a test serves them. */
  link: "https://host.invalid/bytes",
}));

vi.mock(import("./useAvalonFiles"), async (importOriginal) => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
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
    AsyncResult.success({ folder, path: [{ id: "F-0", name: "" }], items: state.items }),
  );
  const none = Atom.make(() => AsyncResult.initial());
  return {
    avalonFiles: { list: () => listed, item: () => none, activity: () => none } as never,
    useAvalonFilesChanges: (() => ({
      canChange: true,
      canEmpty: false,
      canLabel: true,
      upload: async (_parent: string, attachments: ReadonlyArray<{ name: string }>) => ({
        _tag: "done",
        text:
          attachments.length === 1
            ? `Uploaded ${attachments[0]!.name}`
            : `Uploaded ${attachments.length} files`,
        batchId: "b-up",
      }),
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
    useAvalonFolderReaders: () => null,
    useAvalonDocItem: () => async () => null,
    useAvalonFileLines: (() => AsyncResult.success({ changes: [] })) as never,
    uploadAvalonFile: (async (_environment: unknown, file: File) => {
      state.sent.push(file.name);
      await new Promise<void>((resolve, reject) => state.pending.push({ resolve, reject }));
      return {
        type: "file",
        id: `up-${file.name}`,
        name: file.name,
        mimeType: "text/plain",
        sizeBytes: file.size,
      };
    }) as never,
  };
});

vi.mock(import("./avalonFileDownload"), () => ({
  avalonFileDownloadUrl: async () => {
    state.downloads += 1;
    return state.link;
  },
}));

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
import { AppAtomRegistryProvider, appAtomRegistry } from "../rpc/atomRegistry";
import { avalonFiles } from "./useAvalonFiles";
import { AvalonFilesPage } from "./AvalonFilesPage";
import { AvalonFileViewer } from "./AvalonFileViewer";

const environmentId = EnvironmentId.make("env-1");
const orgId = AvalonOrgId.make("org-1");

const page = () =>
  render(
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

const choose = async (screen: Awaited<ReturnType<typeof page>>, names: ReadonlyArray<string>) => {
  const input = screen.container.querySelector<HTMLInputElement>('input[type="file"]')!;
  await userEvent.upload(
    input,
    names.map((name) => new File(["notes"], name, { type: "text/plain" })),
  );
};

describe("uploading in Files", () => {
  it("says it is under way from the first moment, and an empty folder never says empty meanwhile", async () => {
    state.items = [];
    state.pending = [];
    state.sent = [];
    await using screen = await page();
    await expect.element(screen.getByText("This folder is empty")).toBeVisible();
    await choose(screen, ["a.txt", "b.txt"]);
    await expect.element(screen.getByText("Uploading 2 files…").first()).toBeInTheDocument();
    await expect.element(screen.getByText("This folder is empty")).not.toBeInTheDocument();
    for (const one of state.pending) one.resolve();
    // Done, but the list hasn't shown the new rows yet: still not "empty".
    await expect.element(screen.getByText("Uploaded 2 files")).toBeVisible();
    await expect.element(screen.getByText("This folder is empty")).not.toBeInTheDocument();
  });

  it("once the list comes back it shows what is there, even if that is nothing", async () => {
    state.items = [];
    state.pending = [];
    await using screen = await page();
    await choose(screen, ["gone.txt"]);
    await vi.waitFor(() => expect(state.pending).toHaveLength(1));
    state.pending[0]!.resolve();
    await expect.element(screen.getByText("Uploaded gone.txt")).toBeVisible();
    await expect.element(screen.getByText("This folder is empty")).not.toBeInTheDocument();
    // Someone moved it out before the list caught up: the list settles empty, and says so.
    appAtomRegistry.refresh(avalonFiles.list({} as never));
    await expect.element(screen.getByText("This folder is empty")).toBeVisible();
  });

  it("an upload that fails after the page remounted still leaves its notice on the new page", async () => {
    state.items = [];
    state.pending = [];
    state.sent = [];
    {
      await using screen = await page();
      await choose(screen, ["late.txt"]);
      await vi.waitFor(() => expect(state.pending).toHaveLength(1));
    }
    // A reconnect remounted the page while the upload was still going; then it failed.
    await using screen = await page();
    state.pending[0]!.reject(new Error("Upload rejected (503)"));
    await expect
      .element(screen.getByText("late.txt wasn't uploaded, so it isn't in this folder."))
      .toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  });

  it("a dropped upload names the file in plain words, keeps the notice, and Retry sends it again", async () => {
    state.items = [];
    state.pending = [];
    state.sent = [];
    {
      await using screen = await page();
      await choose(screen, ["visit-notes.txt"]);
      await vi.waitFor(() => expect(state.pending).toHaveLength(1));
      state.pending[0]!.reject(new Error("Upload rejected (503)"));
      await expect
        .element(screen.getByText("visit-notes.txt wasn't uploaded, so it isn't in this folder."))
        .toBeVisible();
      expect(screen.container.textContent).not.toContain("503");
    }
    // The page came back (a reconnect remounts it): the notice is still there.
    await using screen = await page();
    await expect
      .element(screen.getByText("visit-notes.txt wasn't uploaded, so it isn't in this folder."))
      .toBeVisible();
    state.pending = [];
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await vi.waitFor(() => expect(state.sent).toEqual(["visit-notes.txt", "visit-notes.txt"]));
    await expect
      .element(screen.getByText("visit-notes.txt wasn't uploaded, so it isn't in this folder."))
      .not.toBeInTheDocument();
    state.pending[0]!.reject(new Error("Upload rejected (503)"));
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await expect
      .element(screen.getByText("visit-notes.txt wasn't uploaded, so it isn't in this folder."))
      .not.toBeInTheDocument();
  });
});

describe("writing a note", () => {
  it("keeps the words when saving fails, and saves them once on the next try", async () => {
    state.items = [];
    state.pending = [];
    state.sent = [];
    await using screen = await page();
    await userEvent.click(screen.getByRole("button", { name: "New note" }));
    const form = browser.getByRole("dialog");
    await userEvent.fill(form.getByRole("textbox", { name: "Name" }), "Measurements");
    const words = form.getByRole("textbox", { name: "Write your note here" });
    await userEvent.fill(words, "Window 120 cm\nDoor 80 cm");
    const save = form.getByRole("button", { name: "Save" });
    await userEvent.click(save);
    await vi.waitFor(() => expect(state.pending).toHaveLength(1));
    state.pending[0]!.reject(new Error("Upload rejected (503)"));
    await expect.element(form.getByText(/your note stays here/)).toBeVisible();
    await expect.element(words).toHaveValue("Window 120 cm\nDoor 80 cm");
    await userEvent.click(save);
    await vi.waitFor(() => expect(state.pending).toHaveLength(2));
    state.pending[1]!.resolve();
    await expect.element(words).not.toBeInTheDocument();
    expect(state.sent).toEqual(["Measurements.txt", "Measurements.txt"]);
  });
});

describe("dropping files while an upload runs", () => {
  const drop = (screen: Awaited<ReturnType<typeof page>>, name: string) => {
    const data = new DataTransfer();
    data.items.add(new File(["notes"], name, { type: "text/plain" }));
    const list = screen.getByRole("region", { name: "Company" }).element();
    const fire = (type: "dragover" | "drop") =>
      list.dispatchEvent(
        new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }),
      );
    return { over: () => fire("dragover"), drop: () => fire("drop") };
  };

  it("starts no second upload, and Retry still sends the first one's files", async () => {
    state.items = [];
    state.pending = [];
    state.sent = [];
    await using screen = await page();
    await expect.element(screen.getByText("This folder is empty")).toBeVisible();
    // Two drops before anything is drawn again, then one with the banner up.
    const first = drop(screen, "first.txt");
    first.over();
    await vi.waitFor(() =>
      expect(screen.container.querySelector(".ring-primary.ring-inset")).not.toBeNull(),
    );
    first.drop();
    drop(screen, "second.txt").drop();
    await expect.element(screen.getByText("Uploading first.txt…").first()).toBeInTheDocument();
    const third = drop(screen, "third.txt");
    // Still taken, or the browser would leave the page to open the file.
    expect(third.over()).toBe(false);
    third.drop();
    await expect.element(screen.getByRole("searchbox")).toBeEnabled();
    expect(state.sent).toEqual(["first.txt"]);
    state.pending[0]!.reject(new Error("Upload rejected (503)"));
    await expect
      .element(screen.getByText("first.txt wasn't uploaded, so it isn't in this folder."))
      .toBeVisible();
    state.pending = [];
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await vi.waitFor(() => expect(state.sent).toEqual(["first.txt", "first.txt"]));
    state.pending[0]!.resolve();
    await expect.element(screen.getByText("Uploaded first.txt")).toBeVisible();
  });
});

describe("a picture in the list", () => {
  it("is read again once the file is replaced, its id and type unchanged", async () => {
    const picture = (changedAt: string) =>
      ({
        id: "F-7",
        kind: "file",
        name: "Site.png",
        parentId: "F-1",
        audience: "team",
        bytes: 1200,
        mimeType: "image/png",
        changedAt,
        changedBy: { _tag: "person", personId: maya },
      }) satisfies AvalonFileItem;
    const paint = async (color: string) => {
      const canvas = new OffscreenCanvas(4, 4);
      const brush = canvas.getContext("2d")!;
      brush.fillStyle = color;
      brush.fillRect(0, 0, 4, 4);
      return URL.createObjectURL(await canvas.convertToBlob());
    };
    const refresh = () => appAtomRegistry.refresh(avalonFiles.list({} as never));
    state.items = [picture("2026-12-05T10:00:00.000Z")];
    refresh();
    state.downloads = 0;
    state.link = await paint("red");
    await using screen = await page();
    const src = () => screen.container.querySelector<HTMLImageElement>("li img")?.src ?? null;
    await vi.waitFor(() => expect(src()).not.toBeNull());
    const was = src();
    state.link = await paint("blue");
    state.items = [picture("2026-12-05T11:00:00.000Z")];
    refresh();
    await vi.waitFor(() => expect([src() === null, src() === was]).toEqual([false, false]));
    expect(state.downloads).toBe(2);
    state.link = "https://host.invalid/bytes";
  });
});

describe("a file this page can't show", () => {
  it("says so at once with one Download, without reading its bytes", async () => {
    state.items = [
      {
        id: "F-9",
        kind: "file",
        name: "backup.bin",
        parentId: "F-1",
        audience: "team",
        bytes: 2 * 1024 * 1024,
        mimeType: "application/octet-stream",
        changedAt: "2026-12-05T10:00:00.000Z",
        changedBy: { _tag: "person", personId: maya },
      } satisfies AvalonFileItem,
    ];
    state.downloads = 0;
    await using screen = await render(
      <AppAtomRegistryProvider>
        <AvalonFileViewer
          environmentId={environmentId}
          orgId={orgId}
          fileId={"F-9" as never}
          directory={{ names: { people: new Map(), agents: new Map(), me: null } } as never}
          onBack={null}
          backLabel="Back to Files"
        />
      </AppAtomRegistryProvider>,
    );
    await expect.element(screen.getByText("This file can't be shown here.")).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Download" })).toBeVisible();
    expect(screen.container.querySelectorAll("button").length).toBeGreaterThan(0);
    expect(
      [...screen.container.querySelectorAll("button")].filter((one) =>
        one.textContent?.includes("Download"),
      ),
    ).toHaveLength(1);
    expect(state.downloads).toBe(0);
  });

  it("a page's source shows one Download, saving its own name, and keeps it with Versions open", async () => {
    state.items = [
      {
        id: "F-8",
        kind: "file",
        name: "page.html",
        parentId: "F-1",
        audience: "team",
        bytes: 16,
        mimeType: "text/html",
        changedAt: "2026-12-05T10:00:00.000Z",
        changedBy: { _tag: "person", personId: maya },
      } satisfies AvalonFileItem,
    ];
    state.link = URL.createObjectURL(new Blob(["<p>Hello</p>"], { type: "text/html" }));
    await using screen = await render(
      <AppAtomRegistryProvider>
        <AvalonFileViewer
          environmentId={environmentId}
          orgId={orgId}
          fileId={"F-8" as never}
          directory={{ names: { people: new Map(), agents: new Map(), me: null } } as never}
          onBack={null}
          backLabel="Back to Files"
        />
      </AppAtomRegistryProvider>,
    );
    const saves = () =>
      [...screen.container.querySelectorAll("button[aria-label]")].filter(
        (one) =>
          ["Download", "Save file"].includes(one.getAttribute("aria-label")!) &&
          one.checkVisibility(),
      );
    // The previewer is up (its Copy is in the header), and only one way to save shows.
    await expect.element(screen.getByRole("button", { name: "Copy contents" })).toBeVisible();
    expect(saves().map((one) => one.getAttribute("aria-label"))).toEqual(["Download"]);
    await userEvent.click(screen.getByRole("button", { name: "Versions" }));
    await expect.element(screen.getByRole("button", { name: "Download" })).toBeVisible();
    expect(saves()).toHaveLength(1);
    state.link = "https://host.invalid/bytes";
  });
});
