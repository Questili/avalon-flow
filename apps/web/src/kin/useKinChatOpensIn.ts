import { KinOrgId, type EnvironmentId, type KinChatOpensIn } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";

import { useKinMe } from "./useKinMe";
import { useKinProfileResult } from "./useKinWork";

/** Personal placement for chats and work records. Older profiles default to a side panel. */
export function useKinChatOpensIn(here: {
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
}): KinChatOpensIn {
  const orgId = KinOrgId.make(here.orgId);
  const me = useKinMe(here.environmentId, orgId);
  const result = useKinProfileResult(here.environmentId, orgId);
  const held = result === null ? null : Option.getOrNull(AsyncResult.value(result));
  return held?.profiles.find((one) => one.personId === me)?.chatOpensIn ?? "side";
}
