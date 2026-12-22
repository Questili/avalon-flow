import { useAvalonComputerAttention } from "@t3tools/client-runtime/avalon/react/useAvalonComputerAttention";
import { avalonClient } from "./avalonClient";
import { avalonHostTarget, useAvalonHost } from "./useAvalonHost";
import { AvalonComputerAttention } from "./AvalonSettingsIcon";
import { SidebarChromeFooter, SidebarChromeHeader } from "../components/sidebar/SidebarChrome";
import { SidebarContent, SidebarGroup } from "../components/ui/sidebar";
import { useRouter } from "@tanstack/react-router";
import { isChatOnlySession } from "./avalonChatOnlySession";
import { openAvalonSettings } from "./avalonSettingsAddress";
import { hasDesktopWindowChrome } from "./avalonDesktopWindow";
import { AvalonChatList } from "./AvalonChatList";
import { AvalonNav } from "./AvalonNav";
import { AvalonNewLeadButton } from "./AvalonNewLeadButton";

/** The app sidebar while Avalon is the open list: the same chrome as threads, over Avalon's chats. */
export function AvalonSidebar() {
  const router = useRouter();
  const attention = useAvalonComputerAttention(avalonClient, avalonHostTarget(useAvalonHost()));
  return (
    <>
      <SidebarChromeHeader isElectron={hasDesktopWindowChrome} />
      <AvalonNav />
      <SidebarContent
        className="min-h-full"
        fixedHeader={
          <SidebarGroup className="z-[1]">
            <div className="flex h-8 items-center gap-1 ps-2">
              <h2 className="min-w-0 flex-1 text-sm font-medium text-sidebar-muted-foreground">
                Chats
              </h2>
              <AvalonNewLeadButton />
            </div>
          </SidebarGroup>
        }
      >
        <SidebarGroup>
          <AvalonChatList />
        </SidebarGroup>
      </SidebarContent>
      <AvalonComputerAttention value={attention}>
        <SidebarChromeFooter
          isElectron={hasDesktopWindowChrome}
          openSettings={() => openAvalonSettings(router.history)}
          hostWarnings={!isChatOnlySession()}
        />
      </AvalonComputerAttention>
    </>
  );
}
