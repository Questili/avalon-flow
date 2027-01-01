import { useAtomValue } from "@effect/atom-react";
import type { AvalonConnectionSecrets } from "@t3tools/client-runtime/avalon/avalonConnections";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { avalonClient } from "./avalonClient";

/** What this person may give a company connection, as the host takes it. Not known yet is no refusal. */
export function useAvalonConnectionSecrets(environmentId: EnvironmentId): AvalonConnectionSecrets {
  const key = useAtomValue(avalonClient.connectionSetKey.permissionStateAtom(environmentId));
  const signInApp = useAtomValue(
    avalonClient.connectionSetSignInClient.permissionStateAtom(environmentId),
  );
  return { key: key !== "refused", signInApp: signInApp !== "refused" };
}
