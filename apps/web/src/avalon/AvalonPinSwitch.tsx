import { useMessages } from "gt-react";
import { AVALON_AGENT_PAGE } from "@t3tools/client-runtime/avalon/avalonAgentPage";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_CHATS_PIN } from "@t3tools/client-runtime/avalon/avalonChatListRows";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import type { AvalonChatId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useId, useState } from "react";

import { Label } from "../components/ui/label";
import { Switch } from "../components/ui/switch";
import { useAtomCommand } from "../state/use-atom-command";
import { avalonClient } from "./avalonClient";

/** Beside a chat's mute: keeps the chat on top of this person's own list, on every device. */
export function AvalonPinSwitch(props: {
  readonly environmentId: EnvironmentId;
  readonly chatId: AvalonChatId;
  readonly pinned: boolean;
}) {
  const m = useMessages();
  const canPin = useAtomValue(avalonClient.pin.permissionAtom(props.environmentId));
  const pin = useAtomCommand(avalonClient.pin, { reportFailure: false });
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const id = useId();
  if (!canPin) return null;
  const setPinned = async (pinned: boolean) => {
    setSaving(true);
    const result = await pin({
      environmentId: props.environmentId,
      input: { chatId: props.chatId, pinned },
    });
    setSaving(false);
    setProblem(
      AsyncResult.isFailure(result)
        ? avalonFailureText(
            squashAtomCommandFailure(result),
            AVALON_AGENT_PAGE.changeFailed,
            undefined,
            m,
          )
        : null,
    );
  };
  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <span className="flex flex-col gap-0.5">
          <Label htmlFor={id}>{AVALON_CHATS_PIN.setting}</Label>
          <span className="text-xs text-muted-foreground">{AVALON_CHATS_PIN.settingDetail}</span>
        </span>
        <Switch
          id={id}
          checked={props.pinned}
          disabled={saving}
          onCheckedChange={(checked) => void setPinned(checked)}
        />
      </div>
      {problem === null ? null : (
        <p role="alert" className="text-xs text-destructive-foreground">
          {problem}
        </p>
      )}
    </>
  );
}
