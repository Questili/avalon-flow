import {
  avalonTabRow,
  type AvalonTabLook,
  type AvalonTabsLook,
} from "@t3tools/client-runtime/avalon/engine/spaceLook";
import { useGT } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { Button } from "../../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { observeResize } from "../../lib/observeResize";

const Count = (props: { readonly tab: AvalonTabLook; readonly active?: boolean }) =>
  props.tab.count === null || props.tab.count === 0 ? null : (
    <span
      className={
        props.active ? "text-foreground/70 tabular-nums" : "text-muted-foreground tabular-nums"
      }
    >
      {props.tab.count}
    </span>
  );

/** Every list and chart of a page in one row. Those past what fits a line wait under More. */
export function EngineTabRow(props: {
  readonly tabs: Pick<AvalonTabsLook, "lists" | "charts">;
  readonly current: string;
  /** How many the open list holds as it is narrowed now. */
  readonly count?: number | undefined;
  /** With the Space's own row of tabs right above, which stays the stronger of the two. */
  readonly quiet: boolean;
  /** A record stands open beside it. */
  readonly narrow: boolean;
  readonly onPick: (id: string) => void;
}) {
  const gt = useGT();
  const { count, current, onPick, quiet } = props;
  const wide = useMediaQuery("md") && !props.narrow;
  const rowRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [rowWidth, setRowWidth] = useState(0);
  const [fit, setFit] = useState<{
    readonly key: string;
    readonly width: number;
    readonly limit: number;
  } | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks the container width so overflowing tabs move under More
  useEffect(() => {
    const element = rowRef.current;
    if (element === null) return;
    setRowWidth(Math.round(element.clientWidth));
    return observeResize(element, ([entry]) => {
      if (entry) setRowWidth(Math.round(entry.contentRect.width));
    });
  }, []);

  const tabsKey = `${wide ? "w" : "n"}|${current}|${count ?? ""}|${props.tabs.lists.map((tab) => `${tab.id}:${tab.label}:${tab.count ?? ""}`).join(",")}|${props.tabs.charts.map((tab) => `${tab.id}:${tab.label}`).join(",")}`;
  const limit =
    fit !== null && fit.key === tabsKey && fit.width === rowWidth ? fit.limit : undefined;
  const row = avalonTabRow(props.tabs, current, wide ? "wide" : "narrow", limit);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- spills clipped tabs into More before paint so no label is sliced mid-word
  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    if (scroll === null || row.shown.length <= 1) return;
    if (scroll.scrollWidth > scroll.clientWidth + 1) {
      setFit({ key: tabsKey, width: rowWidth, limit: row.shown.length - 1 });
    }
  }, [row.shown.length, rowWidth, tabsKey]);

  const live = (tab: AvalonTabLook) =>
    tab.id === current && count !== undefined ? { ...tab, count } : tab;
  const said = (tab: AvalonTabLook) =>
    tab.count === null ? tab.label : `${tab.label}, ${tab.count}`;
  return (
    <div ref={rowRef} className="flex max-w-full min-w-0 items-center gap-1">
      <div
        ref={scrollRef}
        className="min-w-0 overflow-x-auto overflow-y-hidden [scrollbar-width:none]"
      >
        <ToggleGroup
          variant={quiet ? "default" : "segmented"}
          size="segmented"
          aria-label={gt`Lists`}
          value={[current]}
          onValueChange={(value) => {
            const [next] = value;
            if (next !== undefined) onPick(next);
          }}
        >
          {row.shown.map(live).map((tab) => (
            <Toggle
              key={tab.id}
              value={tab.id}
              variant={quiet ? "pill" : "segmented"}
              aria-label={said(tab)}
            >
              {tab.label}
              <Count tab={tab} active={tab.id === current} />
            </Toggle>
          ))}
        </ToggleGroup>
      </div>
      {row.more.length === 0 ? null : (
        <Menu>
          <MenuTrigger
            render={
              <Button size="xs" variant="ghost-muted">
                {gt`More`}
                <ChevronDownIcon />
              </Button>
            }
          />
          <MenuPopup align="end">
            {row.more.map((tab) => (
              <MenuItem key={tab.id} onClick={() => onPick(tab.id)}>
                {tab.label}
                <Count tab={tab} />
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
      )}
    </div>
  );
}
