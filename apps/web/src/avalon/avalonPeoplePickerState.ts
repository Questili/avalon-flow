import type { EnvironmentId, AvalonOrgId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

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
