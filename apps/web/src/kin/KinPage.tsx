import { useAtomValue } from "@effect/atom-react";
import { KIN_HOST_STATUS_COPY } from "@t3tools/client-runtime/kin/kinHostStatus";
import { useKinComputerAttention } from "@t3tools/client-runtime/kin/react/useKinComputerAttention";
import { Navigate, Outlet, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { useMessages } from "gt-react";

import { Button } from "../components/ui/button";
import { SidebarInset, useSidebar } from "../components/ui/sidebar";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { appAtomRegistry } from "../rpc/atomRegistry";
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
import { KinOwnerNameGate } from "./KinOwnerNameGate";
import { startKinOutbox } from "./kinOutbox";
import { KinLoadingLine } from "./KinPageLine";
import { kinPeoplePickAtom } from "./kinPeoplePickerState";
import { KinPicturesHost } from "./kinPictures";
import { KinProfileSheetGate } from "./KinProfileSheetGate";
import { openKinSettings } from "./kinSettingsAddress";
import { KinComputerAttention, KinSettingsIcon } from "./KinSettingsIcon";
import { KinShellPhoneBar } from "./KinShellPhoneBar";
import { KIN_MAIN_ID } from "./KinSidebar";
import { KinUpdatedLine } from "./KinUpdatedLine";
import { KinHomePage } from "./KinWaitingPage";
import { kinWaitingWatcher } from "./kinWaitingWatcher";
import { closeKinImportFile, kinImportFileAtom } from "./engine/importFile";
import { kinEngineQuickAddAtom } from "./engine/engineSearchHooks";
import { KIN_SETTINGS_TITLE, KinSettingsModalHost } from "./settings/KinSettingsModalFrame";
import { useKinHost } from "./useKinHost";
import type { KinWorkTarget } from "./useKinWork";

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
      <KinOwnerNameGate />
      <KinMessageAlerts />
      <KinDesktopAlerts />
      <KinSettingsModalHost />
    </SidebarInset>
  );
}

/** The gear, where there is no sidebar corner for it. */
const narrowSettings = (
  <span className="contents md:hidden">
    <KinSettingsButton />
  </span>
);

/** `/kin`: Home, with a new company's first steps over what needs the person. */
export function KinHome() {
  const target = kinNewLeadTarget(useKinHost());
  return target === null ? (
    <KinHomePage actions={narrowSettings} />
  ) : (
    <KinCompanyLanding environmentId={target.environmentId} orgId={target.orgId} />
  );
}

function KinCompanyLanding(props: KinWorkTarget) {
  const first = useKinFirstAgent(props);
  if (first !== null)
    return <KinFirstAgentLine environmentId={props.environmentId} first={first} />;
  return (
    // An unfinished set-up list and "All caught up" never stand together.
    <div className="contents has-[[data-kin-setup]]:[&_[data-kin-caught-up]]:hidden">
      <KinHomePage
        actions={narrowSettings}
        above={
          <div className="flex flex-col gap-4 empty:hidden">
            <KinOnboardingCard {...props} />
            <KinFirstSpaceCard {...props} />
          </div>
        }
      />
    </div>
  );
}

/** The chat list as a page, for a narrow window. A wide one has it in the sidebar. */
export function KinChatsPage() {
  const { isMobile } = useSidebar();
  if (!isMobile) return <Navigate to="/kin" replace />;
  return (
    <>
      <WorkspacePageHeader electron={hasDesktopWindowChrome}>
        <WorkspaceBreadcrumb ariaLabel="Avalon Flow">
          <WorkspaceBreadcrumbItem current>
            <h1 className="truncate">Chats</h1>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
        <div className="ms-auto flex items-center gap-1">
          <KinSettingsButton />
          <KinNewLeadButton />
        </div>
      </WorkspacePageHeader>
      <nav aria-label="Avalon Flow chats" className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        <KinChatList />
      </nav>
    </>
  );
}
