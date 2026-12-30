import { AvalonChatError, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AvalonCompanyProfile } from "@t3tools/contracts/avalonFinance";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const host = vi.hoisted(() => ({
  saved: [] as Array<unknown>,
  started: [] as Array<string>,
  released: [] as Array<string>,
  refusal: null as string | null,
  profile: null as unknown,
  allowed: true,
}));

vi.mock(import("../lib/attachmentUploadQueue"), async (importOriginal) => ({
  ...(await importOriginal()),
  startAttachmentUpload: ((input: { readonly image: { readonly name: string } }) => {
    host.started.push(input.image.name);
  }) as never,
  releaseAttachmentUpload: (id: string) => {
    host.released.push(id);
  },
  awaitAttachmentUploads: async () => {},
  getUploadedAttachments: ((input: {
    readonly images: ReadonlyArray<{
      type: "image" | "file";
      id: string;
      name: string;
      mimeType: string;
      sizeBytes: number;
    }>;
  }) =>
    input.images.map(({ type, id, name, mimeType, sizeBytes }) => ({
      type,
      id: `pending-${id}`,
      name,
      mimeType,
      sizeBytes,
    }))) as never,
}));
vi.mock(import("../assets/assetUrls"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAssetUrls: ((_: unknown, resources: ReadonlyArray<unknown>) =>
    resources.map(() => "data:image/gif;base64,R0lGODlhAQABAAAAACw=")) as never,
}));
vi.mock(import("./useAvalonHost"), async (importOriginal) => ({
  ...(await importOriginal()),
  avalonHostConnected: () => true,
}));
vi.mock(import("./avalonClient"), async (importOriginal) => {
  const real = await importOriginal();
  const { Atom: A } = await import("effect/reactivity");
  const { fail, suspend, sync } = await import("effect/Effect");
  const [allowed, refused] = [A.make(true), A.make(false)];
  return {
    ...real,
    avalonClient: {
      ...real.avalonClient,
      companyProfileSet: {
        ...real.avalonClient.companyProfileSet,
        permissionAtom: () => (host.allowed ? allowed : refused),
        run: (_registry: unknown, request: { readonly input: unknown }) =>
          suspend(() =>
            host.refusal === null
              ? sync(() => {
                  host.saved.push(request.input);
                  return host.profile as never;
                })
              : fail(new AvalonChatError({ reason: "invalid_state", message: host.refusal })),
          ),
      },
    },
  };
});
vi.mock("../state/use-atom-command", async () => {
  const { runAtomCommand } = await import("@t3tools/client-runtime/state/runtime");
  const { appAtomRegistry } = await import("../rpc/atomRegistry");
  return {
    useAtomCommand: (command: Parameters<typeof runAtomCommand>[1]) => (input: unknown) =>
      runAtomCommand(appAtomRegistry, command, input),
  };
});

import "~/index.css";
import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonBrandSection } from "./AvalonBrand";

const environmentId = EnvironmentId.make("env-1");
const orgId = AvalonOrgId.make("org-1");
// Invented company only.
const decodeProfile = Schema.decodeSync(AvalonCompanyProfile);
const profileWith = (logo: AvalonCompanyProfile["logo"]) =>
  decodeProfile({
    legalName: "Ambermill Studio Private Limited",
    tradeName: "Ambermill",
    address: null,
    gstin: null,
    pan: null,
    placeOfSupply: null,
    sac: null,
    bank: {
      accountName: null,
      accountNumber: null,
      ifsc: null,
      bankName: null,
      branch: null,
      upi: null,
    },
    logo,
    country: "GB",
    rev: 3,
    updatedAt: null,
  });
const kept: AvalonCompanyProfile["logo"] = {
  attachmentId: `${STORED_ID.attachmentDash}${"1".repeat(8)}-1111-4111-8111-${"1".repeat(12)}-png`,
  name: "ambermill.png",
  mimeType: "image/png" as const,
  bytes: 2048,
  width: 400,
  height: 120,
  sha256: "a".repeat(64),
};

function setup(logo: AvalonCompanyProfile["logo"] = null) {
  host.allowed = true;
  host.saved.length = 0;
  host.started.length = 0;
  host.released.length = 0;
  host.refusal = null;
  host.profile = profileWith(logo);
}

const mount = (profile: AvalonCompanyProfile) =>
  render(
    <AppAtomRegistryProvider>
      <AvalonBrandSection
        environmentId={environmentId}
        orgId={orgId}
        profile={profile}
        onRefresh={() => {}}
      />
    </AppAtomRegistryProvider>,
  );
const png = (name = "logo.png", size = 2048) =>
  new File([new Uint8Array(size)], name, { type: "image/png" });

describe("Settings → Company details → Brand logo", () => {
  it("adds a logo from a picked file, without a chat", async () => {
    setup();
    await using screen = await mount(host.profile as AvalonCompanyProfile);
    await expect.element(page.getByText("No logo yet.")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Remove" })).not.toBeInTheDocument();

    await userEvent.upload(screen.getByLabelText("Logo file"), png("ambermill.png"));
    await vi.waitFor(() => expect(host.saved).toHaveLength(1));
    expect(host.started).toEqual(["ambermill.png"]);
    expect(host.saved[0]).toMatchObject({
      orgId,
      rev: 3,
      logo: { type: "image", name: "ambermill.png", mimeType: "image/png", sizeBytes: 2048 },
    });
    // The upload is the host's once saved; the client lets go of its copy.
    expect(host.released).toHaveLength(1);
  });

  it("sends an SVG as a file and replaces the logo there", async () => {
    setup(kept);
    await using screen = await mount(host.profile as AvalonCompanyProfile);
    await expect.element(page.getByText("ambermill.png")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Replace logo" })).toBeVisible();

    const svg = new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], "mark.svg", {
      type: "image/svg+xml",
    });
    await userEvent.upload(screen.getByLabelText("Logo file"), svg);
    await vi.waitFor(() => expect(host.saved).toHaveLength(1));
    expect(host.saved[0]).toMatchObject({
      logo: { type: "file", name: "mark.svg", mimeType: "image/svg+xml" },
    });
  });

  it("says plainly why a file can't be the logo: before uploading, and in the host's words", async () => {
    setup();
    await using screen = await mount(host.profile as AvalonCompanyProfile);
    const picker = screen.getByLabelText("Logo file");

    await userEvent.upload(picker, new File(["x"], "logo.webp", { type: "image/webp" }));
    await expect
      .element(page.getByRole("alert"))
      .toHaveTextContent("A logo is a PNG, JPEG or SVG image.");
    await userEvent.upload(picker, png("huge.png", 10 * 1024 * 1024 + 1));
    await expect
      .element(page.getByRole("alert"))
      .toHaveTextContent("That file is over 10 MB. Choose a smaller logo.");
    expect(host.started).toEqual([]);

    host.refusal =
      "That logo can't be used: it is 20000 × 10 pixels; a logo is at most 12000 on a side. Nothing changed.";
    await userEvent.upload(picker, png("wide.png"));
    await expect.element(page.getByRole("alert")).toHaveTextContent(host.refusal);
    expect(host.saved).toEqual([]);
    // A refused upload is let go of, so it doesn't linger on the host.
    expect(host.released).toHaveLength(1);
  });

  it("shows a member the logo without the controls to change it", async () => {
    setup(kept);
    host.allowed = false;
    await using screen = await mount(host.profile as AvalonCompanyProfile);
    await expect.element(page.getByText("ambermill.png")).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Replace logo" }))
      .not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Remove" })).not.toBeInTheDocument();
    expect(screen.container.querySelector("input[type=file]")).toBeNull();
  });

  it("removes the logo after asking", async () => {
    setup(kept);
    await using _screen = await mount(host.profile as AvalonCompanyProfile);
    await userEvent.click(page.getByRole("button", { name: "Remove" }));
    const ask = page.getByRole("alertdialog", { name: "Remove the logo?" });
    await userEvent.click(ask.getByRole("button", { name: "Remove logo" }));
    await vi.waitFor(() => expect(host.saved).toEqual([{ orgId, rev: 3, logo: null }]));
  });
});
