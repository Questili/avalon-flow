import { useAtomValue } from "@effect/atom-react";
import type { AvalonMessagesRetryInput } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { msg, type M } from "gt-i18n";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { useRef, useState } from "react";

import { isAtomCommandInterrupted } from "../../state/runtime.ts";
import { avalonFailure } from "../avalonAnswers.ts";
import type { AvalonClient } from "../avalonClient.ts";
import { runAvalonCommand } from "../avalonRunCommand.ts";

export function useAvalonReplyRetry(
  command: AvalonClient["retryReply"],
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
    async run(input: AvalonMessagesRetryInput) {
      if (sending.current) return null;
      sending.current = true;
      setBusy(true);
      try {
        const result = await runAvalonCommand(registry, command, { environmentId, input });
        if (result._tag === "Success" || isAtomCommandInterrupted(result)) return null;
        return avalonFailure(result, "").retry
          ? resolve(msg("Couldn't confirm the retry."))
          : resolve(msg("This reply can no longer be retried."));
      } finally {
        sending.current = false;
        setBusy(false);
      }
    },
  };
}
