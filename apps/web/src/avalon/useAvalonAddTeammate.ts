import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useRouter } from "@tanstack/react-router";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { avalonClient } from "./avalonClient";
import { openAvalonSettings } from "./avalonSettingsAddress";
import { avalonTeamAddRequestAtom } from "./avalonTeamForm";

/** Opens Add teammate from anywhere; null for someone who can't add one. */
export function useAvalonAddTeammate(environmentId: EnvironmentId): (() => void) | null {
  const canAdd = useAtomValue(avalonClient.inviteCreate.permissionAtom(environmentId));
  const router = useRouter();
  if (!canAdd) return null;
  return () => {
    appAtomRegistry.set(avalonTeamAddRequestAtom, true);
    openAvalonSettings(router.history, "team");
  };
}
