import { useGT } from "gt-react";
import { EllipsisIcon } from "lucide-react";

import { Button } from "../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { ACTION_ICONS } from "./avalonActionIcons";

/** What an owner may do with a teammate's own mailbox or connection: one thing, behind its menu. */
export function AvalonTeammateMenu(props: {
  readonly name: string;
  readonly action: string;
  readonly disabled: boolean;
  readonly onAction: () => void;
}) {
  const gt = useGT();
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost-muted"
            disabled={props.disabled}
            aria-label={gt`More for ${{ name: props.name }}`}
          />
        }
      >
        <EllipsisIcon aria-hidden />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuItem variant="destructive" onClick={props.onAction}>
          <ACTION_ICONS.remove aria-hidden />
          {props.action}
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}
