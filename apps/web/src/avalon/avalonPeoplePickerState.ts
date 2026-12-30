import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { avalonGroupFormAtom } from "./avalonGroupForm";
import { avalonLeadFormAtom } from "./avalonLeadForm";

export interface AvalonPeopleChatTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
}

export const avalonPeoplePickAtom = Atom.make<AvalonPeopleChatTarget | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("avalon:people-chat-pick"),
);

export const openAvalonPeoplePicker = (target: AvalonPeopleChatTarget) => {
  appAtomRegistry.set(avalonGroupFormAtom, null);
  appAtomRegistry.set(avalonLeadFormAtom, null);
  appAtomRegistry.set(avalonPeoplePickAtom, target);
};
