import { useAtomValue } from "@effect/atom-react";
import type { AvalonManagedLead } from "@t3tools/contracts/avalonLead";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg, type M } from "gt-i18n";
import { runAvalonCommand } from "../avalonRunCommand.ts";
import { useState } from "react";

import type { AvalonHookApp } from "./avalonHookApp.ts";

export function useAvalonChatCaps<R, ER>(
  app: AvalonHookApp<R, ER>,
  environmentId: EnvironmentId,
  lead: AvalonManagedLead,
  m: M,
) {
  const { avalonClient, registry } = app;
  const { agentId, orgId } = lead;
  const atom = avalonClient.levels({ environmentId, input: { agentId, orgId } });
  const levels = useAtomValue(atom);
  const allowed = useAtomValue(avalonClient.restoreChatPermissions.permissionAtom(environmentId));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);
  const caps =
    !allowed ||
    lead.retired !== undefined ||
    !AsyncResult.isSuccess(levels) ||
    levels.value.canRestore !== true
      ? []
      : levels.value.chats.filter((chat) => chat.level === "L0");
  return {
    busy,
    failed,
    cancel: () => setConfirm(null),
    rows: caps.map(({ chatId, levelSince }) => {
      const key = JSON.stringify([agentId, chatId, levelSince]);
      const confirming = confirm === key;
      return {
        chatId,
        confirming,
        title:
          chatId === lead.ownerChatId
            ? m(msg`Direct chat with ${{ name: lead.name }}`)
            : m(msg`Chat ${{ chatId }}`),
        label: confirming
          ? m(msg("Confirm restore"))
          : m(msg("Restore inherited chat permissions")),
        detail: confirming
          ? m(
              msg(
                "Remove this chat’s limit? The agent will use the permissions its role allows here.",
              ),
            )
          : null,
        act: async () => {
          if (busy) return;
          if (!confirming) return setConfirm(key);
          setBusy(true);
          setFailed(false);
          const result = await runAvalonCommand(registry, avalonClient.restoreChatPermissions, {
            environmentId,
            input: { orgId, agentId, chatId, levelSince, confirmed: true },
          });
          setBusy(false);
          setConfirm(null);
          setFailed(!AsyncResult.isSuccess(result));
          registry.refresh(atom);
        },
      };
    }),
  };
}
