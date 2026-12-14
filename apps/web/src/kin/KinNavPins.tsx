import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import {
  kinBarLayout,
  kinBarMiddleTabs,
  kinBarPersonalMutation,
  type KinBarPersonalAction,
  type KinBarTab,
} from "@t3tools/client-runtime/kin/kinBar";
import type { KinDestination, KinNavigationSpace } from "@t3tools/client-runtime/kin/kinNavigation";
import { kinListSections } from "@t3tools/client-runtime/kin/kinShell";
import type { KinShell, KinSpaceBar } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { EllipsisIcon, PinIcon, PinOffIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../components/ui/menu";
import { toastManager } from "../components/ui/toast";
import { useKinSetBar } from "./kinNavSpaces";
import { kinListsOf, useKinLists } from "./useKinMoney";
import type { KinWorkTarget } from "./useKinWork";

/**
 * The person's bar as the phone's dock shows it (`kinBarLayout`), so a pin made on one device is
 * the pin on every other, and the way to change it. The host refuses what this viewer can't open.
 */
export function useKinNavPins(
  target: KinWorkTarget,
  input: {
    readonly destinations: ReadonlyArray<KinDestination>;
    readonly shell: KinShell | null | undefined;
    readonly seesClients: boolean;
    readonly spaces: ReadonlyArray<KinNavigationSpace>;
    readonly bar: KinSpaceBar | undefined;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const sections = kinListSections(input.shell).some((section) => section.on);
  const lists = useKinLists(target, { enabled: sections });
  const layout = kinBarLayout({ ...input, lists: kinListsOf(lists) });
  const pinned = kinBarMiddleTabs(layout.tabs);
  const { allowed, save } = useKinSetBar(target);
  const [busy, setBusy] = useState(false);
  // A pinned list counts toward the three, so editing waits until the lists are read.
  const known = input.bar !== undefined && (!sections || lists.state._tag === "ready");
  const apply = async (action: KinBarPersonalAction) => {
    const change = kinBarPersonalMutation({ bar: input.bar ?? null, current: pinned, action });
    if (busy || change.kind !== "save") return;
    setBusy(true);
    const refused = await save({ scope: change.scope, rev: change.rev, tabs: change.tabs });
    setBusy(false);
    if (refused === null) return;
    const what = gt`Couldn’t change your pinned Spaces.`;
    toastManager.add({ type: "error", title: kinFailureText(refused.cause, what, {}, m) });
  };
  return {
    pinned,
    choices: layout.choices,
    editable: allowed && known,
    busy,
    apply: (action: KinBarPersonalAction) => void apply(action),
  };
}

export type KinNavPins = ReturnType<typeof useKinNavPins>;

/** A Space row's own menu: Pin or Unpin, and with the bar full, which pin it takes the place of. */
export function KinNavPinMenu(props: {
  readonly name: string;
  readonly tab: KinBarTab;
  readonly pins: KinNavPins;
  readonly titleOf: (tab: KinBarTab) => string;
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
