import { useKinComputerAttention } from "@t3tools/client-runtime/kin/react/useKinComputerAttention";
import { KIN_GUIDE_COPY } from "@t3tools/client-runtime/kin/kinGuides";
import { useRouter } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";

import { SidebarChromeFooter, SidebarChromeHeader } from "../components/sidebar/SidebarChrome";
import { Separator } from "../components/ui/separator";
import { SidebarContent, SidebarGroup } from "../components/ui/sidebar";
import { isChatOnlySession } from "./kinChatOnlySession";
import { KinBell } from "./KinBell";
import { KinChatList } from "./KinChatList";
import { kinClient } from "./kinClient";
import { hasDesktopWindowChrome } from "./kinDesktopWindow";
import { KinNav } from "./KinNav";
import { KinNewLeadButton } from "./KinNewLeadButton";
import { openKinSettings } from "./kinSettingsAddress";
import { KinComputerAttention } from "./KinSettingsIcon";
import { kinHostTarget, useKinHost } from "./useKinHost";

export const KIN_MAIN_ID = "kin-main";

/**
 * The app sidebar while Avalon Flow is open: top built-in links, the company's Spaces, and Chats
 * in one unified scroll area so a long list of Spaces never traps scrolling or hides Chats.
 */
export function KinSidebar() {
  const router = useRouter();
  const m = useMessages();
  const gt = useGT();
  const attention = useKinComputerAttention(kinClient, kinHostTarget(useKinHost()));
  return (
    <>
      <a
        href={`#${KIN_MAIN_ID}`}
        className="sr-only z-50 rounded-md bg-background text-sm font-medium text-foreground outline-none ring-2 ring-ring focus-visible:not-sr-only focus-visible:absolute focus-visible:start-2 focus-visible:top-2 focus-visible:px-3 focus-visible:py-2"
        onClick={(event) => {
          // The address stays the page's own: a hash would be one more step for Back.
          event.preventDefault();
          document.getElementById(KIN_MAIN_ID)?.focus();
        }}
      >
        {gt`Skip to main content`}
      </a>
      <div className="relative">
        <SidebarChromeHeader isElectron={hasDesktopWindowChrome} />
        <div className="absolute inset-y-0 end-3 z-10 flex items-center">
          <KinBell place="sidebar" />
        </div>
      </div>
      <SidebarContent className="min-h-full">
        <KinNav />
        <Separator className="mx-3 w-auto!" />
        <SidebarGroup>
          <div className="flex h-8 items-center gap-1 ps-2">
            <h2 className="min-w-0 flex-1 text-xs font-medium text-sidebar-muted-foreground">
              Chats
            </h2>
            <KinNewLeadButton />
          </div>
          <KinChatList />
        </SidebarGroup>
      </SidebarContent>
      <KinComputerAttention value={attention}>
        <SidebarChromeFooter
          isElectron={hasDesktopWindowChrome}
          openSettings={() => openKinSettings(router.history)}
          openGuides={() => openKinSettings(router.history, "guides")}
          guidesLabel={m(KIN_GUIDE_COPY.title)}
          hostWarnings={!isChatOnlySession()}
        />
      </KinComputerAttention>
    </>
  );
}
