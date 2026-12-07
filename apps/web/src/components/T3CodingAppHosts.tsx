import { DesktopAppActivationCoordinator } from "./desktop/DesktopAppActivationCoordinator";
import { DesktopWebLinkCoordinator } from "./desktop/DesktopWebLinkCoordinator";
import { RunningThreadKeepAlive } from "./desktop/RunningThreadKeepAlive";
import { SshPasswordPromptDialog } from "./desktop/SshPasswordPromptDialog";
import { SnapShotCoordinator } from "./desktop/SnapShotCoordinator";
import { RelayClientInstallDialog } from "./cloud/RelayClientInstallDialog";
import { ConnectOnboardingDialog } from "./cloud/ConnectOnboardingDialog";
import { ReopenClosedViewShortcut } from "./ReopenClosedViewShortcut";
import { ConfirmDialogHost } from "./ConfirmDialogHost";
import { WorktreeLayoutApprovalDialogHost } from "./WorktreeLayoutApprovalDialogHost";
import { CustomSnoozeDialogHost } from "./CustomSnoozeDialog";
import { GuestShareDialogHost } from "./chat/GuestShareControls";
import { ThreadHandoffDialogHost } from "./chat/ThreadHandoffDialog";
import { ThreadWorkspaceDialogHost } from "./chat/ThreadWorkspaceDialog";
import { ProjectCloneToastCoordinator } from "./ProjectCloneToastCoordinator";
import { ConnectDeviceApprovalCoordinator } from "./ConnectDeviceApprovalCoordinator";
import { AddProjectToMachineDialogHost } from "./AddProjectToMachineDialog";
import { UseInAnotherAppDialogHost } from "./mcp/UseInAnotherAppDialog";
import { DevReplayHost } from "./DevReplayHost";
import { ChatGptWelcomeCoordinator } from "./settings/ChatGptWelcomeCoordinator";
import { ThemeEditorHost } from "./settings/ThemeEditorHost";
import { isElectron } from "../env";

export function T3CodingAppHosts(props: {
  readonly primaryEnvironmentAuthenticated: boolean;
  readonly localEnvironmentDisabled: boolean;
}) {
  const { primaryEnvironmentAuthenticated, localEnvironmentDisabled } = props;
  return (
    <>
      <ChatGptWelcomeCoordinator />
      {primaryEnvironmentAuthenticated || localEnvironmentDisabled ? (
        <>
          <DesktopAppActivationCoordinator />
          <DesktopWebLinkCoordinator />
        </>
      ) : null}
      {isElectron ? <RunningThreadKeepAlive /> : null}
      <RelayClientInstallDialog />
      <ConnectOnboardingDialog />
      <SshPasswordPromptDialog />
      <SnapShotCoordinator />
      <ReopenClosedViewShortcut />
      <ConfirmDialogHost />
      <WorktreeLayoutApprovalDialogHost />
      <CustomSnoozeDialogHost />
      <GuestShareDialogHost />
      <ThreadHandoffDialogHost />
      <ThreadWorkspaceDialogHost />
      <ProjectCloneToastCoordinator />
      <ConnectDeviceApprovalCoordinator />
      <AddProjectToMachineDialogHost />
      <UseInAnotherAppDialogHost />
      {import.meta.env.DEV && primaryEnvironmentAuthenticated ? <DevReplayHost /> : null}
      <ThemeEditorHost />
    </>
  );
}
