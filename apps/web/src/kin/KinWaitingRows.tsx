import {
  KIN_WAITING_COPY,
  KIN_WAITING_DEFAULT,
  type KinSendChoice,
} from "@t3tools/client-runtime/kin/kinWaiting";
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
/** The other way to send, beside Send while the agent works; the shortcut does the same. */
export function KinSendChoiceMenu(props: {
  readonly disabled: boolean;
  readonly shortcut: string | null;
  readonly onChoose: (choice: KinSendChoice) => void;
}) {
  const other: KinSendChoice = KIN_WAITING_DEFAULT === "now" ? "wait" : "now";
  const choices: ReadonlyArray<KinSendChoice> = [KIN_WAITING_DEFAULT, other];
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost-muted"
            aria-label={KIN_WAITING_COPY.choose}
            disabled={props.disabled}
          />
        }
      >
        <ChevronUpIcon />
      </MenuTrigger>
      <MenuPopup side="top" align="end">
        {choices.map((choice) => (
          <MenuItem key={choice} onClick={() => props.onChoose(choice)}>
            <MenuItemLabel>
              {choice === "now" ? KIN_WAITING_COPY.sendNow : KIN_WAITING_COPY.wait}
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
