import type { EnvironmentId, KinOrgId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { kinGroupFormAtom } from "./kinGroupForm";
import { kinLeadFormAtom } from "./kinLeadForm";

export interface KinPeopleChatTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
}

export const kinPeoplePickAtom = Atom.make<KinPeopleChatTarget | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("kin:people-chat-pick"),
);

export const openKinPeoplePicker = (target: KinPeopleChatTarget) => {
  appAtomRegistry.set(kinGroupFormAtom, null);
  appAtomRegistry.set(kinLeadFormAtom, null);
  appAtomRegistry.set(kinPeoplePickAtom, target);
};
