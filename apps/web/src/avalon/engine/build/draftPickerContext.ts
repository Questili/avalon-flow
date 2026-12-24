import { createContext } from "react";

export interface DraftPickerScope {
  readonly draftId: string;
  readonly rev: number;
  readonly role?: string | undefined;
  readonly version: number;
}

/** When present, `RecordPicker` reads link choices from the draft's sample sandbox instead of live records. */
export const DraftPickerContext = createContext<DraftPickerScope | null>(null);
