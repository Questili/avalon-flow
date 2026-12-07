import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, KinMessagesRetryInput } from "@t3tools/contracts";
import { msg, type M } from "gt-i18n";
import type { AtomRegistry } from "effect/reactivity";
import { useRef, useState } from "react";

import { isAtomCommandInterrupted } from "../../state/runtime.ts";
import { kinFailure } from "../kinAnswers.ts";
import type { KinClient } from "../kinClient.ts";
import { runKinCommand } from "../kinRunCommand.ts";

export function useKinReplyRetry(
  command: KinClient["retryReply"],
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  resolve: M,
) {
  const allowed = useAtomValue(command.permissionAtom(environmentId));
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  return {
    allowed,
    busy,
    async run(input: KinMessagesRetryInput) {
      if (sending.current) return null;
      sending.current = true;
      setBusy(true);
      try {
        const result = await runKinCommand(registry, command, { environmentId, input });
        if (result._tag === "Success" || isAtomCommandInterrupted(result)) return null;
        return kinFailure(result, "").retry
          ? resolve(msg("Couldn't confirm the retry."))
          : resolve(msg("This reply can no longer be retried."));
      } finally {
        sending.current = false;
        setBusy(false);
      }
    },
  };
}
