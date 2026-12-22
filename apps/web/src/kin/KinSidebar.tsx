import { useKinComputerAttention } from "@t3tools/client-runtime/kin/react/useKinComputerAttention";
import { KIN_GUIDE_COPY } from "@t3tools/client-runtime/kin/kinGuides";
import { useGT, useMessages } from "gt-react";
import { kinClient } from "./kinClient";
import { kinHostTarget, useKinHost } from "./useKinHost";
import { KinComputerAttention } from "./KinSettingsIcon";
import { SidebarChromeFooter, SidebarChromeHeader } from "../components/sidebar/SidebarChrome";
import { SidebarContent, SidebarGroup } from "../components/ui/sidebar";
import { useRouter } from "@tanstack/react-router";
import { isChatOnlySession } from "./kinChatOnlySession";
import { openKinSettings } from "./kinSettingsAddress";
import { hasDesktopWindowChrome } from "./kinDesktopWindow";
import { KinChatList } from "./KinChatList";
import { KinNav } from "./KinNav";
import { KinNewLeadButton } from "./KinNewLeadButton";

export const KIN_MAIN_ID = "kin-main";

/** The app sidebar while Kin is the open list: the same chrome as threads, over Kin's chats. */
export function KinSidebar() {
  const router = useRouter();
  const m = useMessages();
  const gt = useGT();
  const attention = useKinComputerAttention(kinClient, kinHostTarget(useKinHost()));
  return (
    <>
      <a
        href={`#${KIN_MAIN_ID}`}
        className="sr-only z-50 rounded-md bg-background text-sm font-medium text-foreground outline-none ring-2 ring-ring focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:px-3 focus:py-2"
        onClick={(event) => {
          // The address stays the page's own: a hash would be one more step for Back.
          event.preventDefault();
          document.getElementById(KIN_MAIN_ID)?.focus();
        }}
      >
        {gt`Skip to main content`}
      </a>
      <SidebarChromeHeader isElectron={hasDesktopWindowChrome} />
      <KinNav />
      <SidebarContent
        className="min-h-full"
        fixedHeader={
          <SidebarGroup className="z-[1]">
            <div className="flex h-8 items-center gap-1 ps-2">
              <h2 className="min-w-0 flex-1 text-sm font-medium text-sidebar-muted-foreground">
                Chats
              </h2>
              <KinNewLeadButton />
            </div>
          </SidebarGroup>
        }
      >
        <SidebarGroup>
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
