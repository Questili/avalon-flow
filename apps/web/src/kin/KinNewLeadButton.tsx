import { useAtomValue } from "@effect/atom-react";
import type { KinHost } from "@t3tools/client-runtime/kin/kinHost";
import { Atom } from "effect/reactivity";
import { KIN_PEOPLE_CHAT } from "@t3tools/client-runtime/kin/kinPeopleChat";
import { useRouter } from "@tanstack/react-router";
import { MessageSquareIcon, PlusIcon, BotIcon, UserPlusIcon, UsersIcon } from "lucide-react";

import { useMessages } from "gt-react";
import { useState, type ComponentProps, type ReactNode } from "react";

import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { SidebarMenuButton } from "../components/ui/sidebar";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { kinClient } from "./kinClient";
import { openKinPeoplePicker } from "./KinPeopleChat";
import { kinGroupFormAtom } from "./kinGroupForm";
import { kinLeadFormAtom, type KinLeadFormTarget } from "./kinLeadForm";
import { kinLoadOnIntent } from "./kinNextCode";
import { loadKinGroupDialogHost, loadKinLeadDialogHost } from "./KinPage";
import { openKinSettings } from "./kinSettingsAddress";
import { loadKinSettingsModalBody } from "./settings/KinSettingsModalFrame";
import { kinTeamAddRequestAtom } from "./kinTeamForm";
import { kinHostTarget, useKinHost } from "./useKinHost";
import { kinNewChatLabel } from "./kinNewChatLabel";

/** Where a new lead would go: the Kin host and the viewer's organization there. */
export function kinNewLeadTarget(host: KinHost): KinLeadFormTarget | null {
  const target = kinHostTarget(host);
  return target === null ? null : { ...target, lead: null };
}

/** Stands in for the create permission while no Kin host is known. */
export const noKinLeadPermissionAtom = Atom.make(false).pipe(Atom.withLabel("kin:no-lead-create"));

export const openKinLeadForm = (target: KinLeadFormTarget) =>
  appAtomRegistry.set(kinLeadFormAtom, target);

/** As the sidebar's icon buttons, with its tooltip off while the menu it opens is up. */
function NewChatTrigger({
  label,
  tooltipOff,
  children,
  ...rest
}: {
  readonly label: string;
  readonly tooltipOff: boolean;
  readonly children?: ReactNode;
} & Omit<ComponentProps<typeof SidebarMenuButton>, "children" | "aria-label">) {
  return (
    <SharedTooltipTrigger
      // Over an open menu it would cover the first item and take its tap.
      disabled={tooltipOff}
      label={label}
      render={
        <SidebarMenuButton
          size="icon"
          type="button"
          aria-label={label}
          {...rest}
          className="relative size-7 shrink-0"
        />
      }
    >
      {children}
      <span
        aria-hidden
        className="pointer-events-none absolute left-1/2 top-1/2 size-[max(100%,3rem)] -translate-1/2 pointer-fine:hidden"
      />
    </SharedTooltipTrigger>
  );
}

/** The list's "+": a chat with a teammate for everyone; a group, an agent or a teammate by grant. */
export function KinNewLeadButton() {
  const target = kinNewLeadTarget(useKinHost());
  if (target === null) return null;
  return <PermittedNewLeadButton target={target} />;
}

function PermittedNewLeadButton(props: { readonly target: KinLeadFormTarget }) {
  const { environmentId, orgId } = props.target;
  const canAddLead = useAtomValue(kinClient.leadCreate.permissionAtom(environmentId));
  const canAddGroup = useAtomValue(kinClient.groupCreate.permissionAtom(environmentId));
  const canAddTeammate = useAtomValue(kinClient.inviteCreate.permissionAtom(environmentId));
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const m = useMessages();
  const label = m(
    kinNewChatLabel({
      group: canAddGroup,
      agent: canAddLead,
      teammate: canAddTeammate,
    }),
  );
  const warmMenuDialogs = () => {
    if (canAddLead) kinLoadOnIntent(loadKinLeadDialogHost);
    if (canAddGroup) kinLoadOnIntent(loadKinGroupDialogHost);
    if (canAddTeammate) kinLoadOnIntent(loadKinSettingsModalBody);
  };
  return (
    <Menu open={open} onOpenChange={setOpen}>
      <MenuTrigger
        render={
          <NewChatTrigger
            label={label}
            tooltipOff={open}
            onPointerEnter={warmMenuDialogs}
            onFocus={warmMenuDialogs}
          />
        }
      >
        <PlusIcon />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuItem onClick={() => openKinPeoplePicker({ environmentId, orgId })}>
          <MessageSquareIcon />
          {KIN_PEOPLE_CHAT.newChat}
        </MenuItem>
        {canAddGroup ? (
          <MenuItem
            onClick={() =>
              appAtomRegistry.set(kinGroupFormAtom, { environmentId, orgId, chatId: null })
            }
          >
            <UsersIcon />
            New group
          </MenuItem>
        ) : null}
        {canAddLead ? (
          <MenuItem onClick={() => openKinLeadForm(props.target)}>
            <BotIcon />
            New agent
          </MenuItem>
        ) : null}
        {canAddTeammate ? (
          <MenuItem
            onClick={() => {
              appAtomRegistry.set(kinTeamAddRequestAtom, true);
              openKinSettings(router.history, "team");
            }}
          >
            <UserPlusIcon />
            Add teammate
          </MenuItem>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}
