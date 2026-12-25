import { useAtomValue } from "@effect/atom-react";
import type { AvalonHost } from "@t3tools/client-runtime/avalon/avalonHost";
import { Atom } from "effect/reactivity";
import { AVALON_READY_MADE_COPY } from "@t3tools/client-runtime/avalon/engine/readyMade";
import { AVALON_PEOPLE_CHAT } from "@t3tools/client-runtime/avalon/avalonPeopleChat";
import { useRouter } from "@tanstack/react-router";
import {
  LayersIcon,
  MessageSquareIcon,
  PlusIcon,
  BotIcon,
  UserPlusIcon,
  UsersIcon,
} from "lucide-react";

import { useGT, useMessages } from "gt-react";
import { useState, type ComponentProps, type ReactNode } from "react";

import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { SidebarMenuButton } from "../components/ui/sidebar";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { avalonClient } from "./avalonClient";
import { avalonPeoplePickAtom, openAvalonPeoplePicker } from "./avalonPeoplePickerState";
import { useAvalonNewSpace } from "./avalonNavSpaces";
import { avalonGroupFormAtom } from "./avalonGroupForm";
import { avalonLeadFormAtom, type AvalonLeadFormTarget } from "./avalonLeadForm";
import { openAvalonSettings } from "./avalonSettingsAddress";
import { avalonTeamAddRequestAtom } from "./avalonTeamForm";
import { avalonHostTarget, useAvalonHost } from "./useAvalonHost";

/** Where a new lead would go: the Avalon host and the viewer's organization there. */
export function avalonNewLeadTarget(host: AvalonHost): AvalonLeadFormTarget | null {
  const target = avalonHostTarget(host);
  return target === null ? null : { ...target, lead: null };
}

/** Stands in for the create permission while no Avalon host is known. */
export const noAvalonLeadPermissionAtom = Atom.make(false).pipe(
  Atom.withLabel("avalon:no-lead-create"),
);

export const openAvalonLeadForm = (target: AvalonLeadFormTarget) => {
  appAtomRegistry.set(avalonPeoplePickAtom, null);
  appAtomRegistry.set(avalonGroupFormAtom, null);
  appAtomRegistry.set(avalonLeadFormAtom, target);
};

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
          className="relative size-7 shrink-0 pointer-coarse:overflow-visible"
        />
      }
    >
      {children}
      <span
        aria-hidden
        className="absolute left-1/2 top-1/2 size-[max(100%,48px)] -translate-1/2 pointer-fine:hidden"
      />
    </SharedTooltipTrigger>
  );
}

/** The list's "+": a chat with a teammate for everyone; a group, an agent or a teammate by grant. */
export function AvalonNewLeadButton(props?: { readonly includeNewSpace?: boolean }) {
  const target = avalonNewLeadTarget(useAvalonHost());
  if (target === null) return null;
  return (
    <PermittedNewLeadButton target={target} includeNewSpace={props?.includeNewSpace ?? true} />
  );
}

function PermittedNewLeadButton(props: {
  readonly target: AvalonLeadFormTarget;
  readonly includeNewSpace: boolean;
}) {
  const { environmentId, orgId } = props.target;
  const canAddLead = useAtomValue(avalonClient.leadCreate.permissionAtom(environmentId));
  const canAddGroup = useAtomValue(avalonClient.groupCreate.permissionAtom(environmentId));
  const canAddTeammate = useAtomValue(avalonClient.inviteCreate.permissionAtom(environmentId));
  const openNewSpace = useAvalonNewSpace(props.target);
  const newSpace = props.includeNewSpace ? openNewSpace : null;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const m = useMessages();
  const gt = useGT();
  // Only a chat, and the button says so.
  const label =
    canAddGroup || canAddLead || canAddTeammate || newSpace !== null
      ? gt({ context: "menu: create something new" })`New`
      : AVALON_PEOPLE_CHAT.newChat;
  return (
    <Menu open={open} onOpenChange={setOpen}>
      <MenuTrigger render={<NewChatTrigger label={label} tooltipOff={open} />}>
        <PlusIcon />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuItem onClick={() => openAvalonPeoplePicker({ environmentId, orgId })}>
          <MessageSquareIcon />
          {AVALON_PEOPLE_CHAT.newChat}
        </MenuItem>
        {newSpace === null ? null : (
          <MenuItem onClick={newSpace}>
            <LayersIcon />
            {m(AVALON_READY_MADE_COPY.newSpace)}
          </MenuItem>
        )}
        {canAddGroup ? (
          <MenuItem
            onClick={() => {
              appAtomRegistry.set(avalonPeoplePickAtom, null);
              appAtomRegistry.set(avalonLeadFormAtom, null);
              appAtomRegistry.set(avalonGroupFormAtom, { environmentId, orgId, chatId: null });
            }}
          >
            <UsersIcon />
            New group
          </MenuItem>
        ) : null}
        {canAddLead ? (
          <MenuItem onClick={() => openAvalonLeadForm(props.target)}>
            <BotIcon />
            New agent
          </MenuItem>
        ) : null}
        {canAddTeammate ? (
          <MenuItem
            onClick={() => {
              appAtomRegistry.set(avalonTeamAddRequestAtom, true);
              openAvalonSettings(router.history, "team");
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
