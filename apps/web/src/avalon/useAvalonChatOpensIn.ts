import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonChatOpensIn } from "@t3tools/contracts/avalonPeople";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { useAvalonMe } from "./useAvalonMe";
import { useAvalonProfileResult } from "./useAvalonWork";

/** Personal placement for chats and work records. Older profiles default to a side panel. */
export function useAvalonChatOpensIn(here: {
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
}): AvalonChatOpensIn {
  const orgId = AvalonOrgId.make(here.orgId);
  const me = useAvalonMe(here.environmentId, orgId);
  const result = useAvalonProfileResult(here.environmentId, orgId);
  const held = result === null ? null : Option.getOrNull(AsyncResult.value(result));
  return held?.profiles.find((one) => one.personId === me)?.chatOpensIn ?? "side";
}
