import type { AvalonChatOpensIn } from "@t3tools/contracts/avalonPeople";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { MouseEvent } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const where = vi.hoisted(() => ({ opensIn: "side" as AvalonChatOpensIn }));
vi.mock(import("./useAvalonChatOpensIn"), () => ({
  useAvalonChatOpensIn: () => where.opensIn,
}));
// Opening a made file asks the host for it; here it is a page named for its key.
vi.mock(import("./AvalonFilePreview"), async (importOriginal) => ({
  ...(await importOriginal()),
  openAvalonDoc: async (target, key, _elsewhere, onFile) =>
    onFile?.({
      environmentId: target.environmentId,
      attachmentId: `invented-${key}`,
      name: `${key}.pdf`,
      mimeType: "application/pdf",
      sizeBytes: 10,
    }),
}));
// The previewer reads the file from the host; here its name stands for it.
vi.mock(import("../components/files/AttachmentFilePreview"), () => ({
  AttachmentFilePreview: ((props: { readonly name: string }) => (
    <p>Previewing {props.name}</p>
  )) as never,
}));

import "~/index.css";
import type { AnyRouter } from "@tanstack/react-router";
import { act, render } from "../../test/render";
import { AvalonChatWithPanel, AvalonSidePanel, useAvalonChatOpen } from "./AvalonSidePanel";
import { openAvalonSide } from "./avalonSideStore";

// Invented Ambermill files only.
const hostA = EnvironmentId.make("env-a");
const hostB = EnvironmentId.make("env-b");
const pdf = (name: string) => ({
  kind: "file" as const,
  key: `invented-${name}`,
  title: name,
  file: {
    environmentId: hostA,
    attachmentId: `invented-${name}`,
    name,
    mimeType: "application/pdf",
    sizeBytes: 10,
  },
});

describe("the panel beside a chat", () => {
  it("never shows one host's tabs on another host's chat, or another company's", async () => {
    await page.viewport(1440, 900);
    openAvalonSide({ environmentId: hostA, orgId: "ambermill" }, pdf("Orbit Dental invoice.pdf"));
    {
      await using _other = await render(
        <AvalonSidePanel environmentId={hostB} orgId="ambermill" />,
      );
      await expect.element(page.getByText("Orbit Dental invoice.pdf")).not.toBeInTheDocument();
      await expect.element(page.getByText(/Previewing/)).not.toBeInTheDocument();
    }
    {
      await using _company = await render(
        <AvalonSidePanel environmentId={hostA} orgId="juniper" />,
      );
      await expect.element(page.getByText(/Previewing/)).not.toBeInTheDocument();
    }
    await using _same = await render(<AvalonSidePanel environmentId={hostA} orgId="ambermill" />);
    await expect.element(page.getByText("Previewing Orbit Dental invoice.pdf")).toBeVisible();
  });
});

// Lumen Grove's Finance chat, invented: a long chat with a half-written message.
function FakeChat() {
  const open = useAvalonChatOpen({ environmentId: hostA, orgId: "lumen-main" });
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div data-testid="feed" className="min-h-0 flex-1 overflow-y-auto">
        {Array.from({ length: 80 }, (_, line) => (
          <p key={line}>Line {line} of the Finance chat.</p>
        ))}
        <a
          href="/avalon/files?doc=D-3"
          onClick={(event: MouseEvent) =>
            open({ kind: "doc", key: "D-3" }, "Patient onboarding copy", event)
          }
        >
          D-3
        </a>
      </div>
      <textarea aria-label="Message Finance" data-avalon-composer="" />
      {/* Stands in for the message rail, which T3 draws at z-40 over the chat. */}
      <span data-testid="rail" className="absolute top-20 left-2 z-40 size-4" />
    </div>
  );
}

describe("a person who keeps what a chat opens in the main view", () => {
  const chat = () => (
    <div className="flex h-[600px] w-full">
      <AvalonChatWithPanel environmentId={hostA} orgId="lumen-main">
        <FakeChat />
      </AvalonChatWithPanel>
    </div>
  );
  const FINANCE = "/avalon/env-a/lumen-main/chat-finance";
  const openedChat = () => render(chat(), { router: FINANCE });
  const at = (screen: { readonly router: AnyRouter | undefined }) => screen.router!.state.location;

  it.each([1440, 390])(
    "at %i wide, opens a made file in the chat's place and Back returns to the same scroll and draft",
    async (width) => {
      where.opensIn = "main";
      await page.viewport(width, 900);
      await using screen = await openedChat();
      const feed = page.getByTestId("feed").element() as HTMLElement;
      const box = page.getByRole("textbox", { name: "Message Finance" });
      await userEvent.fill(box, "Draft about the onboarding copy");
      feed.scrollTop = feed.scrollHeight;
      const scrolled = feed.scrollTop;
      expect(scrolled).toBeGreaterThan(0);

      await page.getByRole("link", { name: "D-3" }).click();
      await expect.element(page.getByText("Previewing D-3.pdf")).toBeVisible();
      const view = document.querySelector<HTMLElement>("[data-avalon-main-view]")!;
      const chatBox = feed.getBoundingClientRect();
      const viewBox = view.getBoundingClientRect();
      // It takes the chat's whole area, not a column beside it, and the chat can't be reached.
      expect(viewBox.width).toBeGreaterThanOrEqual(chatBox.width);
      expect(viewBox.left).toBeLessThanOrEqual(chatBox.left);
      expect(feed.closest("[inert]")).not.toBeNull();
      // Inert content isn't hit-tested, so compare stacking: it must cover the rail's z-40.
      const rail = page.getByTestId("rail").element();
      expect(Number(getComputedStyle(view).zIndex)).toBeGreaterThan(
        Number(getComputedStyle(rail).zIndex),
      );
      const back = page.getByRole("button", { name: "Back to the chat" });
      await expect.element(back).toHaveFocus();

      expect(at(screen).searchStr).toBe("?opened=file%3Ainvented-D-3");

      await back.click();
      await expect.element(page.getByText("Previewing D-3.pdf")).not.toBeInTheDocument();
      expect(feed.closest("[inert]")).toBeNull();
      // It was the step Back undoes, so Back here leaves no step that reopens it.
      expect(at(screen).searchStr).toBe("");
      expect(screen.router!.history.canGoBack()).toBe(false);
      expect(feed.scrollTop).toBe(scrolled);
      await expect.element(box).toHaveValue("Draft about the onboarding copy");
      await expect.element(box).toHaveFocus();
    },
  );

  it("closes with the browser's Back, keeping scroll and draft, and Forward opens it again", async () => {
    where.opensIn = "main";
    await page.viewport(390, 800);
    await using screen = await openedChat();
    const feed = page.getByTestId("feed").element() as HTMLElement;
    const box = page.getByRole("textbox", { name: "Message Finance" });
    await userEvent.fill(box, "Draft about the onboarding copy");
    await page.getByRole("link", { name: "D-3" }).click();
    await expect.element(page.getByText("Previewing D-3.pdf")).toBeVisible();
    // Where the person left it: clicking the link scrolled the feed to it.
    const scrolled = feed.scrollTop;
    expect(scrolled).toBeGreaterThan(0);
    await act(() => screen.router!.history.back());
    await expect.element(page.getByText("Previewing D-3.pdf")).not.toBeInTheDocument();
    expect(at(screen).pathname).toBe(FINANCE);
    expect(feed.closest("[inert]")).toBeNull();
    expect(feed.scrollTop).toBe(scrolled);
    await expect.element(box).toHaveValue("Draft about the onboarding copy");
    await expect.element(box).toHaveFocus();

    await act(() => screen.router!.history.forward());
    await expect.element(page.getByText("Previewing D-3.pdf")).toBeVisible();
    expect(feed.closest("[inert]")).not.toBeNull();
    await expect.element(page.getByRole("button", { name: "Back to the chat" })).toBeVisible();
  });

  it("at 1440 wide, closes when the person picks another chat; the side panel stays beside it", async () => {
    await page.viewport(1440, 900);
    where.opensIn = "main";
    {
      await using screen = await openedChat();
      await page.getByRole("link", { name: "D-3" }).click();
      await expect.element(page.getByText("Previewing D-3.pdf")).toBeVisible();
      // The sidebar's link to another chat, as it navigates.
      await act(() => screen.router!.history.push("/avalon/env-a/lumen-main/chat-van-crew"));
      await expect.element(page.getByText("Previewing D-3.pdf")).not.toBeInTheDocument();
      expect(document.querySelector("[data-avalon-main-view]")).toBeNull();
      expect(page.getByTestId("feed").element().closest("[inert]")).toBeNull();
    }
    where.opensIn = "side";
    await using screen = await openedChat();
    await page.getByRole("link", { name: "D-3" }).click();
    await act(() => screen.router!.history.push("/avalon/env-a/lumen-main/chat-van-crew"));
    await expect.element(page.getByText("Previewing D-3.pdf")).toBeVisible();
    expect(page.getByTestId("feed").element().closest("[inert]")).toBeNull();
    await page.getByRole("button", { name: "Close D-3.pdf" }).click();
  });

  it("keeps the side panel beside the chat by default", async () => {
    where.opensIn = "side";
    await page.viewport(1440, 900);
    await using _screen = await render(chat());
    await page.getByRole("link", { name: "D-3" }).click();
    await expect.element(page.getByText("Previewing D-3.pdf")).toBeVisible();
    expect(document.querySelector("[data-avalon-main-view]")).toBeNull();
    expect(page.getByTestId("feed").element().closest("[inert]")).toBeNull();
    await expect
      .element(page.getByRole("button", { name: "Back to the chat" }))
      .not.toBeInTheDocument();
    await page.getByRole("button", { name: "Close D-3.pdf" }).click();
  });
});
