import {
  avalonTabRow,
  type AvalonTabLook,
  type AvalonTabsLook,
} from "@t3tools/client-runtime/avalon/engine/spaceLook";
import { useGT } from "gt-react";
import { ChevronDownIcon } from "lucide-react";

import { Button } from "../../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { useMediaQuery } from "../../hooks/useMediaQuery";

const Count = (props: { readonly tab: AvalonTabLook }) =>
  props.tab.count === null || props.tab.count === 0 ? null : (
    <span className="text-muted-foreground tabular-nums">{props.tab.count}</span>
  );

/** Every list and chart of a page in one row. Those past what fits a line wait under More. */
export function EngineTabRow(props: {
  readonly tabs: Pick<AvalonTabsLook, "lists" | "charts">;
  readonly current: string;
  /** How many the open list holds as it is narrowed now. */
  readonly count?: number | undefined;
  /** With the Space's own row of tabs right above, which stays the stronger of the two. */
  readonly quiet: boolean;
  readonly onPick: (id: string) => void;
}) {
  const gt = useGT();
  const { count, current, onPick, quiet } = props;
  const wide = useMediaQuery("md");
  const row = avalonTabRow(props.tabs, current, wide ? "wide" : "narrow");
  const live = (tab: AvalonTabLook) =>
    tab.id === current && count !== undefined ? { ...tab, count } : tab;
  const said = (tab: AvalonTabLook) =>
    tab.count === null ? tab.label : `${tab.label}, ${tab.count}`;
  return (
    <div className="flex max-w-full min-w-0 items-center gap-1">
      <div className="min-w-0 overflow-x-auto overflow-y-hidden [scrollbar-width:none]">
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
              <Count tab={tab} />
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
