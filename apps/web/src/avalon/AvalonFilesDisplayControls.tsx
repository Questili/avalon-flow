import { AVALON_FILES, AVALON_FILES_SORTS } from "@t3tools/client-runtime/avalon/avalonFiles";
import { useGT, useMessages } from "gt-react";
import { ArrowDownUpIcon, ChevronDownIcon, LayoutGridIcon, ListIcon } from "lucide-react";

import { Button } from "../components/ui/button";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../components/ui/menu";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import type { useAvalonFilesDisplay } from "./useAvalonFiles";

export function AvalonFilesDisplayControls({
  view,
  sort,
  setView,
  setSort,
}: ReturnType<typeof useAvalonFilesDisplay>) {
  const m = useMessages();
  const gt = useGT();
  const label = m(AVALON_FILES.sortLabels[sort]);
  return (
    <div className="ms-auto flex flex-wrap items-center justify-end gap-2">
      <Menu>
        <MenuTrigger
          render={
            <Button
              size="sm"
              variant="ghost-muted"
              aria-label={`${m(AVALON_FILES.sortBy)}: ${label}`}
            />
          }
        >
          <ArrowDownUpIcon aria-hidden />
          {label}
          <ChevronDownIcon aria-hidden />
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuRadioGroup
            value={sort}
            aria-label={m(AVALON_FILES.sortBy)}
            onValueChange={(value) => {
              const picked = AVALON_FILES_SORTS.find((one) => one === value);
              if (picked !== undefined) setSort(picked);
            }}
          >
            {AVALON_FILES_SORTS.map((one) => (
              <MenuRadioItem key={one} value={one} closeOnClick>
                {m(AVALON_FILES.sortLabels[one])}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuPopup>
      </Menu>
      <ToggleGroup
        aria-label={gt({ context: "how files are laid out, as a list or a grid" })`View`}
        value={[view]}
        onValueChange={([next]) => {
          if (next === "list" || next === "grid") setView(next);
        }}
      >
        <Tooltip>
          <TooltipTrigger render={<Toggle value="list" aria-label={m(AVALON_FILES.listView)} />}>
            <ListIcon aria-hidden />
          </TooltipTrigger>
          <TooltipPopup>{m(AVALON_FILES.listView)}</TooltipPopup>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger render={<Toggle value="grid" aria-label={m(AVALON_FILES.gridView)} />}>
            <LayoutGridIcon aria-hidden />
          </TooltipTrigger>
          <TooltipPopup>{m(AVALON_FILES.gridView)}</TooltipPopup>
        </Tooltip>
      </ToggleGroup>
    </div>
  );
}
