import { useAtomValue } from "@effect/atom-react";
import type { AvalonWidgetId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { msg, type M } from "gt-i18n";
import { useRef, useState } from "react";

import { isAtomCommandOutcomeUnknown } from "../../state/runtime.ts";
import { avalonFailure } from "../avalonAnswers.ts";
import type { AvalonClient } from "../avalonClient.ts";
import { runAvalonCommand } from "../avalonRunCommand.ts";

export function useAvalonTaskControls(
  client: AvalonClient,
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  widgetId: AvalonWidgetId,
  resolve: M,
) {
  const canCancel = useAtomValue(client.taskCardCancel.permissionAtom(environmentId));
  const canSteer = useAtomValue(client.taskCardSteer.permissionAtom(environmentId));
  const [mode, setMode] = useState<"cancel" | "steer" | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const sending = useRef(false);
  const text = draft.trim();
  const enabled = mode === "cancel" ? canCancel : mode === "steer" && canSteer && text.length > 0;
  const choose = (next: typeof mode) => {
    setNotice(null);
    setMode(next);
  };
  const submit = async () => {
    if (!enabled || sending.current) return;
    sending.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const result =
        mode === "cancel"
          ? await runAvalonCommand(registry, client.taskCardCancel, {
              environmentId,
              input: { widgetId },
            })
          : await runAvalonCommand(registry, client.taskCardSteer, {
              environmentId,
              input: { widgetId, text },
            });
      if (isAtomCommandOutcomeUnknown(result)) {
        setNotice(
          mode === "cancel"
            ? resolve(msg("Couldn't confirm cancellation. Check the task before trying again."))
            : resolve(msg("Couldn't confirm delivery. Check the task before sending again.")),
        );
        return;
      }
      if (result._tag === "Failure") {
        const failure = avalonFailure(result, resolve(msg("Couldn't change that.")), {}, resolve);
        if (!failure.retry) setMode(null);
        setNotice(failure.text);
        return;
      }
      setMode(null);
      setDraft("");
      setNotice(
        mode === "cancel"
          ? resolve(msg("Cancellation requested."))
          : resolve(msg("Instructions sent.")),
      );
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  return {
    canCancel,
    canSteer,
    mode,
    busy,
    notice,
    draft,
    setDraft,
    choose,
    submit,
    enabled,
    steer: resolve(msg("Steer")),
    cancel: resolve(msg("Cancel")),
    back: resolve(msg("Back")),
    confirm: resolve(msg("Cancel task")),
    send: resolve(msg("Send")),
    question: resolve(msg("Stop this task? Work already done will stay.")),
    hint: resolve(msg("What should the agent change?")),
  };
}
