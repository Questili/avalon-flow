import { RegistryContext, useAtomSet, useAtomValue } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../test/render";
import { Sidebar, SidebarProvider } from "../components/ui/sidebar";
import { useComposerDraftStore } from "../composerDraftStore";
import { AppAtomRegistryProvider, appAtomRegistry } from "../rpc/atomRegistry";
import { useAvalonComposerAttachments } from "./AvalonComposerAttachments";
import { avalonAttachmentTarget, avalonDraftAtom } from "./avalonDraft";
import { reloadPage, serverBuildAtom } from "./avalonPageBuild";
import { AvalonAlertNotice } from "./AvalonNotifications";
import { AvalonUpdatedLine } from "./AvalonUpdatedLine";

vi.mock("./avalonPageBuild", () => ({
  devBundle: false,
  pageBuild: () => "https://avalon.example/assets/index-aaa.js",
  serverBuildAtom: Atom.make<string | undefined>(undefined).pipe(Atom.keepAlive),
  reloadPage: vi.fn(),
}));

const DRAFT_KEY = "env-1:org-1:chat-1";

function setup() {
  vi.mocked(reloadPage).mockClear();
  window.sessionStorage.clear();
  appAtomRegistry.set(avalonDraftAtom(DRAFT_KEY), "");
  appAtomRegistry.set(serverBuildAtom as Atom.Writable<string | undefined>, undefined);
  useComposerDraftStore.getState().clearComposerContent(avalonAttachmentTarget(DRAFT_KEY));
}

function Composer() {
  const atom = avalonDraftAtom(DRAFT_KEY);
  const text = useAtomValue(atom);
  const setText = useAtomSet(atom);
  return (
    <textarea
      aria-label="Message Asha"
      value={text}
      onChange={(event) => setText(event.target.value)}
    />
  );
}

/** What a reload leaves: what the page wrote on the way out, read back by a page with no memory. */
async function reloadThePage() {
  window.dispatchEvent(new Event("beforeunload"));
  await useComposerDraftStore.persist.rehydrate();
  return AtomRegistry.make();
}

describe("a tab older than its Avalon host", () => {
  it("keeps typed text, shows one line, and carries the text through Reload", async () => {
    setup();
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonUpdatedLine />
        <Composer />
      </AppAtomRegistryProvider>,
    );
    const box = page.getByRole("textbox", { name: "Message Asha" });
    await userEvent.type(box, "Invoice is ready");

    // The server restarted on a newer build and the reconnect's config snapshot says so.
    appAtomRegistry.set(
      serverBuildAtom as Atom.Writable<string | undefined>,
      "assets/index-bbb.js",
    );

    await expect
      .element(page.getByRole("status"))
      .toHaveTextContent("Avalon Flow was updated. Reload to get the latest. Reload");
    await expect.element(box).toHaveValue("Invoice is ready");
    expect(reloadPage).not.toHaveBeenCalled();

    await userEvent.click(page.getByRole("button", { name: "Reload" }));
    expect(reloadPage).toHaveBeenCalledOnce();

    const reloaded = await reloadThePage();
    expect(reloaded.get(avalonDraftAtom(DRAFT_KEY))).toBe("Invoice is ready");
  });

  it("waits for a draft that holds only a picture, and keeps the picture for the reload", async () => {
    setup();
    function Pictures() {
      useAvalonComposerAttachments({
        environmentId: EnvironmentId.make("env-1"),
        draftKey: DRAFT_KEY,
      });
      return null;
    }
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonUpdatedLine />
        <Pictures />
      </AppAtomRegistryProvider>,
    );
    const target = avalonAttachmentTarget(DRAFT_KEY);
    const file = new File([new Uint8Array([1, 2, 3])], "receipt.png", { type: "image/png" });
    useComposerDraftStore.getState().addImages(target, [
      {
        type: "image",
        id: "receipt",
        name: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        previewUrl: URL.createObjectURL(file),
        file,
      },
    ]);

    appAtomRegistry.set(
      serverBuildAtom as Atom.Writable<string | undefined>,
      "assets/index-bbb.js",
    );

    await expect
      .element(page.getByRole("status"))
      .toHaveTextContent("Avalon Flow was updated. Reload to get the latest. Reload");
    expect(reloadPage).not.toHaveBeenCalled();
    await vi.waitFor(() =>
      expect(
        useComposerDraftStore
          .getState()
          .getComposerDraft(target)
          ?.persistedAttachments.map((attachment) => attachment.id),
      ).toEqual(["receipt"]),
    );
  });
});

it("reloads by itself on a narrow window whose sidebar is closed", async () => {
  setup();
  const { innerWidth: width, innerHeight: height } = window;
  await using _viewport = { [Symbol.asyncDispose]: () => page.viewport(width, height) };
  await page.viewport(390, 844);
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <SidebarProvider>
        <Sidebar>Chats</Sidebar>
        <AvalonUpdatedLine />
      </SidebarProvider>
    </AppAtomRegistryProvider>,
  );
  await vi.waitFor(() =>
    expect(document.querySelector('[data-mobile="true"][role="dialog"]')).not.toBeNull(),
  );

  appAtomRegistry.set(serverBuildAtom as Atom.Writable<string | undefined>, "assets/index-bbb.js");

  await vi.waitFor(() => expect(reloadPage).toHaveBeenCalledOnce());
});

describe("an Avalon chat's typed text", () => {
  it("is still in the box after a reload, and gone after a reload once sent", async () => {
    setup();
    const mount = (registry: AtomRegistry.AtomRegistry) =>
      render(
        <RegistryContext.Provider value={registry}>
          <Composer />
        </RegistryContext.Provider>,
      );
    const box = page.getByRole("textbox", { name: "Message Asha" });
    {
      await using _screen = await mount(appAtomRegistry);
      await userEvent.type(box, "Invoice is ready");
    }
    {
      await using _screen = await mount(await reloadThePage());
      await expect.element(box).toHaveValue("Invoice is ready");
      // Sending empties the box, as AvalonChatView's send does once the message is out.
      await userEvent.clear(box);
    }
    {
      await using _screen = await mount(await reloadThePage());
      await expect.element(box).toHaveValue("");
    }
  });
});

it("stops listening when the alert notice unmounts before its permission answer", async () => {
  setup();
  const status = await navigator.permissions.query({ name: "notifications" });
  const pending = Promise.withResolvers<PermissionStatus>();
  using query = vi.spyOn(navigator.permissions, "query").mockReturnValue(pending.promise);
  using permission = vi.spyOn(Notification, "permission", "get").mockReturnValue("default");
  const notice = () =>
    render(
      <AppAtomRegistryProvider>
        <AvalonUpdatedLine otherwise={<AvalonAlertNotice />} />
      </AppAtomRegistryProvider>,
    );
  for (let i = 0; i < 3; i++) {
    await using _screen = await notice();
  }
  expect(query).toHaveBeenCalledTimes(3);
  pending.resolve(status);
  const changesHeard = () => {
    permission.mockClear();
    status.dispatchEvent(new Event("change"));
    return permission.mock.calls.length;
  };
  {
    await using _live = await notice();
    expect.soft(changesHeard()).toBe(1);
  }
  expect(changesHeard()).toBe(0);
});
