import type { ComponentProps } from "react";

import ChatMarkdown from "../components/ChatMarkdown";
import { KinRemoteImagesBlocked } from "./KinBlockedImage";

/** ChatMarkdown for text Avalon Flow's people and agents write: it loads no outside image. */
export function KinMarkdown(props: ComponentProps<typeof ChatMarkdown>) {
  return (
    <KinRemoteImagesBlocked value>
      <ChatMarkdown {...props} />
    </KinRemoteImagesBlocked>
  );
}
