import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import {
  avalonPlaceOf,
  avalonPlacesFor,
  avalonSpacePlaces,
  type AvalonPlaceTab,
} from "@t3tools/client-runtime/avalon/engine/places";
import { avalonAttentionBadge } from "@t3tools/client-runtime/avalon/avalonAttention";
import { AVALON_UNDO_MS } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import { useAtomValue } from "@effect/atom-react";
import { useGT, useMessages } from "gt-react";
import { FolderInputIcon, FolderOutputIcon } from "lucide-react";
import { useEffect, useRef } from "react";

import { Badge } from "../../components/ui/badge";
import {
  MenuItem,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
} from "../../components/ui/menu";
import { toastManager } from "../../components/ui/toast";
import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { cn } from "../../lib/utils";
import { toastAvalonUndo } from "../avalonUndoToast";
import { useAvalonOwnerLevel } from "../useAvalonOwnerLevel";
import type { AvalonWorkTarget } from "../useAvalonWork";
import { useAvalonEnginePlace } from "./avalonEngineGovernHooks";
import { avalonEngineShownAtom } from "./avalonEngineHooks";

/** The one place a page is part of: its name, and the tabs beside the page. */
export interface EnginePlaceBar {
  readonly name: string;
  readonly tabs: ReadonlyArray<AvalonPlaceTab>;
  readonly onTab: (tab: AvalonPlaceTab) => void;
}

/** The tabs of one place, on one line that scrolls sideways when it must. */
export function EnginePlaceTabs(props: {
  readonly place: EnginePlaceBar | undefined;
  readonly className?: string | undefined;
}) {
  const gt = useGT();
  const { place } = props;
  const current = place?.tabs.find((tab) => tab.current)?.id;
  // A badge that arrives later widens the line, and can push the open tab out of sight again.
  const laidOut =
    place === undefined || current === undefined
      ? null
      : [current, ...place.tabs.map((tab) => tab.count)].join();
  const line = useRef<HTMLElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the DOM so the open tab is in sight on a narrow screen
  useEffect(() => {
    if (laidOut === null) return;
    line.current
      ?.querySelector("[data-pressed]")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [laidOut]);
  if (place === undefined || place.tabs.length === 0) return null;
  return (
    <nav
      ref={line}
      aria-label={gt`Pages in ${{ space: place.name }}`}
      className={cn(
        "shrink-0 overflow-x-auto border-b border-border/70 px-3 py-2 scrollbar-none sm:px-5",
        props.className,
      )}
      data-engine-place-tabs
    >
      <ToggleGroup
        value={current === undefined ? [] : [current]}
        onValueChange={(value) => {
          const tab = place.tabs.find((one) => one.id === value[0]);
          if (tab !== undefined) place.onTab(tab);
        }}
      >
        {place.tabs.map((tab) => {
          const count = avalonAttentionBadge(tab.count);
          return (
            <Toggle
              key={tab.id}
              value={tab.id}
              aria-current={tab.current ? "page" : undefined}
              className="shrink-0"
              data-engine-place-tab={tab.space}
            >
              {tab.label ?? gt({ context: "tab, the first page of several" })`Overview`}
              {count === null ? null : (
                <Badge size="sm" variant="error" aria-label={gt`${{ count }} waiting on you`}>
                  {count}
                </Badge>
              )}
            </Toggle>
          );
        })}
      </ToggleGroup>
    </nav>
  );
}

/** Moves a Space and says so, with the way back. */
function usePlacing(target: AvalonWorkTarget) {
  const gt = useGT();
  const { may, place } = useAvalonEnginePlace(target);
  const move = async (
    part: { readonly space: string; readonly name: string },
    into: { readonly space: string; readonly name: string } | null,
  ) => {
    const done = await place(part.space, into?.space ?? null);
    if (!done.ok) {
      toastManager.add({ type: "error", title: done.problem });
      return;
    }
    const { was } = done.value;
    toastAvalonUndo({
      title:
        into === null
          ? gt`${{ name: part.name }} has its own row now`
          : gt`${{ name: part.name }} is in ${{ place: into.name }} now`,
      timeout: AVALON_UNDO_MS,
      undone: gt`${{ name: part.name }} is back where it was`,
      undo: async () => {
        const back = await place(part.space, was?.space ?? null, was?.at);
        return back.ok ? null : back.problem;
      },
    });
  };
  return { may, move };
}

/**
 * An owner's "Move into…" and "Take out" for one Space, inside its menu. `row` is the sidebar's,
 * where a holder's parts have no row of their own to be taken out from.
 */
export function EnginePlaceItems(props: {
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly row?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const owner = useAvalonOwnerLevel(props.target.environmentId);
  const { spaces } = useAtomValue(avalonEngineShownAtom(props.target));
  const { may, move } = usePlacing(props.target);
  const card = spaces.find((one) => one.space === props.space);
  if (!owner || !may || card === undefined) return null;
  const places = avalonSpacePlaces(spaces);
  const into = avalonPlacesFor(places, card.space);
  const parts =
    props.row === true
      ? (avalonPlaceOf(places, card.space)?.spaces.filter((one) => one.inside !== undefined) ?? [])
      : [];
  const { inside } = card;
  if (into.length === 0 && parts.length === 0 && inside === undefined) return null;
  return (
    <>
      <MenuSeparator />
      {into.length === 0 ? null : (
        <MenuSub>
          <MenuSubTrigger>
            <FolderInputIcon />
            {gt({ context: "menu, keeps a Space inside another" })`Move into…`}
          </MenuSubTrigger>
          <MenuSubPopup>
            {into.map((one) => (
              <MenuItem key={one.space} onClick={() => void move(card, one)}>
                {one.name}
              </MenuItem>
            ))}
          </MenuSubPopup>
        </MenuSub>
      )}
      {inside === undefined ? null : (
        <MenuItem onClick={() => void move(card, null)}>
          <FolderOutputIcon />
          {m(AVALON_ENGINE_MANAGE_COPY.takeOutOf(inside.name))}
        </MenuItem>
      )}
      {parts.length === 0 ? null : (
        <MenuSub>
          <MenuSubTrigger>
            <FolderOutputIcon />
            {gt({ context: "menu, gives a Space inside this one its own row" })`Take out`}
          </MenuSubTrigger>
          <MenuSubPopup>
            {parts.map((one) => (
              <MenuItem key={one.space} onClick={() => void move(one, null)}>
                {one.name}
              </MenuItem>
            ))}
          </MenuSubPopup>
        </MenuSub>
      )}
    </>
  );
}
