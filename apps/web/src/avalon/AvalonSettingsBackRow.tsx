import { useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArrowLeftIcon } from "lucide-react";

import { cn } from "../lib/utils";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "../components/ui/sidebar";
import { openAvalonSettings } from "./avalonSettingsAddress";
import { useAvalonHost } from "./useAvalonHost";

/**
 * Over Avalon Flow, the app's own settings (opened from This computer) keep one row back to
 * Avalon Flow's Settings, so their tree never replaces it with no way back.
 */
export function AvalonSettingsBackRow(props: { readonly rail: boolean }) {
  const gt = useGT();
  const router = useRouter();
  const host = useAvalonHost();
  // Whenever this server runs Avalon Flow, even reloaded with no Avalon Flow page behind.
  if (host._tag !== "host") return null;
  const label = gt`Avalon Flow settings`;
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton
          aria-label={label}
          data-avalon-settings-back-row=""
          onClick={() => openAvalonSettings(router.history)}
        >
          <ArrowLeftIcon />
          <span className={cn("truncate", props.rail && "max-md:sr-only")}>{label}</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
