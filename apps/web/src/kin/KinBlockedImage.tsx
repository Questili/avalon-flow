import { kinImageText } from "@t3tools/client-runtime/kin/kinChatFeed";
import { createContext, use } from "react";

import { MarkdownLinkContext } from "../components/chat/ChatMarkdownMedia";

/**
 * Inside it, ChatMarkdown requests no image except one `imageAttachment` names, and no link
 * favicon: text people and agents write can't make the app fetch an outside address on view.
 */
export const KinRemoteImagesBlocked = createContext(false);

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
