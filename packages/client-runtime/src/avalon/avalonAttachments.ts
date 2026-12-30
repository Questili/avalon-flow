import {
  AVALON_ATTACHMENT_TILE_EDGE,
  AVALON_ATTACHMENT_TILE_QUERY,
  type AvalonAttachment,
} from "@t3tools/contracts/avalonChat";

/** The smaller rendition of an already signed host URL. The expanded preview uses the original. */
export function avalonAttachmentTileUrl(signedUrl: string): string {
  const url = new URL(signedUrl);
  url.searchParams.set(AVALON_ATTACHMENT_TILE_QUERY, String(AVALON_ATTACHMENT_TILE_EDGE));
  return url.href;
}

/** Only JPEG and PNG tiles use the small rendition. Previews always keep the signed original. */
export function avalonAttachmentDisplayUrl(
  signedUrl: string,
  mimeType: string,
  intent: "tile" | "original",
  failedTileFor?: string | null,
): string {
  const mime = mimeType.split(";", 1)[0]?.trim().toLowerCase();
  return intent === "tile" &&
    failedTileFor !== signedUrl &&
    (mime === "image/jpeg" || mime === "image/png")
    ? avalonAttachmentTileUrl(signedUrl)
    : signedUrl;
}

/** What stands in for a message's files where only a line fits: the list, a label, a reader. */
export function avalonAttachmentSummary(attachments: ReadonlyArray<AvalonAttachment>): string {
  const [first] = attachments;
  if (first === undefined) return "";
  const photos = attachments.every((attachment) => attachment.type === "image");
  if (attachments.length > 1) return `${attachments.length} ${photos ? "photos" : "attachments"}`;
  return photos ? "Photo" : first.name;
}

/** A message's words, or a word for its files when it has none. */
export function avalonMessageSummary(message: {
  readonly body: string;
  readonly attachments?: ReadonlyArray<AvalonAttachment> | undefined;
}): string {
  return message.body.trim() === ""
    ? avalonAttachmentSummary(message.attachments ?? [])
    : message.body;
}

/**
 * This device's copies of the images in messages it sent, by `clientMessageId`. The host serves
 * an upload only once the message that claims it is posted, so a sending message shows these,
 * and a posted one keeps them until the host's copy has loaded. `release` frees one copy.
 */
export function createAvalonLocalPreviews(release: (url: string) => void) {
  const byMessage = new Map<string, ReadonlyArray<string>>();
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const forget = (clientMessageId: string) => {
    const urls = byMessage.get(clientMessageId);
    if (urls === undefined) return;
    byMessage.delete(clientMessageId);
    for (const url of urls) release(url);
    notify();
  };
  return {
    remember: (clientMessageId: string, urls: ReadonlyArray<string>) => {
      if (urls.length === 0) return;
      const previous = byMessage.get(clientMessageId);
      byMessage.set(clientMessageId, urls);
      for (const url of previous ?? []) if (!urls.includes(url)) release(url);
      notify();
    },
    get: (clientMessageId: string | null | undefined) =>
      clientMessageId == null ? undefined : byMessage.get(clientMessageId),
    forget,
    /** A session ended: every local copy goes, whichever host's message it showed. */
    clear: () => {
      if (byMessage.size === 0) return;
      for (const urls of byMessage.values()) for (const url of urls) release(url);
      byMessage.clear();
      notify();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** Each image's local copy by attachment id: the message's n-th image takes the n-th copy. */
export function avalonLocalImageUrls(
  attachments: ReadonlyArray<AvalonAttachment>,
  previews: ReadonlyArray<string> | undefined,
): ReadonlyMap<string, string> {
  const urls = new Map<string, string>();
  if (previews === undefined) return urls;
  let index = 0;
  for (const attachment of attachments) {
    if (attachment.type !== "image") continue;
    const url = previews[index++];
    if (url !== undefined) urls.set(attachment.id, url);
  }
  return urls;
}
