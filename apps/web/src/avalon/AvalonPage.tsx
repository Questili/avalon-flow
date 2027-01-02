import { useAtomValue } from "@effect/atom-react";
import { AVALON_HOME } from "@t3tools/client-runtime/avalon/avalonHome";
import { AVALON_READY_MADE_COPY } from "@t3tools/client-runtime/avalon/engine/readyMade";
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
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import { useMessages } from "gt-react";

import { Button } from "../components/ui/button";
import { SidebarInset, useSidebar } from "../components/ui/sidebar";
import { toastManager } from "../components/ui/toast";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useEnvironmentScope } from "../state/session";
import { AvalonChatList } from "./AvalonChatList";
import { avalonClient } from "./avalonClient";
import { AvalonDesktopAlerts } from "./AvalonDesktopAlerts";
import { hasDesktopWindowChrome } from "./avalonDesktopWindow";
import { AvalonFilePreviewHost } from "./AvalonFilePreview";
import { AvalonFirstAgentLine, AvalonFirstAgentRow, useAvalonFirstAgent } from "./AvalonFirstAgent";
import { AVALON_MAIN_ID } from "./avalonFocus";
import { avalonGroupFormAtom } from "./avalonGroupForm";
import { AvalonLazy, avalonLazy } from "./AvalonLazy";
import { avalonLeadFormAtom } from "./avalonLeadForm";
import { AvalonNewLeadButton, avalonNewLeadTarget } from "./AvalonNewLeadButton";
import { AvalonAlertNotice, AvalonMessageAlerts } from "./AvalonNotifications";
import {
  avalonAiAccountsAtom,
  avalonNewSpaceAtom,
  useAvalonSpaceAskSends,
  useAvalonTellChief,
} from "./avalonNavSpaces";
import { AvalonOwnerNameGate } from "./AvalonOwnerNameGate";
import { AvalonPhoneBell } from "./AvalonPhoneBell";
import { startAvalonOutbox } from "./avalonOutbox";
import { AvalonLoadingLine } from "./AvalonPageLine";
import { avalonPeoplePickAtom } from "./avalonPeoplePickerState";
import { AvalonPicturesHost } from "./avalonPictures";
import { AvalonProfileSheetGate } from "./AvalonProfileSheetGate";
import { AvalonScreenBoundary } from "./AvalonScreenBoundary";
import { openAvalonSettings } from "./avalonSettingsAddress";
import { AvalonComputerAttention, AvalonSettingsIcon } from "./AvalonSettingsIcon";
import { AvalonShellPhoneBar } from "./AvalonShellPhoneBar";
import { AvalonUndoCompany } from "./AvalonUndoCompany";
import { AvalonUpdatedLine } from "./AvalonUpdatedLine";
import { AvalonHomePage } from "./AvalonWaitingPage";
import { avalonWaitingWatcher } from "./avalonWaitingWatcher";
import { closeAvalonImportFile, avalonImportFileAtom } from "./engine/importFile";
import { avalonEngineHooks } from "./engine/avalonEngineHooks";
import { avalonEngineQuickAddAtom } from "./engine/engineSearchHooks";
import {
  AVALON_SETTINGS_TITLE,
  AvalonSettingsModalHost,
} from "./settings/AvalonSettingsModalFrame";
import { SpaceHeading, SpaceRowSkeletons } from "./space/surfaces";
import { AvalonTeammateFirstStep } from "./AvalonTeammateFirstStep";
import { avalonHostKeptTarget, useAvalonHost } from "./useAvalonHost";
import { useAvalonOwnerLevel } from "./useAvalonOwnerLevel";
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
const NewSpaceDialog = avalonLazy(() =>
  import("./engine/build/NewSpaceDialog").then((module) => ({ default: module.NewSpaceDialog })),
);
const ReadyMadeSpaces = avalonLazy(() =>
  import("./engine/build/ReadyMadeSpaces").then((module) => ({ default: module.ReadyMadeSpaces })),
);
const AvalonAiAccountDialog = avalonLazy(() =>
  import("./AvalonAiAccountDialog").then((module) => ({ default: module.AvalonAiAccountDialog })),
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
  const newSpace = useAtomValue(avalonNewSpaceAtom);
  const aiAccounts = useAtomValue(avalonAiAccountsAtom);
  return (
    <>
      <AvalonLazy
        line
        fallback={<AvalonLoadingLine />}
        onDismiss={() => appAtomRegistry.set(avalonNewSpaceAtom, null)}
      >
        {newSpace === null ? null : <NewSpaceDialog />}
      </AvalonLazy>
      <AvalonLazy
        line
        fallback={<AvalonLoadingLine />}
        onDismiss={() => appAtomRegistry.set(avalonAiAccountsAtom, null)}
      >
        {aiAccounts === null ? null : <AvalonAiAccountDialog />}
      </AvalonLazy>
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
      <AvalonScreenBoundary page>
        <Outlet />
      </AvalonScreenBoundary>
      <AvalonShellPhoneBar />
      <AvalonDialogsWhenOpen />
      <AvalonUndoCompany />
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

/** Sends what waited for the first agent once it is there, and says whether anything waits. */
function useSendsWaitingAsk(target: AvalonWorkTarget, onFailed?: (problem: string) => void) {
  const tellChief = useAvalonTellChief(target);
  return useAvalonSpaceAskSends(
    target,
    tellChief === null
      ? null
      : (words) => {
          // Somebody else may have signed the account in while this one's sheet was open.
          appAtomRegistry.set(avalonAiAccountsAtom, null);
          return tellChief(words);
        },
    useMessages(),
    onFailed,
  );
}

const sayNotSent = (problem: string) => void toastManager.add({ type: "error", title: problem });

/** Until a company keeps something here, its Home is where a Space starts. After that it is Home. */
function AvalonCompanyLanding(props: AvalonWorkTarget) {
  const m = useMessages();
  const read = avalonEngineHooks.useAvalonEngineSpaces(props);
  const owner = useAvalonOwnerLevel(props.environmentId);
  const none = read._tag === "ready" && read.value.spaces.length === 0;
  const starts = none && owner;
  // Until there is a Space, the box they came from is on this page and says it.
  const waiting = useSendsWaitingAsk(props, starts ? undefined : sayNotSent);
  const canSignIn = useEnvironmentScope(props.environmentId, AuthProvidersManageScope);
  const first = useAvalonFirstAgent(props, starts || waiting || read._tag === "loading");
  const uses = read._tag === "ready" && !none;
  if (
    first !== null &&
    read._tag !== "loading" &&
    !uses &&
    (!starts || (waiting && first._tag === "failed"))
  )
    return <AvalonFirstAgentLine {...props} first={first} />;
  const readyMade = (
    <AvalonLazy fallback={<SpaceRowSkeletons rows={5} />}>
      <ReadyMadeSpaces
        withDrafts={starts}
        target={props}
        onLook={(one) => appAtomRegistry.set(avalonNewSpaceAtom, { ...props, look: one.space })}
        onDone={() => undefined}
      />
    </AvalonLazy>
  );
  if (uses)
    return (
      <div className="group/landing contents has-[[data-avalon-setup]]:[&_[data-avalon-caught-up]]:hidden">
        <AvalonHomePage
          actions={narrowSettings}
          above={
            <>
              <div className="empty:hidden">
                {/* Anyone else can use the Spaces here, and has nothing to press. */}
                {first === null || (first._tag === "account" && !canSignIn) ? null : (
                  <AvalonFirstAgentRow target={props} first={first} />
                )}
                <AvalonTeammateFirstStep {...props} />
              </div>
              {first !== null && first._tag !== "making" && owner ? (
                // Still setting up: with nothing waiting, Home goes on offering the other Spaces.
                <section
                  aria-label={m(AVALON_READY_MADE_COPY.newSpace)}
                  data-avalon-setup=""
                  className="hidden flex-col gap-2 group-has-[[data-avalon-caught-up]]/landing:flex"
                >
                  <SpaceHeading className="px-1" title={m(AVALON_READY_MADE_COPY.newSpace)} />
                  {readyMade}
                </section>
              ) : null}
            </>
          }
        />
      </div>
    );
  return (
    // "All caught up" is for a company in use, and says nothing before it is known to be one.
    <div className="contents [&_[data-avalon-caught-up]]:hidden">
      <AvalonHomePage
        actions={narrowSettings}
        starts={starts}
        above={
          starts ? (
            <div className="flex flex-col gap-4">
              {/* Anyone else reads who to ask under the box below. */}
              {first?._tag === "account" && canSignIn ? (
                <AvalonFirstAgentRow target={props} first={first} />
              ) : null}
              <p className="px-1 text-pretty text-sm text-muted-foreground">
                {m(AVALON_HOME.startSays)}
              </p>
              {readyMade}
            </div>
          ) : none ? (
            <div className="flex flex-col gap-4">
              <p className="px-1 text-sm text-muted-foreground">
                {m(AVALON_READY_MADE_COPY.ownersAdd)}
              </p>
              <AvalonTeammateFirstStep {...props} />
            </div>
          ) : null
        }
      />
    </div>
  );
}

/** Over the chats until the first agent is there, which is made here as on Home. */
function AvalonChatsFirstAgent(props: AvalonWorkTarget) {
  useSendsWaitingAsk(props, sayNotSent);
  const first = useAvalonFirstAgent(props, true);
  return first === null ? null : (
    <div className="px-1 py-2">
      <AvalonFirstAgentRow target={props} first={first} />
    </div>
  );
}

/** The chat list as a page, for a narrow window. A wide one has it in the sidebar. */
export function AvalonChatsPage() {
  const { isMobile } = useSidebar();
  const target = avalonNewLeadTarget(useAvalonHost());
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
          <AvalonPhoneBell />
          <AvalonSettingsButton />
          <AvalonNewLeadButton />
        </div>
      </WorkspacePageHeader>
      <nav aria-label="Avalon Flow chats" className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {target === null ? null : (
          <AvalonChatsFirstAgent environmentId={target.environmentId} orgId={target.orgId} />
        )}
        <AvalonChatList />
      </nav>
    </>
  );
}
