import { useRouter } from "@tanstack/react-router";
import { SettingsIcon } from "lucide-react";

import { Button } from "../components/ui/button";
import { kinNewLeadTarget } from "./KinNewLeadButton";
import { openKinSettings } from "./kinSettingsAddress";
import { useKinHost } from "./useKinHost";

/** The gear on Chats on a narrow window, where there is no sidebar corner for it. */
export function KinSettingsButton() {
  const router = useRouter();
  const target = kinNewLeadTarget(useKinHost());
  if (target === null) return null;
  return (
    <Button
      size="icon-xs"
      variant="ghost"
      aria-label="Settings"
      onClick={() => openKinSettings(router.history)}
    >
      <SettingsIcon />
    </Button>
  );
}
