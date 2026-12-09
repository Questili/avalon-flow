import type { KinOutsideMediaPlace } from "@t3tools/client-runtime/kin/kinOutsideMedia";
import { use, type ComponentProps } from "react";

import ChatMarkdown from "../components/ChatMarkdown";
import { KinOutsideMediaPlaceContext } from "./KinOutsideMedia";

/**
 * ChatMarkdown for text Avalon Flow's people and agents write. Outside pictures, video, audio and
 * site icons load through our own server; `outsideMedia` says whose decisions apply (a message's,
 * a mail's), else the place around it does, and anything else is signed as it is shown.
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
