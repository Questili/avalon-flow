import { AddProjectToMachineDialogHost } from "../components/AddProjectToMachineDialog";
import { GuestShareDialogHost } from "../components/chat/GuestShareControls";
import { ThreadHandoffDialogHost } from "../components/chat/ThreadHandoffDialog";
import { ThreadWorkspaceDialogHost } from "../components/chat/ThreadWorkspaceDialog";
import { ConnectOnboardingDialog } from "../components/cloud/ConnectOnboardingDialog";
import { RelayClientInstallDialog } from "../components/cloud/RelayClientInstallDialog";
import { CustomSnoozeDialogHost } from "../components/CustomSnoozeDialog";
import { SnapShotCoordinator } from "../components/desktop/SnapShotCoordinator";
import { DevReplayHost } from "../components/DevReplayHost";
import { UseInAnotherAppDialogHost } from "../components/mcp/UseInAnotherAppDialog";
import { ProjectCloneToastCoordinator } from "../components/ProjectCloneToastCoordinator";
import { ReopenClosedViewShortcut } from "../components/ReopenClosedViewShortcut";
import { ChatGptWelcomeCoordinator } from "../components/settings/ChatGptWelcomeCoordinator";
import { WorktreeLayoutApprovalDialogHost } from "../components/WorktreeLayoutApprovalDialogHost";

/** T3's hosts that only a coding screen opens; `KinCodingHosts` loads them with the first one. */
export function T3CodingHosts(props: { readonly primaryEnvironmentAuthenticated: boolean }) {
  return (
    <>
      <ChatGptWelcomeCoordinator />
      <RelayClientInstallDialog />
      <ConnectOnboardingDialog />
      <SnapShotCoordinator />
      <ReopenClosedViewShortcut />
      <WorktreeLayoutApprovalDialogHost />
      <CustomSnoozeDialogHost />
      <GuestShareDialogHost />
      <ThreadHandoffDialogHost />
      <ThreadWorkspaceDialogHost />
      <ProjectCloneToastCoordinator />
      <AddProjectToMachineDialogHost />
      <UseInAnotherAppDialogHost />
      {import.meta.env.DEV && props.primaryEnvironmentAuthenticated ? <DevReplayHost /> : null}
    </>
  );
}
