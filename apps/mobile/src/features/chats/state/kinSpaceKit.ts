import type { KinRecordKey, KinSpaceOp, KinWorkPrincipal } from "@t3tools/contracts";
import type { useMessages } from "gt-react-native";
import type { KinSpaceDisplay } from "@t3tools/client-runtime/kin/kinSpaceDisplay";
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

export interface KinSpaceKit extends KinSpaceDisplay {
  readonly target: KinWorkTarget;
  readonly m: ReturnType<typeof useMessages>;
  readonly now: number;
  readonly param: string | undefined;
  readonly settling: boolean;
  readonly reshape: (op: KinSpaceOp | null) => void;
  readonly send: ReturnType<typeof useKinSpaceSend>;
  readonly openKey: KinRecordKey | null;
  readonly open: (page: string, key: KinRecordKey) => void;
  readonly owner: KinWorkPrincipal | null;
  readonly narrowTo: (owner: KinWorkPrincipal | null) => void;
}
