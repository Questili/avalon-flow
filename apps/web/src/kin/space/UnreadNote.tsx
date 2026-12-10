import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import type { KinSpaceList } from "@t3tools/contracts";

import { useKinSectionOn } from "../useKinShell";
import type { Kit } from "./kit";

/** Why a part reading a list the reader doesn't get stays empty: Deals off, or not theirs. */
export function useUnreadWords(kit: Kit, list: KinSpaceList) {
  const dealsOn = useKinSectionOn(kit.target.environmentId, "deals");
  return kit.m(list === "deals" && !dealsOn ? KIN_SPACE_COPY.dealsOff : KIN_SPACE_COPY.notYours);
}
