import { PROVIDER_SEND_TURN_MAX_IMAGE_BYTES } from "@t3tools/contracts/chatAttachment";
import { describe, expect, it } from "vite-plus/test";

import type { DraftComposerAttachment } from "../../../lib/composerImages";
import { avalonLocalAttachment, type AvalonLocalAttachmentSteps } from "./avalonLocalAttachment";

const MB = 1024 * 1024;
const LIMIT = 50 * MB;
const limits = (maxBytes: number) => ({ maxBytes, failed: "Couldn't read it" });

/** The device's steps, recorded: the copy says what it weighs, the fit always shrinks. */
function phone(copiedBytes: number) {
  const steps: Array<string> = [];
  return {
    steps,
    io: {
      copy: async (input: {
        readonly name: string;
        readonly mimeType: string;
        readonly maxBytes: number;
        readonly sizeBytes: number | null;
      }) => {
        steps.push(`copy ≤${input.maxBytes}`);
        return {
          id: "copy",
          type: "file" as const,
          name: input.name,
          mimeType: input.mimeType,
          sizeBytes: copiedBytes,
          fileUri: "file:///documents/copy",
        };
      },
      fit: async () => {
        steps.push("fit");
        return { uri: "file:///cache/fitted.jpg", sizeBytes: 200_000 };
      },
      persist: async () => {
        steps.push("persist");
        return "file:///documents/fitted.jpg";
      },
      remove: async (uri: string) => {
        steps.push(`remove ${uri}`);
      },
      own: async (input: {
        readonly fileUri: string;
        readonly name: string;
        readonly mimeType: string;
      }) => {
        steps.push("own");
        return {
          ...input,
          id: "photo",
          type: "image" as const,
          sizeBytes: 200_000,
          previewUri: input.fileUri,
        } satisfies DraftComposerAttachment;
      },
    } as unknown as AvalonLocalAttachmentSteps,
  };
}

describe("a file on this phone becomes a chat's copy as the chat's own picker makes it", () => {
  it("keeps an SVG as a file", async () => {
    const device = phone(4_000);
    const attachment = await avalonLocalAttachment(
      {
        file: {
          uri: "file:///in/logo.svg",
          name: "logo.svg",
          mimeType: "image/svg+xml",
          sizeBytes: 4_000,
        },
        ...limits(LIMIT),
      },
      device.io,
    );
    expect(attachment.type).toBe("file");
    expect(device.steps).toEqual([`copy ≤${LIMIT}`]);
  });

  it("keeps a 20 MB photo as a file instead of reading it in to shrink it", async () => {
    const device = phone(20 * MB);
    const attachment = await avalonLocalAttachment(
      {
        file: {
          uri: "file:///in/site.jpg",
          name: "site.jpg",
          mimeType: "image/jpeg",
          sizeBytes: 20 * MB,
        },
        ...limits(LIMIT),
      },
      device.io,
    );
    expect(attachment.type).toBe("file");
    expect(device.steps).toEqual([`copy ≤${LIMIT}`]);
  });

  it("fits a small photo at the chat's edge, from the bounded copy", async () => {
    const device = phone(3 * MB);
    const attachment = await avalonLocalAttachment(
      {
        file: {
          uri: "file:///in/receipt.jpg",
          name: "receipt.jpg",
          mimeType: "image/jpeg",
          sizeBytes: null,
        },
        ...limits(LIMIT),
      },
      device.io,
    );
    expect(attachment.type).toBe("image");
    expect(device.steps).toEqual([
      `copy ≤${Math.max(LIMIT, PROVIDER_SEND_TURN_MAX_IMAGE_BYTES)}`,
      "fit",
      "persist",
      "remove file:///documents/copy",
      "own",
    ]);
  });

  it("refuses a file over the limit from its known size, before anything is read", async () => {
    const device = phone(11 * MB);
    await expect(
      avalonLocalAttachment(
        {
          file: {
            uri: "file:///in/scan.pdf",
            name: "scan.pdf",
            mimeType: "application/pdf",
            sizeBytes: 11 * MB,
          },
          ...limits(10 * MB),
        },
        device.io,
      ),
    ).rejects.toThrow(/scan\.pdf/);
    expect(device.steps).toEqual([]);
  });
});
