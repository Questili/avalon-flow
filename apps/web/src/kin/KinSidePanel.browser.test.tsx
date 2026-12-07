import { EnvironmentId, type KinChatOpensIn } from "@t3tools/contracts";
import type { MouseEvent } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const where = vi.hoisted(() => ({ opensIn: "side" as KinChatOpensIn }));
vi.mock(import("./useKinChatOpensIn"), () => ({
  useKinChatOpensIn: () => where.opensIn,
}));
// A task's own sheet reads the host; here its key stands for it.
vi.mock(import("./KinWorkItemSheet"), () => ({
  KinWorkItemSheet: ((props: { readonly itemKey: string; readonly onClose: () => void }) => (
    <p>Task {props.itemKey}</p>
  )) as never,
}));
// The previewer reads the file from the host; here its name stands for it.
vi.mock(import("../components/files/AttachmentFilePreview"), () => ({
  AttachmentFilePreview: ((props: { readonly name: string }) => (
    <p>Previewing {props.name}</p>
  )) as never,
}));

import "~/index.css";
import { render } from "../../test/render";
import { KinChatWithPanel, KinSidePanel, openKinSide, useKinChatOpen } from "./KinSidePanel";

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
  it("shows a made file as a tab under its own name, slashes and all", async () => {
    await page.viewport(1440, 900);
    openKinSide({ environmentId: hostA, orgId: "ambermill" }, pdf("INV/26-27/004.pdf"));
    await using _screen = await render(<KinSidePanel environmentId={hostA} orgId="ambermill" />);
    await expect.element(page.getByText("Previewing INV/26-27/004.pdf")).toBeVisible();
    await expect.element(page.getByText("INV/26-27/004.pdf", { exact: true })).toBeVisible();
  });

  it("never shows one host's tabs on another host's chat, or another company's", async () => {
    await page.viewport(1440, 900);
    openKinSide({ environmentId: hostA, orgId: "ambermill" }, pdf("Orbit Dental invoice.pdf"));
    {
      await using _other = await render(<KinSidePanel environmentId={hostB} orgId="ambermill" />);
      await expect.element(page.getByText("Orbit Dental invoice.pdf")).not.toBeInTheDocument();
      await expect.element(page.getByText(/Previewing/)).not.toBeInTheDocument();
    }
    {
      await using _company = await render(<KinSidePanel environmentId={hostA} orgId="juniper" />);
      await expect.element(page.getByText(/Previewing/)).not.toBeInTheDocument();
    }
    await using _same = await render(<KinSidePanel environmentId={hostA} orgId="ambermill" />);
    await expect.element(page.getByText("Previewing Orbit Dental invoice.pdf")).toBeVisible();
  });

  it("hands focus to the chat's composer when its last tab closes", async () => {
    await page.viewport(1440, 900);
    openKinSide({ environmentId: hostA, orgId: "lumen" }, pdf("brief.pdf"));
    await using _screen = await render(
      <>
        <textarea aria-label="Message Finance" data-kin-composer="" />
        <KinSidePanel environmentId={hostA} orgId="lumen" />
      </>,
    );
    await page.getByRole("button", { name: "Close brief.pdf" }).click();
    await expect.element(page.getByText("Previewing brief.pdf")).not.toBeInTheDocument();
    await expect.element(page.getByRole("textbox", { name: "Message Finance" })).toHaveFocus();
  });
});

// Lumen Grove's Finance chat, invented: a long chat with a half-written message.
function FakeChat() {
  const open = useKinChatOpen({ environmentId: hostA, orgId: "lumen-main" });
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div data-testid="feed" className="min-h-0 flex-1 overflow-y-auto">
        {Array.from({ length: 80 }, (_, line) => (
          <p key={line}>Line {line} of the Finance chat.</p>
        ))}
        <a
          href="/kin/tasks?task=W-3"
          onClick={(event: MouseEvent) =>
            open({ kind: "task", key: "W-3" }, "Patient onboarding copy", event)
          }
        >
          W-3
        </a>
      </div>
      <textarea aria-label="Message Finance" data-kin-composer="" />
      {/* Stands in for the message rail, which T3 draws at z-40 over the chat. */}
      <span data-testid="rail" className="absolute top-20 left-2 z-40 size-4" />
    </div>
  );
}

describe("a person who keeps what a chat opens in the main view", () => {
  const chat = () => (
    <div className="flex h-[600px] w-full">
      <KinChatWithPanel environmentId={hostA} orgId="lumen-main">
        <FakeChat />
      </KinChatWithPanel>
    </div>
  );

  it.each([1440, 390])(
    "at %i wide, opens a task in the chat's place and Back returns to the same scroll and draft",
    async (width) => {
      where.opensIn = "main";
      await page.viewport(width, 900);
      await using _screen = await render(chat());
      const feed = page.getByTestId("feed").element() as HTMLElement;
      const box = page.getByRole("textbox", { name: "Message Finance" });
      await userEvent.fill(box, "Draft about the onboarding copy");
      feed.scrollTop = feed.scrollHeight;
      const scrolled = feed.scrollTop;
      expect(scrolled).toBeGreaterThan(0);

      await page.getByRole("link", { name: "W-3" }).click();
      await expect.element(page.getByText("Task W-3")).toBeVisible();
      const view = document.querySelector<HTMLElement>("[data-kin-main-view]")!;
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

      await back.click();
      await expect.element(page.getByText("Task W-3")).not.toBeInTheDocument();
      expect(feed.closest("[inert]")).toBeNull();
      expect(feed.scrollTop).toBe(scrolled);
      await expect.element(box).toHaveValue("Draft about the onboarding copy");
      await expect.element(box).toHaveFocus();
    },
  );

  it("keeps the side panel beside the chat by default", async () => {
    where.opensIn = "side";
    await page.viewport(1440, 900);
    await using _screen = await render(chat());
    await page.getByRole("link", { name: "W-3" }).click();
    await expect.element(page.getByText("Task W-3")).toBeVisible();
    expect(document.querySelector("[data-kin-main-view]")).toBeNull();
    expect(page.getByTestId("feed").element().closest("[inert]")).toBeNull();
    await expect
      .element(page.getByRole("button", { name: "Back to the chat" }))
      .not.toBeInTheDocument();
    await page.getByRole("button", { name: "Close Patient onboarding copy" }).click();
  });
});
