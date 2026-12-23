import { makeKinBellClient } from "@t3tools/client-runtime/kin/kinBellClient";
import {
  type EnvironmentId,
  type KinBellTarget,
  KinChatId,
  KinOrgId,
  KinPersonId,
} from "@t3tools/contracts";
import type { useNavigate, useRouter } from "@tanstack/react-router";

import { connectionAtomRuntime } from "../connection/runtime";
import { kinChatRecordPlace } from "./kinPlaces";
import { KIN_ENGINE_PATH } from "./kinPlaceSearch";
import { openKinProfile } from "./kinProfileState";
import { openKinSettings } from "./kinSettingsAddress";

/** What this person was told, on this browser's connection. */
export const kinBell = makeKinBellClient(connectionAtomRuntime);

/** Opens what a row, or an alert about it, names. */
export function openKinBellTarget(
  {
    navigate,
    history,
  }: Pick<ReturnType<typeof useRouter>, "history"> & {
    readonly navigate: ReturnType<typeof useNavigate>;
  },
  where: { readonly environmentId: EnvironmentId; readonly orgId: string },
  to: KinBellTarget,
): void {
  switch (to._tag) {
    case "chat":
      return void navigate({
        to: "/kin/$environmentId/$orgId/$chatId",
        params: { ...where, chatId: KinChatId.make(to.chatId) },
      });
    case "record": {
      const place = kinChatRecordPlace(to);
      return void navigate({ ...place, params: { ...where, ...place.params } });
    }
    case "space":
      return void navigate({ to: KIN_ENGINE_PATH, params: { ...where, space: to.space } });
    case "person":
    // Their profile lists their devices.
    case "device":
      return openKinProfile({
        environmentId: where.environmentId,
        orgId: KinOrgId.make(where.orgId),
        personId: KinPersonId.make(to.personId),
      });
    case "settings":
      return openKinSettings(history);
  }
}
