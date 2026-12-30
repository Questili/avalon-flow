import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import type { AvalonClient } from "../avalonClient.ts";
import { avalonComputerNeedsAttention } from "../avalonHostStatus.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";

const empty: ReturnType<AvalonClient["hostStatusList"]> = Atom.make(AsyncResult.initial());

export function useAvalonComputerAttention(
  client: AvalonClient,
  target: AvalonScreenTarget | null,
) {
  const allowed = useAtomValue(client.hostStatusRead.permissionAtom(target?.environmentId ?? null));
  const status = useAtomValue(
    !allowed || target === null
      ? empty
      : client.hostStatusList({
          environmentId: target.environmentId,
          input: { orgId: target.orgId },
        }),
  );
  return AsyncResult.isSuccess(status) && avalonComputerNeedsAttention(status.value);
}
