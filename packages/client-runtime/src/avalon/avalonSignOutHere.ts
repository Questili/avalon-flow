import type * as HttpClient from "effect/http/HttpClient";
import type * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { executeConnectedEnvironmentHttpRequest } from "../state/environmentHttpAuth.ts";
import { createEnvironmentCommand } from "../state/runtime.ts";

const SIGN_OUT_TIMEOUT_MS = 8_000;

/**
 * Ends this device's own session on the host, the call the web's Sign out makes
 * (`POST /api/auth/sign-out`). The host signs out only the session that asks.
 */
export function createAvalonSignOutHereCommand<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | HttpClient.HttpClient | R, E>,
) {
  return createEnvironmentCommand(runtime, {
    label: "avalon:sign-out-here",
    execute: (_input: null) =>
      executeConnectedEnvironmentHttpRequest({
        group: "auth",
        method: "POST",
        url: (urls) => urls.signOut(),
        timeoutMs: SIGN_OUT_TIMEOUT_MS,
        request: ({ client, headers }) => client.signOut({ headers }),
      }),
  });
}
