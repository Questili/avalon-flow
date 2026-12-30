import type {
  AvalonSpaceField,
  AvalonSpaceView,
  AvalonSpaceValue,
} from "@t3tools/contracts/avalonSpace";
import { AVALON_SPACE_COPY } from "./avalonSpace.ts";

export interface AvalonSpaceDisplay {
  readonly view: AvalonSpaceView;
  readonly text: (
    field: AvalonSpaceField | undefined,
    value: AvalonSpaceValue | undefined,
  ) => string | null;
  readonly amount: (amount: number, currency: string | null) => string;
  readonly m: (copy: typeof AVALON_SPACE_COPY.none) => string;
}

/** One way to name a group: a choice's name, a person's, or none. */
export const groupName = (
  kit: Pick<AvalonSpaceDisplay, "text" | "m">,
  field: AvalonSpaceField | undefined,
  value: string | null,
) => kit.text(field, value) ?? kit.m(AVALON_SPACE_COPY.none);
