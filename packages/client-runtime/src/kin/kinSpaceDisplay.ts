import {
  type KinSpaceList,
  type KinSpaceField,
  type KinSpaceView,
  type KinSpaceValue,
} from "@t3tools/contracts";
import { KIN_SPACE_COPY, kinSpaceListView } from "./kinSpace.ts";

export { kinWorkPrincipalKey as kinSpaceOwnerParam } from "./kinWork.ts";

export interface KinSpaceDisplay {
  readonly view: KinSpaceView;
  readonly text: (
    field: KinSpaceField | undefined,
    value: KinSpaceValue | undefined,
  ) => string | null;
  readonly amount: (amount: number, currency: string | null) => string;
  readonly m: (copy: typeof KIN_SPACE_COPY.none) => string;
}

/** Whether this reader is sent the list at all. */
export const reads = (kit: KinSpaceDisplay, list: KinSpaceList) =>
  kit.view.lists.some((one) => one.list === list);

/** One way to name a group: a choice's name, a person's, or none. */
export const groupName = (
  kit: Pick<KinSpaceDisplay, "text" | "m">,
  field: KinSpaceField | undefined,
  value: string | null,
) => kit.text(field, value) ?? kit.m(KIN_SPACE_COPY.none);

export const fieldsOf = (kit: KinSpaceDisplay, list: KinSpaceList) =>
  kinSpaceListView(kit.view, list).fields;
