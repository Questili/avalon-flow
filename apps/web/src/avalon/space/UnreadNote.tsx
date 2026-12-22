import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import type { AvalonSpaceList } from "@t3tools/contracts";

import { useAvalonSectionOn } from "../useAvalonShell";
import type { Kit } from "./kit";

/** Why a part reading a list the reader doesn't get stays empty: Deals off, or not theirs. */
export function useUnreadWords(kit: Kit, list: AvalonSpaceList) {
  const dealsOn = useAvalonSectionOn(kit.target.environmentId, "deals");
  return kit.m(
    list === "deals" && !dealsOn ? AVALON_SPACE_COPY.dealsOff : AVALON_SPACE_COPY.notYours,
  );
}
