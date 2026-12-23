import { useGT } from "gt-react";
import { ChevronDownIcon, PlusIcon, type LucideIcon } from "lucide-react";
import type { ReactElement } from "react";

import { Button } from "../../components/ui/button";
import { Group, GroupSeparator } from "../../components/ui/group";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";

interface Entry {
  readonly key: string;
  readonly label: string;
  readonly icon?: LucideIcon | undefined;
  readonly disabled?: boolean | undefined;
  readonly run: () => void;
}

/** An icon button in the header says what it does on hover too. */
function CompactTip(props: { readonly label: string; readonly children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger render={props.children} />
      <TooltipPopup>{props.label}</TooltipPopup>
    </Tooltip>
  );
}

/** A page's adds: the first as the button, the rest in its menu; one round button on a phone. */
export function AddButton(props: {
  readonly entries: ReadonlyArray<Entry>;
  readonly primary: boolean;
}) {
  const gt = useGT();
  const { entries } = props;
  const first = entries[0];
  if (first === undefined) return null;
  const rest = entries.slice(1);
  const variant = props.primary ? "default" : "outline";
  const more = gt`More ways to add`;
  const items = (list: typeof entries) =>
    list.map((entry) => {
      const Icon = entry.icon ?? PlusIcon;
      return (
        <MenuItem key={entry.key} disabled={entry.disabled} onClick={entry.run}>
          <Icon />
          {entry.label}
        </MenuItem>
      );
    });
  return (
    <div className="flex shrink-0 items-center" data-avalon-space-adds="">
      <Group aria-label={gt`Add`} className="max-sm:hidden">
        <Button size="sm" variant={variant} disabled={first.disabled} onClick={first.run}>
          <PlusIcon />
          {first.label}
        </Button>
        {rest.length === 0 ? null : (
          <>
            <GroupSeparator />
            <Menu>
              <CompactTip label={more}>
                <MenuTrigger
                  render={
                    <Button size="icon-sm" variant={variant} aria-label={more}>
                      <ChevronDownIcon />
                    </Button>
                  }
                />
              </CompactTip>
              <MenuPopup align="end">{items(rest)}</MenuPopup>
            </Menu>
          </>
        )}
      </Group>
      {rest.length === 0 ? (
        <Button
          size="icon-sm-pill"
          variant={variant}
          className="sm:hidden"
          aria-label={first.label}
          disabled={first.disabled}
          onClick={first.run}
        >
          <PlusIcon />
        </Button>
      ) : (
        <Menu>
          <MenuTrigger
            render={
              <Button
                size="icon-sm-pill"
                variant={variant}
                className="sm:hidden"
                aria-label={gt`Add`}
              />
            }
          >
            <PlusIcon />
          </MenuTrigger>
          <MenuPopup align="end">{items(entries)}</MenuPopup>
        </Menu>
      )}
    </div>
  );
}
