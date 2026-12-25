import {
  AVALON_WAITING_COPY,
  AVALON_WAITING_DEFAULT,
  type AvalonSendChoice,
} from "@t3tools/client-runtime/avalon/avalonWaiting";
import { ChevronUpIcon } from "lucide-react";

import { Button } from "../components/ui/button";
import {
  Menu,
  MenuItem,
  MenuItemLabel,
  MenuPopup,
  MenuShortcut,
  MenuTrigger,
} from "../components/ui/menu";
import { ACTION_ICONS } from "./avalonActionIcons";
/** The other way to send, beside Send while the agent works; the shortcut does the same. */
export function AvalonSendChoiceMenu(props: {
  readonly disabled: boolean;
  readonly shortcut: string | null;
  readonly onChoose: (choice: AvalonSendChoice) => void;
}) {
  const other: AvalonSendChoice = AVALON_WAITING_DEFAULT === "now" ? "wait" : "now";
  const choices: ReadonlyArray<AvalonSendChoice> = [AVALON_WAITING_DEFAULT, other];
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost-muted"
            aria-label={AVALON_WAITING_COPY.choose}
            disabled={props.disabled}
          />
        }
      >
        <ChevronUpIcon />
      </MenuTrigger>
      <MenuPopup side="top" align="end">
        {choices.map((choice) => (
          <MenuItem key={choice} onClick={() => props.onChoose(choice)}>
            {choice === "now" ? <ACTION_ICONS.send /> : <ACTION_ICONS.wait />}
            <MenuItemLabel>
              {choice === "now" ? AVALON_WAITING_COPY.sendNow : AVALON_WAITING_COPY.wait}
            </MenuItemLabel>
            {choice === other && props.shortcut !== null ? (
              <MenuShortcut>{props.shortcut}</MenuShortcut>
            ) : null}
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}
