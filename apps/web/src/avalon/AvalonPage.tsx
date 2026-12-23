import { useAtomValue } from "@effect/atom-react";
import { AVALON_HOST_STATUS_COPY } from "@t3tools/client-runtime/avalon/avalonHostStatus";
import { useAvalonComputerAttention } from "@t3tools/client-runtime/avalon/react/useAvalonComputerAttention";
import type { AvalonScreenTarget as AvalonWorkTarget } from "@t3tools/client-runtime/avalon/avalonScreenReads";
import { Outlet, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";

import { Button } from "../components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { SidebarInset } from "../components/ui/sidebar";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { AvalonChatList } from "./AvalonChatList";
import { avalonClient } from "./avalonClient";
import { AvalonDesktopAlerts } from "./AvalonDesktopAlerts";
import { hasDesktopWindowChrome } from "./avalonDesktopWindow";
import { AvalonFilePreviewHost } from "./AvalonFilePreview";
import { AvalonFirstSpaceCard } from "./AvalonFirstSpaceCard";
import { avalonGroupFormAtom } from "./avalonGroupForm";
import { AvalonLazy, avalonLazy } from "./AvalonLazy";
import { avalonLeadFormAtom } from "./avalonLeadForm";
import { AvalonNewLeadButton, avalonNewLeadTarget } from "./AvalonNewLeadButton";
import { AvalonAlertNotice, AvalonMessageAlerts } from "./AvalonNotifications";
import { AvalonOnboardingCard } from "./AvalonOnboardingCard";
import { startAvalonOutbox } from "./avalonOutbox";
import { AvalonLoadingLine } from "./AvalonPageLine";
import { avalonPeoplePickAtom } from "./avalonPeoplePickerState";
import { AvalonPicturesHost } from "./avalonPictures";
import { AvalonProfileSheetGate } from "./AvalonProfileSheetGate";
import { AvalonRecentChats, useAvalonHasRecentChats } from "./AvalonRecentChats";
import { openAvalonSettings } from "./avalonSettingsAddress";
import { AvalonComputerAttention, AvalonSettingsIcon } from "./AvalonSettingsIcon";
import { AvalonShellPhoneBar } from "./AvalonShellPhoneBar";
import { AVALON_MAIN_ID } from "./AvalonSidebar";
import { useAvalonSignedOutHost } from "./avalonSignedOutHostState";
import { AvalonUpdatedLine } from "./AvalonUpdatedLine";
import { AvalonWaitingBody } from "./AvalonWaitingPage";
import { avalonWaitingWatcher } from "./avalonWaitingWatcher";
import { closeAvalonImportFile, avalonImportFileAtom } from "./engine/importFile";
import { avalonEngineQuickAddAtom } from "./engine/useEngineSearch";
import {
  AVALON_SETTINGS_TITLE,
  AvalonSettingsModalHost,
} from "./settings/AvalonSettingsModalFrame";
import { useAvalonHost } from "./useAvalonHost";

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
const AvalonConnectServer = avalonLazy(() =>
  import("./AvalonConnectServer").then((module) => ({ default: module.AvalonConnectServer })),
);
const AvalonSignedOutHost = avalonLazy(() =>
  import("./AvalonConnectServer").then((module) => ({ default: module.AvalonSignedOutHost })),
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

/** The gear on Chats on a narrow window, where there is no sidebar corner for it. */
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
      <AvalonMessageAlerts />
      <AvalonDesktopAlerts />
      <AvalonSettingsModalHost />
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

function AvalonHomeLanding(props: AvalonWorkTarget) {
  const gt = useGT();
  const hasRecentChats = useAvalonHasRecentChats(props);
  return (
    <AvalonWaitingBody
      {...props}
      showHeading
      showCaughtUpLine
      hideEmptyOnNarrow
      above={
        <div className="flex flex-col gap-4 empty:hidden">
          <AvalonOnboardingCard {...props} />
          <AvalonFirstSpaceCard {...props} />
        </div>
      }
      emptyDescription={gt`Nothing waiting on you right now. Pick a chat or Space from the sidebar.`}
      hasBelowItems={hasRecentChats}
      below={<AvalonRecentChats {...props} />}
    />
  );
}

/**
 * `/avalon` landing: what waits on you first, one clear way to start a Space when none are live yet,
 * and recent chats on wide windows (on narrow windows the full chat list follows below).
 */
export function AvalonNoChat() {
  const host = useAvalonHost();
  const target = avalonNewLeadTarget(host);
  const signedOut = useAvalonSignedOutHost(host);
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
          <AvalonSettingsButton />
          <AvalonNewLeadButton />
        </div>
      </WorkspacePageHeader>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {signedOut !== null ? (
          <div className="contents max-md:hidden">
            <AvalonLazy fallback={<AvalonLoadingLine />}>
              <AvalonSignedOutHost host={signedOut} />
            </AvalonLazy>
          </div>
        ) : host._tag === "none" ? (
          <div className="contents max-md:hidden">
            <AvalonLazy fallback={<AvalonLoadingLine />}>
              <AvalonConnectServer />
            </AvalonLazy>
          </div>
        ) : target === null ? (
          wideOnlyNoChat
        ) : (
          <AvalonHomeLanding environmentId={target.environmentId} orgId={target.orgId} />
        )}
        <nav aria-label="Avalon Flow chats" className="px-2 pb-2 md:hidden">
          <AvalonChatList />
        </nav>
      </div>
    </>
  );
}
