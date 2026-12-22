import { AVALON_WAITING_TITLE } from "@t3tools/client-runtime/avalon/avalonInboxModel";
import type { AvalonWaitingBannerView } from "@t3tools/client-runtime/avalon/avalonScreenState";

import { AvalonListBanner } from "./AvalonListBanner";

/** What waits on the viewer, as the list's first row. Not rendered when nothing waits. */
export function AvalonWaitingBanner(props: {
  readonly view: AvalonWaitingBannerView;
  readonly onPress: () => void;
}) {
  return (
    <AvalonListBanner
      title={AVALON_WAITING_TITLE}
      summary={props.view.summary}
      symbol="exclamationmark.shield"
      tone="warning"
      accessibilityLabel={props.view.accessibilityLabel}
      accessibilityHint="Opens Waiting on you"
      onPress={props.onPress}
    />
  );
}
