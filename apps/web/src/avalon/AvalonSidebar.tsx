import { useAvalonComputerAttention } from "@t3tools/client-runtime/avalon/react/useAvalonComputerAttention";
import { AVALON_GUIDE_COPY } from "@t3tools/client-runtime/avalon/avalonGuides";
import { useGT, useMessages } from "gt-react";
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

export const AVALON_MAIN_ID = "avalon-main";

/** The app sidebar while Avalon is the open list: the same chrome as threads, over Avalon's chats. */
export function AvalonSidebar() {
  const router = useRouter();
  const m = useMessages();
  const gt = useGT();
  const attention = useAvalonComputerAttention(avalonClient, avalonHostTarget(useAvalonHost()));
  return (
    <>
      <a
        href={`#${AVALON_MAIN_ID}`}
        className="sr-only z-50 rounded-md bg-background text-sm font-medium text-foreground outline-none ring-2 ring-ring focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:px-3 focus:py-2"
        onClick={(event) => {
          // The address stays the page's own: a hash would be one more step for Back.
          event.preventDefault();
          document.getElementById(AVALON_MAIN_ID)?.focus();
        }}
      >
        {gt`Skip to main content`}
      </a>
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
          openGuides={() => openAvalonSettings(router.history, "guides")}
          guidesLabel={m(AVALON_GUIDE_COPY.title)}
          hostWarnings={!isChatOnlySession()}
        />
      </AvalonComputerAttention>
    </>
  );
}
