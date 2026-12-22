import {
  avalonLinkHostsShown,
  type AvalonOutsideMediaPlace,
} from "@t3tools/client-runtime/avalon/avalonOutsideMedia";
import { use, type ComponentProps } from "react";

import ChatMarkdown from "../components/ChatMarkdown";
import { AvalonOutsideMediaPlaceContext } from "./AvalonOutsideMedia";

/**
 * ChatMarkdown for text Avalon Flow's people and agents write. Outside pictures, video, audio and
 * site icons load through our own server, and only in a message: `outsideMedia` says whose
 * decisions apply, else the place around it does; anywhere else they show as links. A message's
 * link names its real host where its site waits for a tap.
 */
export function AvalonMarkdown({
  outsideMedia,
  ...props
}: ComponentProps<typeof ChatMarkdown> & { readonly outsideMedia?: AvalonOutsideMediaPlace }) {
  const around = use(AvalonOutsideMediaPlaceContext);
  const place = outsideMedia ?? around.place;
  return (
    <AvalonOutsideMediaPlaceContext
      value={{
        place,
        environmentId: props.environmentId ?? around.environmentId,
      }}
    >
      <ChatMarkdown {...props} text={avalonLinkHostsShown(props.text, place)} />
    </AvalonOutsideMediaPlaceContext>
  );
}
