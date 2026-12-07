import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

// The previewer reads the file from the host; here its name stands for it.
vi.mock(import("../components/files/AttachmentFilePreview"), () => ({
  AttachmentFilePreview: ((props: { readonly name: string }) => (
    <p>Previewing {props.name}</p>
  )) as never,
}));

import "~/index.css";
import { render } from "../../test/render";
import { KinSidePanel, openKinSide } from "./KinSidePanel";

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
