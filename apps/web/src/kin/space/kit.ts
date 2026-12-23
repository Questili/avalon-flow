import type {
  KinSpaceField,
  KinSpaceList,
  KinSpaceRow,
  KinSpaceValue,
  KinSpaceValues,
  KinSpaceView,
} from "@t3tools/contracts";
import type { useMessages } from "gt-react";

/** What every shape is given: how values read, and how a record opens or changes. */
export interface Kit {
  readonly view: KinSpaceView;
  readonly currency?: string | undefined;
  readonly mayChange?: boolean;
  readonly m: ReturnType<typeof useMessages>;
  readonly text: (
    field: KinSpaceField | undefined,
    value: KinSpaceValue | undefined,
  ) => string | null;
  readonly now: number;
  readonly edit: (list: KinSpaceList, row: KinSpaceRow, values: KinSpaceValues) => Promise<boolean>;
  readonly openKey: string | null;
}

export type FieldKit = Pick<Kit, "view" | "now" | "m" | "text" | "edit" | "currency" | "mayChange">;
