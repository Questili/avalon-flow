import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import type { AvalonClient } from "../avalonClient.ts";
import type { AvalonConnectionSecrets } from "../avalonConnections.ts";

export function makeAvalonConnectionSecretsHooks(
  client: Pick<AvalonClient, "connectionSetKey" | "connectionSetSignInClient">,
) {
  /** What this person may give a company connection, as the host takes it. Not known yet is no refusal. */
  function useAvalonConnectionSecrets(environmentId: EnvironmentId): AvalonConnectionSecrets {
    const key = useAtomValue(client.connectionSetKey.permissionStateAtom(environmentId));
    const signInApp = useAtomValue(
      client.connectionSetSignInClient.permissionStateAtom(environmentId),
    );
    return { key: key !== "refused", signInApp: signInApp !== "refused" };
  }

  return { useAvalonConnectionSecrets };
}
