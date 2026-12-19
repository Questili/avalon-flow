import { createContext, use, type ReactNode } from "react";
import type { AppBarMenu, AppBarMenuItem } from "../../../components/ui/AppBar.types";
import type { kinSpacePageControls } from "@t3tools/client-runtime/kin/kinSpaceBlocks";
import type { KinSpaceList, KinRecordKey, KinSpaceOp, KinWorkPrincipal } from "@t3tools/contracts";
import type { useMessages } from "gt-react-native";
import type { KinSpaceDisplay } from "@t3tools/client-runtime/kin/kinSpaceDisplay";
import type { useKinSpacePageViews } from "@t3tools/client-runtime/kin/react/kinSpaceFocus";
import type { useKinSpaceSend } from "./useKinSpaces";
import type { KinWorkTarget } from "./useKinWork";

export {
  summaryOf,
  summarySumText,
  reads,
  groupName,
  sumText,
  fieldsOf,
  kinSpaceOwnerOf,
  kinSpaceOwnerParam,
} from "@t3tools/client-runtime/kin/kinSpaceDisplay";

/** Only the matching record may omit its body heading when the bar already names it. */
export const KinSpaceHeading = createContext<{
  readonly key: KinRecordKey;
  readonly title: string;
} | null>(null);
export function useKinSpaceHeading(key: string) {
  const heading = use(KinSpaceHeading);
  return heading?.key === key ? heading.title : null;
}

export interface KinSpaceKit extends KinSpaceDisplay {
  readonly target: KinWorkTarget;
  readonly m: ReturnType<typeof useMessages>;
  readonly now: number;
  readonly param: string | undefined;
  readonly settling: boolean;
  readonly link?: (list: KinSpaceList, key: KinRecordKey) => (() => void) | undefined;
  readonly currency?: string | undefined;
  readonly mayChange?: boolean;
  readonly reshape: (op: KinSpaceOp | null) => void;
  readonly send: ReturnType<typeof useKinSpaceSend>;
  readonly openPage?: string | undefined;
  readonly openKey: KinRecordKey | null;
  readonly open: (page: string, key: KinRecordKey) => void;
  readonly owner: KinWorkPrincipal | null;
  readonly narrowTo: (owner: KinWorkPrincipal | null) => void;
  /** The reader's view of each list on the page, picked from the bar's menu. */
  readonly views?: ReturnType<typeof useKinSpacePageViews>;
  readonly canReadWork?: boolean;
  readonly removalInBar?: KinSpaceList | undefined;
  readonly clientTools?: {
    readonly fields: ReactNode;
    readonly showsOwner: boolean;
    readonly adds: readonly AppBarMenu[];
    readonly more: readonly AppBarMenuItem[];
  };
  readonly pageControls?: ReturnType<typeof kinSpacePageControls>;
}

export { kinSpaceMoneyParts } from "@t3tools/client-runtime/kin/kinSpaceBlocks";
