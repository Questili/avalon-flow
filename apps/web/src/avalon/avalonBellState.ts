import { makeAvalonBellClient } from "@t3tools/client-runtime/avalon/avalonBellClient";
import type { AvalonBellTarget } from "@t3tools/contracts/avalonBell";
import { AvalonChatId, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { useNavigate, useRouter } from "@tanstack/react-router";

import { connectionAtomRuntime } from "../connection/runtime";
import { avalonChatFilePlace, avalonChatRecordPlace } from "./avalonPlaces";
import { AVALON_ENGINE_PATH } from "./avalonPlaceSearch";
import { openAvalonProfile } from "./avalonProfileState";
import { openAvalonAiAccounts, openAvalonSettings } from "./avalonSettingsAddress";

/** What this person was told, on this browser's connection. */
export const avalonBell = makeAvalonBellClient(connectionAtomRuntime);

/** Opens what a row, or an alert about it, names. */
export function openAvalonBellTarget(
  {
    navigate,
    history,
  }: Pick<ReturnType<typeof useRouter>, "history"> & {
    readonly navigate: ReturnType<typeof useNavigate>;
  },
  where: { readonly environmentId: EnvironmentId; readonly orgId: string },
  to: AvalonBellTarget,
): void {
  switch (to._tag) {
    case "chat":
      return void navigate({
        to: "/avalon/$environmentId/$orgId/$chatId",
        params: { ...where, chatId: AvalonChatId.make(to.chatId) },
      });
    case "record": {
      const place = avalonChatRecordPlace(to);
      return void navigate({ ...place, params: { ...where, ...place.params } });
    }
    case "file":
      return void navigate({ ...avalonChatFilePlace(to), params: where });
    case "space":
      return void navigate({ to: AVALON_ENGINE_PATH, params: { ...where, space: to.space } });
    case "person":
    // Their profile lists their devices.
    case "device":
      return openAvalonProfile({
        environmentId: where.environmentId,
        orgId: AvalonOrgId.make(where.orgId),
        personId: AvalonPersonId.make(to.personId),
      });
    case "settings":
      return to.page === "ai_accounts"
        ? openAvalonAiAccounts(history)
        : openAvalonSettings(history);
  }
}
