import { useGT } from "gt-react";
import { EllipsisIcon, EyeIcon, EyeOffIcon, RotateCcwIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../components/ui/menu";
import { ACTION_ICONS } from "./avalonActionIcons";

/** Row menu for a live Space in the sidebar: personal reorder and Hide for me / Show in sidebar. */
export function AvalonEngineSpaceMenu(props: {
  readonly name: string;
  readonly hidden?: boolean;
  readonly canMoveUp: boolean;
  readonly canMoveDown: boolean;
  readonly onMoveUp: () => void;
  readonly onMoveDown: () => void;
  readonly onToggleHidden: () => void;
  /** An owner's way to move it into another Space, or take one out. */
  readonly place?: ReactNode;
}) {
  const gt = useGT();
  const isHidden = props.hidden === true;
  return (
    <Menu>
      <span className="absolute inset-y-0 end-1 flex items-center opacity-0 group-hover/menu-item:opacity-100 has-[:focus-visible]:opacity-100 has-[[data-popup-open]]:opacity-100 any-pointer-coarse:opacity-100">
        <MenuTrigger
          render={
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Actions for ${{ title: props.name }}`}
              data-avalon-space-menu=""
            />
          }
        >
          <EllipsisIcon />
        </MenuTrigger>
      </span>
      <MenuPopup align="end">
        {isHidden ? (
          <MenuItem onClick={props.onToggleHidden}>
            <EyeIcon />
            {gt`Show in sidebar`}
          </MenuItem>
        ) : (
          <>
            <MenuItem disabled={!props.canMoveUp} onClick={props.onMoveUp}>
              <ACTION_ICONS.up />
              {gt`Move up`}
            </MenuItem>
            <MenuItem disabled={!props.canMoveDown} onClick={props.onMoveDown}>
              <ACTION_ICONS.down />
              {gt`Move down`}
            </MenuItem>
            <MenuSeparator />
            <MenuItem onClick={props.onToggleHidden}>
              <EyeOffIcon />
              {gt`Hide for me`}
            </MenuItem>
          </>
        )}
        {props.place}
      </MenuPopup>
    </Menu>
  );
}

/** Header menu beside Spaces when the person has customized their order or hidden any Spaces. */
export function AvalonEngineSpacesArrangeMenu(props: {
  readonly customizedOrder: boolean;
  readonly hiddenCount: number;
  readonly onResetOrder: () => void;
  readonly onShowAll: () => void;
}) {
  const gt = useGT();
  if (!props.customizedOrder && props.hiddenCount === 0) return null;
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            variant="ghost-muted"
            size="icon-xs"
            aria-label={gt`Arrange your Spaces`}
            data-avalon-spaces-arrange=""
          />
        }
      >
        <EllipsisIcon />
      </MenuTrigger>
      <MenuPopup align="end">
        {props.customizedOrder ? (
          <MenuItem onClick={props.onResetOrder}>
            <RotateCcwIcon />
            {gt`Reset order`}
          </MenuItem>
        ) : null}
        {props.hiddenCount > 0 ? (
          <MenuItem onClick={props.onShowAll}>
            <EyeIcon />
            {gt`Show all hidden`}
          </MenuItem>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}
