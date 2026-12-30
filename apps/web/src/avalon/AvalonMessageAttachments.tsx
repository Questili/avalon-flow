import {
  avalonAttachmentDisplayUrl,
  avalonLocalImageUrls,
} from "@t3tools/client-runtime/avalon/avalonAttachments";
import type { AvalonAttachment, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useEffect, useState, useSyncExternalStore } from "react";

import { useAssetUrls } from "../assets/assetUrls";
import { openExpandedImagePreview } from "../components/chat/ExpandedImageDialog";
import { GuestMessageAttachments } from "../components/chat/GuestMessageAttachments";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { cn } from "../lib/utils";
import type { ChatFileAttachment } from "../types";
import { openAvalonFilePreview } from "./AvalonFilePreview";
import { avalonLocalPreviews } from "./avalonOutbox";

const NO_RESOURCES: ReadonlyArray<never> = [];

/**
 * An Avalon message's files, drawn as a thread message's are. The bytes load from signed asset URLs
 * the host mints per viewer; the message itself carries only names, types and sizes.
 */
export function AvalonMessageAttachments(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId | string;
  readonly attachments: ReadonlyArray<AvalonAttachment>;
  /** Where image previews open; the chat mounts the dialog host under the same key. */
  readonly previewKey: string;
  /** The viewer's own message: its images show this tab's copies until the host's have loaded. */
  readonly clientMessageId?: string | undefined;
  /** Not posted yet: the host serves no upload before its message claims it, so none is asked. */
  readonly unposted?: boolean;
  /** The viewer's own message, which sits right; everyone else's files line up on the left. */
  readonly own?: boolean;
}) {
  const { attachments, clientMessageId } = props;
  const local = avalonLocalImageUrls(
    attachments,
    useSyncExternalStore(avalonLocalPreviews.subscribe, () =>
      avalonLocalPreviews.get(clientMessageId),
    ),
  );
  const urls = useAssetUrls(
    props.environmentId,
    props.unposted === true
      ? NO_RESOURCES
      : attachments.map((attachment) => ({
          _tag: "attachment" as const,
          attachmentId: attachment.id,
          fileName: attachment.name,
          mimeType: attachment.mimeType,
        })),
  );
  const hostUrlById = new Map(
    props.unposted === true
      ? []
      : attachments.map((attachment, index) => [attachment.id, urls[index] ?? undefined]),
  );
  const [failedTiles, setFailedTiles] = useState<ReadonlyMap<string, string>>(new Map());
  const hostImage = (attachment: Pick<AvalonAttachment, "id" | "mimeType">) => {
    const original = hostUrlById.get(attachment.id);
    return original === undefined
      ? undefined
      : avalonAttachmentDisplayUrl(
          original,
          attachment.mimeType,
          "tile",
          failedTiles.get(attachment.id),
        );
  };
  const handoff = attachments.flatMap((attachment) => {
    if (!local.has(attachment.id)) return [];
    return [
      { id: attachment.id, original: hostUrlById.get(attachment.id), tile: hostImage(attachment) },
    ];
  });
  const preloadKey =
    handoff.length > 0 && handoff.every(({ original }) => original !== undefined)
      ? JSON.stringify(handoff)
      : undefined;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- preloads the host's copies before releasing the outbox's local URLs
  useEffect(() => {
    if (preloadKey === undefined || clientMessageId === undefined) return;
    const rows = JSON.parse(preloadKey) as Array<{ id: string; tile: string; original: string }>;
    let active = true;
    const loaders = new Set<HTMLImageElement>();
    const decode = (src: string) => {
      const image = new Image();
      loaders.add(image);
      image.src = src;
      return image.decode();
    };
    void Promise.all(
      rows.map(async ({ id, tile, original }) => {
        try {
          await decode(tile);
          return null;
        } catch (error) {
          if (!active || tile === original) throw error;
          await decode(original);
          return [id, original] as const;
        }
      }),
    ).then(
      (fallbacks) => {
        if (!active) return;
        const failed = fallbacks.filter((entry) => entry !== null);
        if (failed.length > 0) setFailedTiles((held) => new Map([...held, ...failed]));
        avalonLocalPreviews.forget(clientMessageId);
      },
      () => {
        // Keep the local copy when the host's original could not load either.
      },
    );
    return () => {
      active = false;
      for (const image of loaders) image.removeAttribute("src");
    };
  }, [preloadKey, clientMessageId]);
  const openImage = (id: string) => {
    const images = attachments.flatMap((attachment) => {
      // The dialog outlives the handoff that frees local copies, so it takes the host's when minted.
      const src =
        attachment.type === "image"
          ? (hostUrlById.get(attachment.id) ?? local.get(attachment.id))
          : undefined;
      return src === undefined
        ? []
        : [{ id: attachment.id, src, name: attachment.name, mimeType: attachment.mimeType }];
    });
    const index = images.findIndex((image) => image.id === id);
    if (index < 0) return;
    openExpandedImagePreview(props.previewKey, {
      images: images.map(({ id: _id, ...image }) => image),
      index,
    });
  };
  const draw = (shown: ReadonlyArray<AvalonAttachment>) => (
    <GuestMessageAttachments
      attachments={shown}
      imageUrl={(attachment) => local.get(attachment.id) ?? hostImage(attachment)}
      onOpenImage={(attachment) => openImage(attachment.id)}
      {...(props.unposted === true
        ? {}
        : {
            onOpenFile: (file: ChatFileAttachment) =>
              openAvalonFilePreview({
                environmentId: props.environmentId,
                orgId: props.orgId,
                attachmentId: file.id,
                name: file.name,
                mimeType: file.mimeType,
                sizeBytes: file.sizeBytes,
              }),
          })}
    />
  );
  const images = attachments.filter((attachment) => attachment.type !== "file");
  // T3's strip aligns rows of different widths to the right edge, as a sent message's. One strip
  // per file lets everyone else's rows share the left edge, and a long name truncate in the column
  // with the whole name in a tooltip.
  return (
    <div
      className={cn("flex flex-col gap-2", props.own === true ? "items-end" : "items-start")}
      onErrorCapture={(event) => {
        if (!(event.target instanceof HTMLImageElement)) return;
        const { src } = event.target;
        for (const attachment of attachments) {
          if (local.has(attachment.id) || hostImage(attachment) !== src) continue;
          const original = hostUrlById.get(attachment.id);
          if (original !== undefined && original !== src)
            setFailedTiles((held) => new Map(held).set(attachment.id, original));
          return;
        }
      }}
    >
      {images.length > 0 ? draw(images) : null}
      {attachments.map((file) =>
        file.type !== "file" ? null : (
          <SharedTooltipTrigger
            key={file.id}
            label={file.name}
            render={<div className="max-w-full [&>div>*]:max-w-full" />}
          >
            {draw([file])}
          </SharedTooltipTrigger>
        ),
      )}
    </div>
  );
}
