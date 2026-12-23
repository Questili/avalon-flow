import {
  type AvalonSpaceList,
  type AvalonSpaceField,
  type AvalonSpaceView,
  type AvalonSpaceValue,
} from "@t3tools/contracts";
import { AVALON_SPACE_COPY, avalonSpaceListView } from "./avalonSpace.ts";

export { avalonWorkPrincipalKey as avalonSpaceOwnerParam } from "./avalonWork.ts";

export interface AvalonSpaceDisplay {
  readonly view: AvalonSpaceView;
  readonly text: (
    field: AvalonSpaceField | undefined,
    value: AvalonSpaceValue | undefined,
  ) => string | null;
  readonly amount: (amount: number, currency: string | null) => string;
  readonly m: (copy: typeof AVALON_SPACE_COPY.none) => string;
}

/** Whether this reader is sent the list at all. */
export const reads = (kit: AvalonSpaceDisplay, list: AvalonSpaceList) =>
  kit.view.lists.some((one) => one.list === list);

/** One way to name a group: a choice's name, a person's, or none. */
export const groupName = (
  kit: Pick<AvalonSpaceDisplay, "text" | "m">,
  field: AvalonSpaceField | undefined,
  value: string | null,
) => kit.text(field, value) ?? kit.m(AVALON_SPACE_COPY.none);

export const fieldsOf = (kit: AvalonSpaceDisplay, list: AvalonSpaceList) =>
  avalonSpaceListView(kit.view, list).fields;
