import { useAtomValue } from "@effect/atom-react";
import { Outlet, useLocation, useSearch } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { SidebarInset } from "../components/ui/sidebar";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { hasDesktopWindowChrome } from "./kinDesktopWindow";
import { KinChatList } from "./KinChatList";
import { KinConnectServer } from "./KinConnectServer";
import { kinGroupFormAtom } from "./kinGroupForm";
import { kinLeadFormAtom } from "./kinLeadForm";
import { KinNewLeadButton, kinNewLeadTarget } from "./KinNewLeadButton";
import { startKinOutbox } from "./kinOutbox";
import { kinPeoplePickAtom } from "./kinPeoplePickAtom";
import { KinPicturesHost } from "./kinPictures";
import { KinAlertNotice, KinMessageAlerts } from "./KinNotifications";
import { KinSettingsButton } from "./KinSettingsButton";
import { kinSettingsSectionIn } from "./kinSettingsAddress";
import { KinToday } from "./KinToday";
import { KinUpdatedLine } from "./KinUpdatedLine";
import { useKinHost } from "./useKinHost";
import { kinWaitingWatcher } from "./kinWaitingWatcher";

const LazyKinLeadDialogHost = lazy(() =>
  import("./KinLeadDialog").then((m) => ({ default: m.KinLeadDialogHost })),
);
const LazyKinAgentPageHost = lazy(() =>
  import("./KinAgentPage").then((m) => ({ default: m.KinAgentPageHost })),
);
const LazyKinGroupDialogHost = lazy(() =>
  import("./KinGroupDialog").then((m) => ({ default: m.KinGroupDialogHost })),
);
const LazyKinProfileSheetHost = lazy(() =>
  import("./KinProfileSheet").then((m) => ({ default: m.KinProfileSheetHost })),
);
const LazyKinPeoplePickerHost = lazy(() =>
  import("./KinPeopleChat").then((m) => ({ default: m.KinPeoplePickerHost })),
);
const LazyKinDesktopAlerts = lazy(() =>
  import("./KinDesktopAlerts").then((m) => ({ default: m.KinDesktopAlerts })),
);
const LazyKinSettingsModalHost = lazy(() =>
  import("./KinSettingsView").then((m) => ({ default: m.KinSettingsModalHost })),
);

function DeferredKinDialogs() {
  const leadOpen = useAtomValue(kinLeadFormAtom) !== null;
  const groupOpen = useAtomValue(kinGroupFormAtom) !== null;
  const peopleOpen = useAtomValue(kinPeoplePickAtom) !== null;
  const { agent } = useSearch({ from: "/_chat/kin" });
  const profileOpen = useLocation({
    select: (location) => new URLSearchParams(location.searchStr).has("profile"),
  });
  const settingsOpen = useLocation({
    select: (location) => kinSettingsSectionIn(location.searchStr) !== null,
  });
  return (
    <Suspense fallback={null}>
      {leadOpen ? <LazyKinLeadDialogHost /> : null}
      {agent !== undefined ? <LazyKinAgentPageHost /> : null}
      {groupOpen ? <LazyKinGroupDialogHost /> : null}
      {profileOpen ? <LazyKinProfileSheetHost /> : null}
      {peopleOpen ? <LazyKinPeoplePickerHost /> : null}
      {hasDesktopWindowChrome ? <LazyKinDesktopAlerts /> : null}
      {settingsOpen ? <LazyKinSettingsModalHost /> : null}
    </Suspense>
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
      <KinPicturesHost />
      <KinMessageAlerts />
      <DeferredKinDialogs />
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
