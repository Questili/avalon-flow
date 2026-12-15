import {
  kinLinkHostsShown,
  type KinOutsideMediaPlace,
} from "@t3tools/client-runtime/kin/kinOutsideMedia";
import { use, type ComponentProps } from "react";

import ChatMarkdown from "../components/ChatMarkdown";
import { KinOutsideMediaPlaceContext } from "./KinOutsideMedia";

/**
 * ChatMarkdown for text Avalon Flow's people and agents write. Outside pictures, video, audio and
 * site icons load through our own server, and only in a message: `outsideMedia` says whose
 * decisions apply, else the place around it does; anywhere else they show as links. A message's
 * link names its real host where its site waits for a tap.
 */
export function KinMarkdown({
  outsideMedia,
  ...props
}: ComponentProps<typeof ChatMarkdown> & { readonly outsideMedia?: KinOutsideMediaPlace }) {
  const around = use(KinOutsideMediaPlaceContext);
  const place = outsideMedia ?? around.place;
  return (
    <KinOutsideMediaPlaceContext
      value={{
        place,
        environmentId: props.environmentId ?? around.environmentId,
      }}
    >
      <ChatMarkdown {...props} text={kinLinkHostsShown(props.text, place)} />
    </KinOutsideMediaPlaceContext>
  );
}
