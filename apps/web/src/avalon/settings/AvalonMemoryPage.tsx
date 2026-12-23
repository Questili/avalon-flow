import { useLocation } from "@tanstack/react-router";

import { AvalonMemoryView } from "../AvalonMemoryView";
import { avalonSettingsFindIn } from "../avalonSettingsAddress";
import type { AvalonSettingsTarget } from "./avalonSettingsTarget";

/** Memory, filtered to what a search result named. */
export function AvalonMemoryPage(props: AvalonSettingsTarget) {
  const find = useLocation({ select: (location) => avalonSettingsFindIn(location.searchStr) });
  return <AvalonMemoryView key={`${props.orgId}\u0000${find}`} {...props} find={find} />;
}
