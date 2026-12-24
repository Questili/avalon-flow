import { useAtomValue } from "@effect/atom-react";
import { AVALON_HOST_STATUS_COPY } from "@t3tools/client-runtime/avalon/avalonHostStatus";
import { useAvalonComputerAttention } from "@t3tools/client-runtime/avalon/react/useAvalonComputerAttention";
import {
  Navigate,
  Outlet,
  useNavigate,
  useParams,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import { useMessages } from "gt-react";

import { Button } from "../components/ui/button";
import { SidebarInset, useSidebar } from "../components/ui/sidebar";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { AvalonChatList } from "./AvalonChatList";
import { avalonClient } from "./avalonClient";
import { AvalonDesktopAlerts } from "./AvalonDesktopAlerts";
import { hasDesktopWindowChrome } from "./avalonDesktopWindow";
import { AvalonFilePreviewHost } from "./AvalonFilePreview";
import { AvalonFirstAgentLine, useAvalonFirstAgent } from "./AvalonFirstAgent";
import { AvalonFirstSpaceCard } from "./AvalonFirstSpaceCard";
import { avalonGroupFormAtom } from "./avalonGroupForm";
import { AvalonLazy, avalonLazy } from "./AvalonLazy";
import { avalonLeadFormAtom } from "./avalonLeadForm";
import { AvalonNewLeadButton, avalonNewLeadTarget } from "./AvalonNewLeadButton";
import { AvalonAlertNotice, AvalonMessageAlerts } from "./AvalonNotifications";
import { AvalonOnboardingCard } from "./AvalonOnboardingCard";
import { AvalonOwnerNameGate } from "./AvalonOwnerNameGate";
import { startAvalonOutbox } from "./avalonOutbox";
import { AvalonLoadingLine } from "./AvalonPageLine";
import { avalonPeoplePickAtom } from "./avalonPeoplePickerState";
import { AvalonPicturesHost } from "./avalonPictures";
import { AvalonProfileSheetGate } from "./AvalonProfileSheetGate";
import { openAvalonSettings } from "./avalonSettingsAddress";
import { AvalonComputerAttention, AvalonSettingsIcon } from "./AvalonSettingsIcon";
import { AvalonShellPhoneBar } from "./AvalonShellPhoneBar";
import { AVALON_MAIN_ID } from "./AvalonSidebar";
import { AvalonUpdatedLine } from "./AvalonUpdatedLine";
import { AvalonHomePage } from "./AvalonWaitingPage";
import { avalonWaitingWatcher } from "./avalonWaitingWatcher";
import { closeAvalonImportFile, avalonImportFileAtom } from "./engine/importFile";
import { avalonEngineQuickAddAtom } from "./engine/engineSearchHooks";
import {
  AVALON_SETTINGS_TITLE,
  AvalonSettingsModalHost,
} from "./settings/AvalonSettingsModalFrame";
import { avalonHostKeptTarget, useAvalonHost } from "./useAvalonHost";
import type { AvalonWorkTarget } from "./useAvalonWork";

const AvalonAgentPageHost = avalonLazy(() =>
  import("./AvalonAgentPage").then((module) => ({ default: module.AvalonAgentPageHost })),
);
const AvalonLeadDialogHost = avalonLazy(() =>
  import("./AvalonLeadDialog").then((module) => ({ default: module.AvalonLeadDialogHost })),
);
const AvalonGroupDialogHost = avalonLazy(() =>
  import("./AvalonGroupDialog").then((module) => ({ default: module.AvalonGroupDialogHost })),
);
const EngineQuickAddHost = avalonLazy(() =>
  import("./engine/EngineQuickAddDialog").then((module) => ({
    default: module.EngineQuickAddHost,
  })),
);
const AvalonPeoplePickerLazy = avalonLazy(() =>
  import("./AvalonPeopleChat").then((module) => ({ default: module.AvalonPeoplePickerHost })),
);
const EngineImportFileHost = avalonLazy(() =>
  import("./engine/EngineImportFile").then((module) => ({ default: module.EngineImportFileHost })),
);

function AvalonPeoplePickerGate() {
  const target = useAtomValue(avalonPeoplePickAtom);
  if (target === null) return null;
  return (
    <AvalonLazy
      line
      fallback={<AvalonLoadingLine />}
      onDismiss={() => appAtomRegistry.set(avalonPeoplePickAtom, null)}
    >
      <AvalonPeoplePickerLazy />
    </AvalonLazy>
  );
}

export function AvalonDialogsWhenOpen() {
  const opensAgent = useSearch({
    from: "/_chat/avalon",
    select: (search) => search.agent !== undefined,
  });
  const navigate = useNavigate();
  const lead = useAtomValue(avalonLeadFormAtom);
  const group = useAtomValue(avalonGroupFormAtom);
  const engineQuickAdd = useAtomValue(avalonEngineQuickAddAtom);
  const importing = useAtomValue(avalonImportFileAtom);
  return (
    <>
      <AvalonLazy
        line
        fallback={<AvalonLoadingLine />}
        onDismiss={() => appAtomRegistry.set(avalonLeadFormAtom, null)}
      >
        {lead === null ? null : <AvalonLeadDialogHost />}
      </AvalonLazy>
      <AvalonLazy
        line
        fallback={<AvalonLoadingLine />}
        onDismiss={() =>
          void navigate({ to: ".", search: ({ agent: _closed, ...rest }) => rest, replace: true })
        }
      >
        {opensAgent ? <AvalonAgentPageHost /> : null}
      </AvalonLazy>
      <AvalonLazy
        line
        fallback={<AvalonLoadingLine />}
        onDismiss={() => appAtomRegistry.set(avalonGroupFormAtom, null)}
      >
        {group === null ? null : <AvalonGroupDialogHost />}
      </AvalonLazy>
      <AvalonLazy
        line
        fallback={<AvalonLoadingLine />}
        onDismiss={() => appAtomRegistry.set(avalonEngineQuickAddAtom, null)}
      >
        {engineQuickAdd === null ? null : <EngineQuickAddHost />}
      </AvalonLazy>
      <AvalonLazy line fallback={<AvalonLoadingLine />} onDismiss={closeAvalonImportFile}>
        {importing === null ? null : <EngineImportFileHost />}
      </AvalonLazy>
    </>
  );
}

function AvalonSettingsButton() {
  const router = useRouter();
  const target = avalonNewLeadTarget(useAvalonHost());
  const attention = useAvalonComputerAttention(avalonClient, target);
  const m = useMessages();
  if (target === null) return null;
  return (
    <Button
      size="icon-xs"
      variant="ghost"
      aria-label={attention ? m(AVALON_HOST_STATUS_COPY.settingsAttention) : AVALON_SETTINGS_TITLE}
      onClick={() => openAvalonSettings(router.history)}
    >
      <AvalonComputerAttention value={attention}>
        <AvalonSettingsIcon />
      </AvalonComputerAttention>
    </Button>
  );
}

/** Avalon's page: the open chat or Space. Navigation and chats live in `AvalonSidebar`. */
export function AvalonPage() {
  startAvalonOutbox();
  avalonWaitingWatcher.start();
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <span id={AVALON_MAIN_ID} tabIndex={-1} className="outline-none" />
      <AvalonUpdatedLine otherwise={<AvalonAlertNotice />} />
      <Outlet />
      <AvalonShellPhoneBar />
      <AvalonDialogsWhenOpen />
      <AvalonPicturesHost />
      <AvalonFilePreviewHost />
      <AvalonProfileSheetGate />
      <AvalonPeoplePickerGate />
      <AvalonOwnerNameGate />
      <AvalonMessageAlerts />
      <AvalonDesktopAlerts />
      <AvalonSettingsModalHost />
    </SidebarInset>
  );
}

/** The gear, where there is no sidebar corner for it. */
const narrowSettings = (
  <span className="contents md:hidden">
    <AvalonSettingsButton />
  </span>
);

/** `/avalon`: Home, with a new company's first steps over what needs the person. */
export function AvalonHome() {
  const host = useAvalonHost();
  const named = useParams({ strict: false }).environmentId;
  const shown = avalonHostKeptTarget(host)?.environmentId;
  const target = avalonNewLeadTarget(host);
  // Home became another company's: the address stops naming the first, which closes its agent's page.
  if (named !== undefined && shown !== undefined && named !== shown)
    return <Navigate to="/avalon" search={({ agent: _closed, ...rest }) => rest} replace />;
  return target === null ? (
    <AvalonHomePage actions={narrowSettings} />
  ) : (
    <AvalonCompanyLanding environmentId={target.environmentId} orgId={target.orgId} />
  );
}

function AvalonCompanyLanding(props: AvalonWorkTarget) {
  const first = useAvalonFirstAgent(props);
  if (first !== null)
    return <AvalonFirstAgentLine environmentId={props.environmentId} first={first} />;
  return (
    // An unfinished set-up list and "All caught up" never stand together.
    <div className="contents has-[[data-avalon-setup]]:[&_[data-avalon-caught-up]]:hidden">
      <AvalonHomePage
        actions={narrowSettings}
        above={
          <div className="flex flex-col gap-4 empty:hidden">
            <AvalonOnboardingCard {...props} />
            <AvalonFirstSpaceCard {...props} />
          </div>
        }
      />
    </div>
  );
}

/** The chat list as a page, for a narrow window. A wide one has it in the sidebar. */
export function AvalonChatsPage() {
  const { isMobile } = useSidebar();
  if (!isMobile) return <Navigate to="/avalon" replace />;
  return (
    <>
      <WorkspacePageHeader electron={hasDesktopWindowChrome}>
        <WorkspaceBreadcrumb ariaLabel="Avalon Flow">
          <WorkspaceBreadcrumbItem current>
            <h1 className="truncate">Chats</h1>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
        <div className="ms-auto flex items-center gap-1">
          <AvalonSettingsButton />
          <AvalonNewLeadButton />
        </div>
      </WorkspacePageHeader>
      <nav aria-label="Avalon Flow chats" className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        <AvalonChatList />
      </nav>
    </>
  );
}
