import { useAtomValue } from "@effect/atom-react";
import { AsyncResult, Atom } from "effect/reactivity";

import type { KinClient } from "../kinClient.ts";
import { kinComputerNeedsAttention } from "../kinHostStatus.ts";
import type { KinScreenTarget } from "../kinScreenReads.ts";

const empty: ReturnType<KinClient["hostStatusList"]> = Atom.make(AsyncResult.initial());

export function useKinComputerAttention(client: KinClient, target: KinScreenTarget | null) {
  const allowed = useAtomValue(client.hostStatusRead.permissionAtom(target?.environmentId ?? null));
  const status = useAtomValue(
    !allowed || target === null
      ? empty
      : client.hostStatusList({
          environmentId: target.environmentId,
          input: { orgId: target.orgId },
        }),
  );
  return AsyncResult.isSuccess(status) && kinComputerNeedsAttention(status.value);
}
