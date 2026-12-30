import type {
  AvalonSpaceField,
  AvalonSpaceList,
  AvalonSpaceRow,
  AvalonSpaceValue,
  AvalonSpaceValues,
  AvalonSpaceView,
} from "@t3tools/contracts/avalonSpace";
import type { useMessages } from "gt-react";

/** What every shape is given: how values read, and how a record opens or changes. */
export interface Kit {
  readonly view: AvalonSpaceView;
  readonly currency?: string | undefined;
  /** False while nothing can be saved; what is being typed stays. */
  readonly mayChange?: boolean;
  readonly m: ReturnType<typeof useMessages>;
  readonly text: (
    field: AvalonSpaceField | undefined,
    value: AvalonSpaceValue | undefined,
  ) => string | null;
  readonly now: number;
  readonly edit: (
    list: AvalonSpaceList,
    row: AvalonSpaceRow,
    values: AvalonSpaceValues,
  ) => Promise<boolean>;
  readonly openKey: string | null;
}

export type FieldKit = Pick<Kit, "view" | "now" | "m" | "text" | "edit" | "currency" | "mayChange">;
