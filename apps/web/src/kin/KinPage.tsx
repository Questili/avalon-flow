import { useAtomValue } from "@effect/atom-react";
import { KIN_HOST_STATUS_COPY } from "@t3tools/client-runtime/kin/kinHostStatus";
import { useKinComputerAttention } from "@t3tools/client-runtime/kin/react/useKinComputerAttention";
import type { KinScreenTarget as KinWorkTarget } from "@t3tools/client-runtime/kin/kinScreenReads";
import { Outlet, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";

import { Button } from "../components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { SidebarInset } from "../components/ui/sidebar";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { KinBell } from "./KinBell";
import { KinChatList } from "./KinChatList";
import { kinClient } from "./kinClient";
import { KinDesktopAlerts } from "./KinDesktopAlerts";
import { hasDesktopWindowChrome } from "./kinDesktopWindow";
import { KinFilePreviewHost } from "./KinFilePreview";
import { KinFirstAgentLine, useKinFirstAgent } from "./KinFirstAgent";
import { KinFirstSpaceCard } from "./KinFirstSpaceCard";
import { kinGroupFormAtom } from "./kinGroupForm";
import { KinLazy, kinLazy } from "./KinLazy";
import { kinLeadFormAtom } from "./kinLeadForm";
import { KinNewLeadButton, kinNewLeadTarget } from "./KinNewLeadButton";
import { KinAlertNotice, KinMessageAlerts } from "./KinNotifications";
import { KinOnboardingCard } from "./KinOnboardingCard";
import { startKinOutbox } from "./kinOutbox";
import { KinLoadingLine } from "./KinPageLine";
import { kinPeoplePickAtom } from "./kinPeoplePickerState";
import { KinPicturesHost } from "./kinPictures";
import { KinProfileSheetGate } from "./KinProfileSheetGate";
import { KinRecentChats, useKinHasRecentChats } from "./KinRecentChats";
import { openKinSettings } from "./kinSettingsAddress";
import { KinComputerAttention, KinSettingsIcon } from "./KinSettingsIcon";
import { KinShellPhoneBar } from "./KinShellPhoneBar";
import { KIN_MAIN_ID } from "./KinSidebar";
import { useKinSignedOutHost } from "./kinSignedOutHostState";
import { KinUpdatedLine } from "./KinUpdatedLine";
import { KinWaitingBody } from "./KinWaitingPage";
import { kinWaitingWatcher } from "./kinWaitingWatcher";
import { closeKinImportFile, kinImportFileAtom } from "./engine/importFile";
import { kinEngineQuickAddAtom } from "./engine/useEngineSearch";
import { KIN_SETTINGS_TITLE, KinSettingsModalHost } from "./settings/KinSettingsModalFrame";
import { useKinHost } from "./useKinHost";

const KinAgentPageHost = kinLazy(() =>
  import("./KinAgentPage").then((module) => ({ default: module.KinAgentPageHost })),
);
const KinLeadDialogHost = kinLazy(() =>
  import("./KinLeadDialog").then((module) => ({ default: module.KinLeadDialogHost })),
);
const KinGroupDialogHost = kinLazy(() =>
  import("./KinGroupDialog").then((module) => ({ default: module.KinGroupDialogHost })),
);
const EngineQuickAddHost = kinLazy(() =>
  import("./engine/EngineQuickAddDialog").then((module) => ({
    default: module.EngineQuickAddHost,
  })),
);
const KinPeoplePickerLazy = kinLazy(() =>
  import("./KinPeopleChat").then((module) => ({ default: module.KinPeoplePickerHost })),
);
const EngineImportFileHost = kinLazy(() =>
  import("./engine/EngineImportFile").then((module) => ({ default: module.EngineImportFileHost })),
);
const KinConnectServer = kinLazy(() =>
  import("./KinConnectServer").then((module) => ({ default: module.KinConnectServer })),
);
const KinSignedOutHost = kinLazy(() =>
  import("./KinConnectServer").then((module) => ({ default: module.KinSignedOutHost })),
);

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
  const engineQuickAdd = useAtomValue(kinEngineQuickAddAtom);
  const importing = useAtomValue(kinImportFileAtom);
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
      <KinLazy
        line
        fallback={<KinLoadingLine />}
        onDismiss={() => appAtomRegistry.set(kinEngineQuickAddAtom, null)}
      >
        {engineQuickAdd === null ? null : <EngineQuickAddHost />}
      </KinLazy>
      <KinLazy line fallback={<KinLoadingLine />} onDismiss={closeKinImportFile}>
        {importing === null ? null : <EngineImportFileHost />}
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

/** Kin's page: the open chat or Space. Navigation and chats live in `KinSidebar`. */
export function KinPage() {
  startKinOutbox();
  kinWaitingWatcher.start();
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <span id={KIN_MAIN_ID} tabIndex={-1} className="outline-none" />
      <KinUpdatedLine otherwise={<KinAlertNotice />} />
      <Outlet />
      <KinShellPhoneBar />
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

function KinHomeLanding(props: KinWorkTarget) {
  const gt = useGT();
  const hasRecentChats = useKinHasRecentChats(props);
  const first = useKinFirstAgent(props);
  if (first !== null)
    return (
      <div data-kin-first-agent="" className="flex flex-1 flex-col">
        <KinFirstAgentLine environmentId={props.environmentId} first={first} />
      </div>
    );
  return (
    // An unfinished set-up list and "All caught up" never stand together.
    <div className="contents has-[[data-kin-setup]]:[&_[data-kin-caught-up]]:hidden">
      <KinWaitingBody
        {...props}
        showHeading
        hideEmptyOnNarrow
        above={
          <div className="flex flex-col gap-4 empty:hidden">
            <KinOnboardingCard {...props} />
            <KinFirstSpaceCard {...props} />
          </div>
        }
        emptyDescription={gt`Nothing waiting on you right now. Pick a chat or Space from the sidebar.`}
        hasBelowItems={hasRecentChats}
        below={<KinRecentChats {...props} />}
      />
    </div>
  );
}

/**
 * `/kin` landing: what waits on you first, one clear way to start a Space when none are live yet,
 * and recent chats on wide windows (on narrow windows the full chat list follows below).
 */
export function KinNoChat() {
  const host = useKinHost();
  const target = kinNewLeadTarget(host);
  const signedOut = useKinSignedOutHost(host);
  return (
    <>
      <WorkspacePageHeader
        electron={hasDesktopWindowChrome}
        className="md:border-b md:border-border/70"
      >
        <WorkspaceBreadcrumb ariaLabel="Avalon Flow" className="md:hidden">
          <WorkspaceBreadcrumbItem current>
            <h1 className="truncate">Chats</h1>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
        <div className="ms-auto flex items-center gap-1 md:hidden">
          <KinBell place="chats" />
          <KinSettingsButton />
          <KinNewLeadButton />
        </div>
      </WorkspacePageHeader>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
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
          <KinHomeLanding environmentId={target.environmentId} orgId={target.orgId} />
        )}
        <nav
          aria-label="Avalon Flow chats"
          className="px-2 pb-2 md:hidden [[data-kin-first-agent]~&]:hidden"
        >
          <KinChatList />
        </nav>
      </div>
    </>
  );
}
