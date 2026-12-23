import { createContext, use, type ReactNode } from "react";
import type { AppBarMenu, AppBarMenuItem } from "../../../components/ui/AppBar.types";
import type { avalonSpacePageControls } from "@t3tools/client-runtime/avalon/avalonSpaceBlocks";
import type {
  AvalonSpaceList,
  AvalonRecordKey,
  AvalonSpaceOp,
  AvalonWorkPrincipal,
} from "@t3tools/contracts";
import type { useMessages } from "gt-react-native";
import type { AvalonSpaceDisplay } from "@t3tools/client-runtime/avalon/avalonSpaceDisplay";
import type { useAvalonSpacePageViews } from "@t3tools/client-runtime/avalon/react/avalonSpaceFocus";
import type { useAvalonSpaceSend } from "./useAvalonSpaces";
import type { AvalonWorkTarget } from "./useAvalonWork";

export {
  summaryOf,
  summarySumText,
  reads,
  groupName,
  sumText,
  fieldsOf,
  avalonSpaceOwnerOf,
  avalonSpaceOwnerParam,
} from "@t3tools/client-runtime/avalon/avalonSpaceDisplay";

/** Only the matching record may omit its body heading when the bar already names it. */
export const AvalonSpaceHeading = createContext<{
  readonly key: AvalonRecordKey;
  readonly title: string;
} | null>(null);
export function useAvalonSpaceHeading(key: string) {
  const heading = use(AvalonSpaceHeading);
  return heading?.key === key ? heading.title : null;
}

export interface AvalonSpaceKit extends AvalonSpaceDisplay {
  readonly target: AvalonWorkTarget;
  readonly m: ReturnType<typeof useMessages>;
  readonly now: number;
  readonly param: string | undefined;
  readonly settling: boolean;
  readonly link?: (list: AvalonSpaceList, key: AvalonRecordKey) => (() => void) | undefined;
  readonly currency?: string | undefined;
  readonly mayChange?: boolean;
  readonly reshape: (op: AvalonSpaceOp | null) => void;
  readonly send: ReturnType<typeof useAvalonSpaceSend>;
  readonly openPage?: string | undefined;
  readonly openKey: AvalonRecordKey | null;
  readonly open: (page: string, key: AvalonRecordKey) => void;
  readonly owner: AvalonWorkPrincipal | null;
  readonly narrowTo: (owner: AvalonWorkPrincipal | null) => void;
  /** The reader's view of each list on the page, picked from the bar's menu. */
  readonly views?: ReturnType<typeof useAvalonSpacePageViews>;
  readonly canReadWork?: boolean;
  readonly removalInBar?: AvalonSpaceList | undefined;
  readonly clientTools?: {
    readonly fields: ReactNode;
    readonly showsOwner: boolean;
    readonly adds: readonly AppBarMenu[];
    readonly more: readonly AppBarMenuItem[];
  };
  readonly pageControls?: ReturnType<typeof avalonSpacePageControls>;
}

export { avalonSpaceMoneyParts } from "@t3tools/client-runtime/avalon/avalonSpaceBlocks";
