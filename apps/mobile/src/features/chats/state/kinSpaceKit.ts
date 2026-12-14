import { createContext, use, type ReactNode } from "react";
import type { AppBarMenu, AppBarMenuItem } from "../../../components/ui/AppBar.types";
import type { kinSpacePageControls } from "@t3tools/client-runtime/kin/kinSpaceBlocks";
import {
  KIN_SPACE_MONEY_OWNER_PARTS,
  KIN_SPACE_SLOT_PART,
  kinSpaceIsNativeSlot,
  type KinSpaceBlock,
  type KinSpaceList,
  type KinRecordKey,
  type KinSpaceOp,
  type KinWorkPrincipal,
} from "@t3tools/contracts";
import type { KinMoneyBlock } from "@t3tools/client-runtime/kin/kinMoney";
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

/** Only visible, authorized slots subscribe to Money. A null part is its actions, not a figure. */
export function kinSpaceMoneyParts(
  parts: readonly KinSpaceBlock[],
  ownerLevel: boolean | undefined,
) {
  const slots = new Map<string, KinMoneyBlock | null>();
  for (const block of parts) {
    if (block.type !== "slot" || block.hidden || !kinSpaceIsNativeSlot(block.slot)) continue;
    const part =
      block.slot === "bankAlerts" || block.slot === "bankStatement"
        ? "bank"
        : KIN_SPACE_SLOT_PART[block.slot];
    if (part === "tasks" || part === "projects" || part === "clients") continue;
    if (ownerLevel === false && KIN_SPACE_MONEY_OWNER_PARTS.some((id) => id === part)) continue;
    slots.set(block.id, part);
  }
  return slots;
}
