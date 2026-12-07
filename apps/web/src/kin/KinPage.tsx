import { useAtomValue } from "@effect/atom-react";
import { Outlet, useRouter, useSearch } from "@tanstack/react-router";
import { SettingsIcon } from "lucide-react";
import { lazy, Suspense } from "react";

import { Button } from "../components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { SidebarInset } from "../components/ui/sidebar";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { KinDesktopAlerts } from "./KinDesktopAlerts";
import { hasDesktopWindowChrome } from "./kinDesktopWindow";
import { KinChatList } from "./KinChatList";
import { KinConnectServer } from "./KinConnectServer";
import { KinNewLeadButton, kinNewLeadTarget } from "./KinNewLeadButton";
import { KinLoadingLine } from "./KinPageLine";
import { startKinOutbox } from "./kinOutbox";
import { KinPicturesHost } from "./kinPictures";
import { KinFilePreviewHost } from "./KinFilePreview";
import { KinProfileSheetHost } from "./KinProfileSheet";
import { KinPeoplePickerHost } from "./KinPeopleChat";
import { KinAlertNotice, KinMessageAlerts } from "./KinNotifications";
import { KinToday } from "./KinToday";
import { KinUpdatedLine } from "./KinUpdatedLine";
import { kinGroupFormAtom } from "./kinGroupForm";
import { kinLeadFormAtom } from "./kinLeadForm";
import { openKinSettings } from "./kinSettingsAddress";
import { KIN_SETTINGS_TITLE, KinSettingsModalHost } from "./settings/KinSettingsModalFrame";
import { useKinHost } from "./useKinHost";
import { kinWaitingWatcher } from "./kinWaitingWatcher";

const KinAgentPageHost = lazy(() =>
  import("./KinAgentPage").then((module) => ({ default: module.KinAgentPageHost })),
);
const KinLeadDialogHost = lazy(() =>
  import("./KinLeadDialog").then((module) => ({ default: module.KinLeadDialogHost })),
);
const KinGroupDialogHost = lazy(() =>
  import("./KinGroupDialog").then((module) => ({ default: module.KinGroupDialogHost })),
);
function KinDialogsWhenOpen() {
  const opensAgent = useSearch({
    from: "/_chat/kin",
    select: (search) => search.agent !== undefined,
  });
  const lead = useAtomValue(kinLeadFormAtom);
  const group = useAtomValue(kinGroupFormAtom);
  return (
    <>
      <Suspense fallback={<KinLoadingLine />}>
        {lead === null ? null : <KinLeadDialogHost />}
      </Suspense>
      <Suspense fallback={<KinLoadingLine />}>{opensAgent ? <KinAgentPageHost /> : null}</Suspense>
      <Suspense fallback={<KinLoadingLine />}>
        {group === null ? null : <KinGroupDialogHost />}
      </Suspense>
    </>
  );
}

/** The gear on Chats on a narrow window, where there is no sidebar corner for it. */
function KinSettingsButton() {
  const router = useRouter();
  const target = kinNewLeadTarget(useKinHost());
  if (target === null) return null;
  return (
    <Button
      size="icon-xs"
      variant="ghost"
      aria-label={KIN_SETTINGS_TITLE}
      onClick={() => openKinSettings(router.history)}
    >
      <SettingsIcon />
    </Button>
  );
}

/** Kin's page: the open chat. The chat list is the app sidebar (see `KinSidebar`). */
export function KinPage() {
  startKinOutbox();
  kinWaitingWatcher.start();
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <KinUpdatedLine otherwise={<KinAlertNotice />} />
      <Outlet />
      <KinDialogsWhenOpen />
      <KinPicturesHost />
      <KinFilePreviewHost />
      <KinProfileSheetHost />
      <KinPeoplePickerHost />
      <KinMessageAlerts />
      {hasDesktopWindowChrome && <KinDesktopAlerts />}
      <KinSettingsModalHost />
    </SidebarInset>
  );
}

const noChat = (
  <Empty size="compact">
    <EmptyHeader>
      <EmptyTitle>No chat open</EmptyTitle>
      <EmptyDescription>Pick a chat from the list to read and reply.</EmptyDescription>
    </EmptyHeader>
  </Empty>
);

/**
 * Kin with no chat open. A narrow window has no sidebar beside the page, so the list is the page;
 * a wide one already shows it in the sidebar, so the page shows what needs you.
 */
export function KinNoChat() {
  const host = useKinHost();
  const target = kinNewLeadTarget(host);
  return (
    <>
      <WorkspacePageHeader electron={hasDesktopWindowChrome}>
        <WorkspaceBreadcrumb ariaLabel="Avalon Flow" className="md:hidden">
          <WorkspaceBreadcrumbItem current>
            <h1 className="truncate">Chats</h1>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
        <div className="ms-auto flex items-center gap-1 md:hidden">
          <KinSettingsButton />
          <KinNewLeadButton />
        </div>
      </WorkspacePageHeader>
      <nav
        aria-label="Avalon Flow chats"
        className="min-h-0 flex-1 overflow-y-auto px-2 pb-2 md:hidden"
      >
        <KinChatList />
      </nav>
      <div className="hidden min-h-0 flex-1 overflow-y-auto md:flex">
        {host._tag === "none" ? (
          <KinConnectServer />
        ) : target === null ? (
          noChat
        ) : (
          <KinToday environmentId={target.environmentId} orgId={target.orgId} fallback={noChat} />
        )}
      </div>
    </>
  );
}
