import { useAtomValue } from "@effect/atom-react";
import { Outlet, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { AVALON_HOST_STATUS_COPY } from "@t3tools/client-runtime/avalon/avalonHostStatus";
import { useAvalonComputerAttention } from "@t3tools/client-runtime/avalon/react/useAvalonComputerAttention";
import { AvalonComputerAttention, AvalonSettingsIcon } from "./AvalonSettingsIcon";
import { avalonClient } from "./avalonClient";

import { Button } from "../components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { SidebarInset } from "../components/ui/sidebar";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { AvalonDesktopAlerts } from "./AvalonDesktopAlerts";
import { hasDesktopWindowChrome } from "./avalonDesktopWindow";
import { AvalonPhoneBar } from "./AvalonPhoneBar";
import { AVALON_MAIN_ID } from "./AvalonSidebar";
import { AvalonChatList } from "./AvalonChatList";
import { useAvalonSignedOutHost } from "./avalonSignedOutHostState";
import { AvalonNewLeadButton, avalonNewLeadTarget } from "./AvalonNewLeadButton";
import { avalonLazy, AvalonLazy } from "./AvalonLazy";
import { AvalonLoadingLine } from "./AvalonPageLine";
import { startAvalonOutbox } from "./avalonOutbox";
import { AvalonPicturesHost } from "./avalonPictures";
import { AvalonFilePreviewHost } from "./AvalonFilePreview";
import { avalonPeoplePickAtom } from "./avalonPeoplePickerState";
import { AvalonProfileSheetGate } from "./AvalonProfileSheetGate";
import { AvalonAlertNotice, AvalonMessageAlerts } from "./AvalonNotifications";
import { AvalonOnboardingCard } from "./AvalonOnboardingCard";
import { AvalonTodayDueSection, useAvalonTodayDue } from "./AvalonToday";
import { AvalonUpdatedLine } from "./AvalonUpdatedLine";
import { AvalonWaitingBody } from "./AvalonWaitingPage";
import { avalonGroupFormAtom } from "./avalonGroupForm";
import { avalonLeadFormAtom } from "./avalonLeadForm";
import { openAvalonSettings } from "./avalonSettingsAddress";
import {
  AVALON_SETTINGS_TITLE,
  AvalonSettingsModalHost,
} from "./settings/AvalonSettingsModalFrame";
import { useAvalonHost } from "./useAvalonHost";
import type { AvalonWorkTarget } from "./useAvalonWork";
import { avalonWaitingWatcher } from "./avalonWaitingWatcher";

const AvalonAgentPageHost = avalonLazy(() =>
  import("./AvalonAgentPage").then((module) => ({ default: module.AvalonAgentPageHost })),
);
const AvalonLeadDialogHost = avalonLazy(() =>
  import("./AvalonLeadDialog").then((module) => ({ default: module.AvalonLeadDialogHost })),
);
const AvalonGroupDialogHost = avalonLazy(() =>
  import("./AvalonGroupDialog").then((module) => ({ default: module.AvalonGroupDialogHost })),
);
const AvalonPeoplePickerLazy = avalonLazy(() =>
  import("./AvalonPeopleChat").then((module) => ({ default: module.AvalonPeoplePickerHost })),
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

/** Avalon's page: the open chat. The chat list is the app sidebar (see `AvalonSidebar`). */
export function AvalonPage() {
  startAvalonOutbox();
  avalonWaitingWatcher.start();
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <span id={AVALON_MAIN_ID} tabIndex={-1} className="outline-none" />
      <AvalonUpdatedLine otherwise={<AvalonAlertNotice />} />
      <Outlet />
      <AvalonPhoneBar />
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
  const due = useAvalonTodayDue(props);
  return (
    <AvalonWaitingBody
      {...props}
      showHeading
      hideEmptyOnNarrow
      above={<AvalonOnboardingCard {...props} />}
      emptyDescription={gt`Nothing waiting on you right now. Pick a chat or Space from the sidebar.`}
      hasBelowItems={due.shows}
      below={<AvalonTodayDueSection {...props} due={due} />}
    />
  );
}

/**
 * Avalon with no chat open: Waiting on you directly, followed by Today's due tasks when present, or
 * a calm centered empty state when caught up. A narrow window has no sidebar beside the page, so
 * the chat list follows here; a wide one already shows the list in the sidebar.
 */
export function AvalonNoChat() {
  const host = useAvalonHost();
  const target = avalonNewLeadTarget(host);
  const signedOut = useAvalonSignedOutHost(host);
  return (
    <>
      <WorkspacePageHeader
        electron={hasDesktopWindowChrome}
        // A wide window's landing sits on the space canvas under this bar.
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
