import { kinImageText } from "@t3tools/client-runtime/kin/kinChatFeed";
import type { MarkdownImageSource } from "@t3tools/client-runtime/markdown-images";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import {
  kinLoadsFromOutside,
  kinResolvedAddress,
  kinUserInfo,
} from "@t3tools/shared/kinOutsideAddress";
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
 * Whether ChatMarkdown would fetch this image from outside the app, read as the browser reads the
 * address. An attachment, a workspace file, inline `data:`/`blob:` bytes and source-control media
 * the host fetches are the app's own.
 */
export function kinLoadsOutside(source: MarkdownImageSource, viaHost: boolean): boolean {
  if (source._tag !== "Direct" || !kinLoadsFromOutside(source.uri, kinPage())) return false;
  return !(viaHost && sourceControlClients.mediaUrl(resolveProtocolRelativeMediaUrl(source.uri)));
}

function kinPage() {
  return globalThis.location?.href ?? null;
}

/**
 * A blocked image: its alt text as a link to the address, and the whole address with its host in
 * bold, so a person sees where it would load from (and what it carries) before opening it.
 */
export function KinBlockedImage(props: { readonly alt: string; readonly src: string }) {
  const label = kinImageText({ alt: props.alt });
  const url = kinResolvedAddress(props.src, kinPage());
  const web = url !== null && (url.protocol === "https:" || url.protocol === "http:") ? url : null;
  return (
    <span className="inline-flex max-w-full flex-wrap items-baseline gap-x-1.5">
      {use(MarkdownLinkContext) || web === null ? (
        <span>{label}</span>
      ) : (
        <a href={web.href} target="_blank" rel="noopener noreferrer">
          {label}
        </a>
      )}
      {web === null ? null : (
        <span className="min-w-0 break-all text-muted-foreground text-xs">
          {`${web.protocol}//${kinUserInfo(web)}`}
          <strong className="font-semibold text-foreground">{web.host}</strong>
          {`${web.pathname}${web.search}${web.hash}`}
        </span>
      )}
    </span>
  );
}

/** Whether a picture, video or icon at this address waits for a person: on, and from outside. */
export function useKinBlocksAddress(address: string): boolean {
  return use(KinRemoteImagesBlocked) && kinLoadsFromOutside(address, kinPage());
}
