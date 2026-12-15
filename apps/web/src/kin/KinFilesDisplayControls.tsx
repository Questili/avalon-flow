import { KIN_FILES, KIN_FILES_SORTS } from "@t3tools/client-runtime/kin/kinFiles";
import { useGT, useMessages } from "gt-react";
import { ArrowDownUpIcon, ChevronDownIcon, LayoutGridIcon, ListIcon } from "lucide-react";

import { Button } from "../components/ui/button";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../components/ui/menu";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import type { useKinFilesDisplay } from "./useKinFiles";

export function KinFilesDisplayControls({
  view,
  sort,
  setView,
  setSort,
}: ReturnType<typeof useKinFilesDisplay>) {
  const m = useMessages();
  const gt = useGT();
  const label = m(KIN_FILES.sortLabels[sort]);
  return (
    <div className="ms-auto flex flex-wrap items-center justify-end gap-2">
      <Menu>
        <MenuTrigger
          render={
            <Button
              size="sm"
              variant="ghost-muted"
              aria-label={`${m(KIN_FILES.sortBy)}: ${label}`}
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
            aria-label={m(KIN_FILES.sortBy)}
            onValueChange={(value) => {
              const picked = KIN_FILES_SORTS.find((one) => one === value);
              if (picked !== undefined) setSort(picked);
            }}
          >
            {KIN_FILES_SORTS.map((one) => (
              <MenuRadioItem key={one} value={one} closeOnClick>
                {m(KIN_FILES.sortLabels[one])}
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
          <TooltipTrigger render={<Toggle value="list" aria-label={m(KIN_FILES.listView)} />}>
            <ListIcon aria-hidden />
          </TooltipTrigger>
          <TooltipPopup>{m(KIN_FILES.listView)}</TooltipPopup>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger render={<Toggle value="grid" aria-label={m(KIN_FILES.gridView)} />}>
            <LayoutGridIcon aria-hidden />
          </TooltipTrigger>
          <TooltipPopup>{m(KIN_FILES.gridView)}</TooltipPopup>
        </Tooltip>
      </ToggleGroup>
    </div>
  );
}
