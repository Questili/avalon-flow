import { useAtomValue } from "@effect/atom-react";
import { Outlet, useLocation, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { useEffect } from "react";
import { useMessages } from "gt-react";
import { KIN_HOST_STATUS_COPY } from "@t3tools/client-runtime/kin/kinHostStatus";
import { useKinComputerAttention } from "@t3tools/client-runtime/kin/react/useKinComputerAttention";
import { KinComputerAttention, KinSettingsIcon } from "./KinSettingsIcon";
import { kinClient } from "./kinClient";

import { Button } from "../components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { SidebarInset } from "../components/ui/sidebar";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { KinDesktopAlerts } from "./KinDesktopAlerts";
import { hasDesktopWindowChrome } from "./kinDesktopWindow";
import { KinPhoneBar } from "./KinPhoneBar";
import { KinChatList } from "./KinChatList";
import { useKinSignedOutHost } from "./kinSignedOutHostState";
import { KinNewLeadButton, kinNewLeadTarget } from "./KinNewLeadButton";
import { kinLazy, KinLazy } from "./KinLazy";
import { KinLoadingLine } from "./KinPageLine";
import { startKinOutbox } from "./kinOutbox";
import { KinPicturesHost } from "./kinPictures";
import { KinFilePreviewHost } from "./KinFilePreview";
import { kinPeoplePickAtom } from "./kinPeoplePickerState";
import { kinProfileSheetAtom, PROFILE_PARAM, setKinProfileHistory } from "./kinProfileState";
import { KinAlertNotice, KinMessageAlerts } from "./KinNotifications";
import { KinToday } from "./KinToday";
import { KinUpdatedLine } from "./KinUpdatedLine";
import { kinGroupFormAtom } from "./kinGroupForm";
import { kinLeadFormAtom } from "./kinLeadForm";
import { openKinSettings } from "./kinSettingsAddress";
import { KIN_SETTINGS_TITLE, KinSettingsModalHost } from "./settings/KinSettingsModalFrame";
import { useKinHost } from "./useKinHost";
import { kinWaitingWatcher } from "./kinWaitingWatcher";

const KinAgentPageHost = kinLazy(() =>
  import("./KinAgentPage").then((module) => ({ default: module.KinAgentPageHost })),
);
const KinLeadDialogHost = kinLazy(() =>
  import("./KinLeadDialog").then((module) => ({ default: module.KinLeadDialogHost })),
);
const KinGroupDialogHost = kinLazy(() =>
  import("./KinGroupDialog").then((module) => ({ default: module.KinGroupDialogHost })),
);
const KinProfileSheetLazy = kinLazy(() =>
  import("./KinProfileSheet").then((module) => ({ default: module.KinProfileSheetHost })),
);
const KinPeoplePickerLazy = kinLazy(() =>
  import("./KinPeopleChat").then((module) => ({ default: module.KinPeoplePickerHost })),
);
const KinConnectServer = kinLazy(() =>
  import("./KinConnectServer").then((module) => ({ default: module.KinConnectServer })),
);
const KinSignedOutHost = kinLazy(() =>
  import("./KinConnectServer").then((module) => ({ default: module.KinSignedOutHost })),
);

function KinProfileSheetGate() {
  const target = useAtomValue(kinProfileSheetAtom);
  const router = useRouter();
  const shown = useLocation({
    select: (location) => new URLSearchParams(location.searchStr).get(PROFILE_PARAM),
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the router's history to `openKinProfile` before the profile sheet chunk loads
  useEffect(() => {
    setKinProfileHistory(router.history);
    return () => {
      setKinProfileHistory(null);
    };
  }, [router]);
  if (target === null || shown !== target.personId) return null;
  return (
    <KinLazy
      line
      fallback={<KinLoadingLine />}
      onDismiss={() => appAtomRegistry.set(kinProfileSheetAtom, null)}
    >
      <KinProfileSheetLazy />
    </KinLazy>
  );
}

function KinPeoplePickerGate() {
  const target = useAtomValue(kinPeoplePickAtom);
  if (target === null) return null;
  return (
    <KinLazy
      line
      fallback={<KinLoadingLine />}
      onDismiss={() => appAtomRegistry.set(kinPeoplePickAtom, null)}
    >
      <KinPeoplePickerLazy />
    </KinLazy>
  );
}
export function KinDialogsWhenOpen() {
  const opensAgent = useSearch({
    from: "/_chat/kin",
    select: (search) => search.agent !== undefined,
  });
  const navigate = useNavigate();
  const lead = useAtomValue(kinLeadFormAtom);
  const group = useAtomValue(kinGroupFormAtom);
  return (
    <>
      <KinLazy
        line
        fallback={<KinLoadingLine />}
        onDismiss={() => appAtomRegistry.set(kinLeadFormAtom, null)}
      >
        {lead === null ? null : <KinLeadDialogHost />}
      </KinLazy>
      <KinLazy
        line
        fallback={<KinLoadingLine />}
        onDismiss={() =>
          void navigate({ to: ".", search: ({ agent: _closed, ...rest }) => rest, replace: true })
        }
      >
        {opensAgent ? <KinAgentPageHost /> : null}
      </KinLazy>
      <KinLazy
        line
        fallback={<KinLoadingLine />}
        onDismiss={() => appAtomRegistry.set(kinGroupFormAtom, null)}
      >
        {group === null ? null : <KinGroupDialogHost />}
      </KinLazy>
    </>
  );
}

/** The gear on Chats on a narrow window, where there is no sidebar corner for it. */
function KinSettingsButton() {
  const router = useRouter();
  const target = kinNewLeadTarget(useKinHost());
  const attention = useKinComputerAttention(kinClient, target);
  const m = useMessages();
  if (target === null) return null;
  return (
    <Button
      size="icon-xs"
      variant="ghost"
      aria-label={attention ? m(KIN_HOST_STATUS_COPY.settingsAttention) : KIN_SETTINGS_TITLE}
      onClick={() => openKinSettings(router.history)}
    >
      <KinComputerAttention value={attention}>
        <KinSettingsIcon />
      </KinComputerAttention>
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
      <KinPhoneBar />
      <KinDialogsWhenOpen />
      <KinPicturesHost />
      <KinFilePreviewHost />
      <KinProfileSheetGate />
      <KinPeoplePickerGate />
      <KinMessageAlerts />
      <KinDesktopAlerts />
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

const wideOnlyNoChat = <div className="contents max-md:hidden">{noChat}</div>;

/**
 * Kin with no chat open: what needs you. A narrow window has no sidebar beside the page, so the
 * chat list follows it here; a wide one already shows the list in the sidebar.
 */
export function KinNoChat() {
  const host = useKinHost();
  const target = kinNewLeadTarget(host);
  const signedOut = useKinSignedOutHost(host);
  return (
    <>
      <WorkspacePageHeader
        electron={hasDesktopWindowChrome}
        // A wide window's Today sits on the space canvas under this bar.
        className="md:border-b md:border-border/70"
      >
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
      <div className="min-h-0 flex-1 overflow-y-auto md:flex">
        {signedOut !== null ? (
          <div className="contents max-md:hidden">
            <KinLazy fallback={<KinLoadingLine />}>
              <KinSignedOutHost host={signedOut} />
            </KinLazy>
          </div>
        ) : host._tag === "none" ? (
          <div className="contents max-md:hidden">
            <KinLazy fallback={<KinLoadingLine />}>
              <KinConnectServer />
            </KinLazy>
          </div>
        ) : target === null ? (
          wideOnlyNoChat
        ) : (
          <KinToday
            environmentId={target.environmentId}
            orgId={target.orgId}
            fallback={wideOnlyNoChat}
          />
        )}
        <nav aria-label="Avalon Flow chats" className="px-2 pb-2 md:hidden">
          <KinChatList />
        </nav>
      </div>
    </>
  );
}
