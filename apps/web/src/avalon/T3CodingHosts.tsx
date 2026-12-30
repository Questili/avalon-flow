import { AddProjectToMachineDialogHost } from "../components/AddProjectToMachineDialog";
import { GuestShareDialogHost } from "../components/chat/GuestShareControls";
import { ThreadHandoffDialogHost } from "../components/chat/ThreadHandoffDialog";
import { ThreadWorkspaceDialogHost } from "../components/chat/ThreadWorkspaceDialog";
import { ConnectOnboardingDialogHost } from "../components/cloud/ConnectOnboardingDialogHost";
import { DesktopHostRequestNotice } from "../components/cloud/HostRequests";
import { RelayClientInstallDialog } from "../components/cloud/RelayClientInstallDialog";
import { DevReplayHost } from "../components/DevReplayHost";
import { ProjectCloneToastCoordinator } from "../components/ProjectCloneToastCoordinator";
import { ReopenClosedViewShortcut } from "../components/ReopenClosedViewShortcut";
import { ChatGptWelcomeCoordinator } from "../components/settings/ChatGptWelcomeCoordinator";
import { WorktreeLayoutApprovalDialogHost } from "../components/WorktreeLayoutApprovalDialogHost";
import { isElectron } from "../env";

/** T3's hosts that only a coding screen opens; `AvalonCodingHosts` loads them with the first one (and the desktop's capture coordinator on its own). */
export function T3CodingHosts(props: { readonly primaryEnvironmentAuthenticated: boolean }) {
  return (
    <>
      <ChatGptWelcomeCoordinator />
      <RelayClientInstallDialog />
      <ConnectOnboardingDialogHost />
      <ReopenClosedViewShortcut />
      <WorktreeLayoutApprovalDialogHost />
      <GuestShareDialogHost />
      <ThreadHandoffDialogHost />
      <ThreadWorkspaceDialogHost />
      <ProjectCloneToastCoordinator />
      {isElectron ? <DesktopHostRequestNotice /> : null}
      <AddProjectToMachineDialogHost />
      {import.meta.env.DEV && props.primaryEnvironmentAuthenticated ? <DevReplayHost /> : null}
    </>
  );
}
