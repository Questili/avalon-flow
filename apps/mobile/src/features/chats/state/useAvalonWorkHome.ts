import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";

import { avalonClient } from "./avalonClient";
import type { AvalonWorkTarget } from "./useAvalonWork";

const noCountsAtom: ReturnType<typeof avalonClient.workCounts> = Atom.make(AsyncResult.initial());

/** How many clients and open projects there are: the host's own totals, kept current. */
export function useAvalonClientCounts(
  { environmentId, orgId }: AvalonWorkTarget,
  enabled: boolean,
) {
  const result = useAtomValue(
    enabled ? avalonClient.workCounts({ environmentId, input: { orgId } }) : noCountsAtom,
  );
  return Option.getOrNull(AsyncResult.value(result));
}
