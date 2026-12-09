import type { KinOutsideMediaPlace } from "@t3tools/client-runtime/kin/kinOutsideMedia";
import { use, type ComponentProps } from "react";

import ChatMarkdown from "../components/ChatMarkdown";
import { KinOutsideMediaPlaceContext } from "./KinOutsideMedia";

/**
 * ChatMarkdown for text Avalon Flow's people and agents write. Outside pictures, video, audio and
 * site icons load through our own server, and only in a message: `outsideMedia` says whose
 * decisions apply, else the place around it does; anywhere else they show as links.
 */
export function KinMarkdown({
  outsideMedia,
  ...props
}: ComponentProps<typeof ChatMarkdown> & { readonly outsideMedia?: KinOutsideMediaPlace }) {
  const around = use(KinOutsideMediaPlaceContext);
  return (
    <KinOutsideMediaPlaceContext
      value={{
        place: outsideMedia ?? around.place,
        environmentId: props.environmentId ?? around.environmentId,
      }}
    >
      <ChatMarkdown {...props} />
    </KinOutsideMediaPlaceContext>
  );
}
