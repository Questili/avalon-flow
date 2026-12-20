import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import {
  KIN_BAR_COPY,
  kinBarIsFixedTab,
  kinBarLayout,
  kinBarMiddleTabs,
  kinBarMutationCurrent,
  kinBarPersonalMutation,
  type KinBarPersonalAction,
  type KinBarTab,
} from "@t3tools/client-runtime/kin/kinBar";
import type { KinDockTab } from "@t3tools/client-runtime/kin/kinJoin";
import { kinListSections } from "@t3tools/client-runtime/kin/kinShell";
import type { KinSpaceSetBarInput } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  EllipsisIcon,
  PinIcon,
  PinOffIcon,
  RotateCcwIcon,
  UsersIcon,
} from "lucide-react";
import { useState } from "react";

import { Button } from "../components/ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../components/ui/menu";
import { toastManager } from "../components/ui/toast";
import { useKinSetBar } from "./kinNavSpaces";
import { useKinNavLists } from "./useKinNavLists";
import { useKinOwnerLevel } from "./useKinOwnerLevel";
import type { KinScreenTarget as KinWorkTarget } from "@t3tools/client-runtime/kin/kinScreenReads";

type BarInput = Omit<Parameters<typeof kinBarLayout>[0], "lists">;

export function useKinNavLayout(target: KinWorkTarget, input: BarInput) {
  const sections = kinListSections(input.shell).some((section) => section.on);
  const { lists, stateTag } = useKinNavLists(target, sections);
  return {
    ...kinBarLayout({ ...input, lists }),
    listsState: sections ? stateTag : "ready",
  };
}

/**
 * The person's bar as the phone's dock shows it (`kinBarLayout`), so a pin made on one device is
 * the pin on every other, and the way to change it. The host refuses what this viewer can't open.
 */
export function useKinNavPins(target: KinWorkTarget, input: BarInput) {
  const gt = useGT();
  const m = useMessages();
  const layout = useKinNavLayout(target, input);
  const pinned = kinBarMiddleTabs(layout.tabs);
  const { allowed, save } = useKinSetBar(target);
  const owner = useKinOwnerLevel(target.environmentId);
  const [busy, setBusy] = useState(false);
  const { bar } = input;
  // A pinned list counts toward the three, so editing waits until the lists are read.
  const known = bar !== undefined && layout.listsState === "ready";
  const send = async (change: Omit<KinSpaceSetBarInput, "orgId">) => {
    if (busy) return false;
    setBusy(true);
    const refused = await save(change);
    setBusy(false);
    if (refused === null) return true;
    const what = gt`Couldn’t change your pinned Spaces.`;
    toastManager.add({ type: "error", title: kinFailureText(refused.cause, what, {}, m) });
    return false;
  };
  const currentForMutation = kinBarMutationCurrent(bar, layout.tabs);
  const apply = (action: KinBarPersonalAction) => {
    const change = kinBarPersonalMutation({
      bar: bar ?? null,
      current: currentForMutation,
      action,
    });
    if (change.kind === "save") void send(change);
  };
  // The team's order holds only what everyone may be shown; a Space only this owner sees stays theirs.
  const shared = currentForMutation.filter(
    (tab) => kinBarIsFixedTab(tab) || layout.choices.some((one) => one.id === tab && one.team),
  );
  const team = async (tabs: ReadonlyArray<KinDockTab> | null) => {
    if (bar === undefined || !(await send({ scope: "team", rev: bar.team.rev, tabs }))) return;
    const title =
      tabs !== null && kinBarMiddleTabs(tabs).length < pinned.length
        ? gt`Team default saved without the Spaces only you can see.`
        : gt`Team default saved.`;
    toastManager.add({ type: "success", title });
  };
  const customized = bar?.personal.tabs != null;
  return {
    pinned,
    choices: layout.choices,
    editable: allowed && known,
    busy,
    apply,
    customized,
    team:
      owner && bar !== undefined
        ? {
            share: customized ? () => void team(shared) : null,
            restore: bar.team.tabs === null ? null : () => void team(null),
          }
        : null,
  };
}

export type KinNavPins = ReturnType<typeof useKinNavPins>;

/**
 * A Space row's own menu: Pin or Unpin, and with the bar full, which pin it takes the place of.
 * A pinned row moves past the pinned row above or below it.
 */
export function KinNavPinMenu(props: {
  readonly name: string;
  readonly tab: KinBarTab;
  readonly pins: KinNavPins;
  readonly titleOf: (tab: KinBarTab) => string;
  readonly above?: KinBarTab | undefined;
  readonly below?: KinBarTab | undefined;
}) {
  const gt = useGT();
  const { tab, pins } = props;
  const pinned = pins.pinned.includes(tab);
  const disabled = pins.busy || !pins.editable;
  const full = pins.pinned.length >= 3;
  return (
    <Menu>
      <span className="absolute inset-y-0 end-1 flex items-center opacity-0 group-hover/menu-item:opacity-100 has-[:focus-visible]:opacity-100 has-[[data-popup-open]]:opacity-100 any-pointer-coarse:opacity-100">
        <MenuTrigger
          render={
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Actions for ${{ title: props.name }}`}
              data-kin-space-menu=""
            />
          }
        >
          <EllipsisIcon />
        </MenuTrigger>
      </span>
      <MenuPopup align="end">
        {pinned ? (
          <>
            <MenuItem
              disabled={disabled || props.above === undefined}
              onClick={() => props.above && pins.apply({ kind: "swap", tab, with: props.above })}
            >
              <ArrowUpIcon />
              {gt`Move up`}
            </MenuItem>
            <MenuItem
              disabled={disabled || props.below === undefined}
              onClick={() => props.below && pins.apply({ kind: "swap", tab, with: props.below })}
            >
              <ArrowDownIcon />
              {gt`Move down`}
            </MenuItem>
          </>
        ) : null}
        {pinned ? (
          <MenuItem disabled={disabled} onClick={() => pins.apply({ kind: "toggle", tab })}>
            <PinOffIcon />
            {gt({ context: "verb, takes a Space off the sidebar and the phone's bar" })`Unpin`}
          </MenuItem>
        ) : full ? (
          <MenuSub>
            <MenuSubTrigger disabled={disabled}>
              <PinIcon />
              {gt`Pin in place of`}
            </MenuSubTrigger>
            <MenuSubPopup>
              {pins.pinned.map((replace) => (
                <MenuItem
                  key={replace}
                  disabled={disabled}
                  onClick={() => pins.apply({ kind: "replace", replace, add: tab })}
                >
                  {props.titleOf(replace)}
                </MenuItem>
              ))}
            </MenuSubPopup>
          </MenuSub>
        ) : (
          <MenuItem disabled={disabled} onClick={() => pins.apply({ kind: "toggle", tab })}>
            <PinIcon />
            {gt({ context: "verb, puts a Space on the sidebar and the phone's bar" })`Pin`}
          </MenuItem>
        )}
      </MenuPopup>
    </Menu>
  );
}

/** The bar as a whole, beside the Spaces heading: back to the team's order, and the owner's say in it. */
export function KinNavBarMenu(props: { readonly pins: KinNavPins }) {
  const gt = useGT();
  const m = useMessages();
  const { pins } = props;
  const { team } = pins;
  const share = team?.share ?? null;
  const restore = team?.restore ?? null;
  if (!pins.customized && share === null && restore === null) return null;
  const disabled = pins.busy || !pins.editable;
  const label = gt`Arrange your Spaces`;
  return (
    <Menu>
      <MenuTrigger render={<Button variant="ghost-muted" size="icon-xs" aria-label={label} />}>
        <EllipsisIcon />
      </MenuTrigger>
      <MenuPopup align="end">
        {pins.customized ? (
          <MenuItem disabled={disabled} onClick={() => pins.apply({ kind: "reset" })}>
            <RotateCcwIcon />
            {m(KIN_BAR_COPY.followTeam)}
          </MenuItem>
        ) : null}
        {share === null && restore === null ? null : (
          <>
            {pins.customized ? <MenuSeparator /> : null}
            <MenuGroup>
              <MenuGroupLabel>{gt`Team default`}</MenuGroupLabel>
              {share === null ? null : (
                <MenuItem disabled={disabled} onClick={share}>
                  <UsersIcon />
                  {gt`Set to my order`}
                </MenuItem>
              )}
              {restore === null ? null : (
                <MenuItem disabled={disabled} onClick={restore}>
                  <RotateCcwIcon />
                  {m(KIN_BAR_COPY.restoreOriginal)}
                </MenuItem>
              )}
            </MenuGroup>
          </>
        )}
      </MenuPopup>
    </Menu>
  );
}
