import { kinImageText } from "@t3tools/client-runtime/kin/kinChatFeed";
import type { MarkdownImageSource } from "@t3tools/client-runtime/markdown-images";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { createContext, use } from "react";

import { MarkdownLinkContext } from "../components/chat/ChatMarkdownMedia";
import { resolveProtocolRelativeMediaUrl } from "../components/media/mediaContent";

/**
 * On by default, so every ChatMarkdown (threads, plans, file and PR previews, guest pages) loads
 * no picture from an outside address and no link favicon until a person opens it: text an agent
 * writes can't make the app fetch an address that carries what it read.
 */
export const KinRemoteImagesBlocked = createContext(true);

/**
 * Whether ChatMarkdown would fetch this image from an outside address. An attachment, a workspace
 * file, inline `data:`/`blob:` bytes and source-control media the host fetches are the app's own.
 */
export function kinLoadsOutside(source: MarkdownImageSource, viaHost: boolean): boolean {
  if (source._tag !== "Direct" || !/^(?:https?:)?\/\//i.test(source.uri)) return false;
  return !(viaHost && sourceControlClients.mediaUrl(resolveProtocolRelativeMediaUrl(source.uri)));
}

/**
 * A blocked image: its alt text as a link to the address, so the picture loads only when a
 * person opens it. Inside a link, or for an address that isn't a web page, it stays words.
 */
export function KinBlockedImage(props: { readonly alt: string; readonly src: string }) {
  const label = kinImageText({ alt: props.alt });
  return use(MarkdownLinkContext) || !/^https?:\/\//i.test(props.src) ? (
    <span>{label}</span>
  ) : (
    <a href={props.src} target="_blank" rel="noopener noreferrer">
      {label}
    </a>
  );
}
