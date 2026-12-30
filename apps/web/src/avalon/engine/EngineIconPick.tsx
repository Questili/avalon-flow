import { AVALON_ENGINE_ICONS, type AvalonEngineIcon } from "@t3tools/contracts/avalonEngineIcon";
import { useGT } from "gt-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../../components/ui/popover";
import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { EngineIcon } from "./engineIcon";

/** A Space's icon as a button that opens every icon it could have. */
export function EngineIconPick(props: {
  readonly icon: AvalonEngineIcon;
  readonly disabled: boolean;
  readonly onPick: (icon: AvalonEngineIcon) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            size="icon"
            variant="outline"
            disabled={props.disabled}
            aria-label={gt`Icon: ${{ icon: props.icon }}. Change it`}
            data-engine-icon={props.icon}
          />
        }
      >
        <EngineIcon icon={props.icon} />
      </PopoverTrigger>
      <PopoverPopup align="start" padding="compact">
        <ToggleGroup
          aria-label={gt`Icons`}
          variant="default"
          className="grid grid-cols-7 sm:grid-cols-9"
          value={[props.icon]}
          onValueChange={([icon]) => {
            setOpen(false);
            const picked = AVALON_ENGINE_ICONS.find((one) => one === icon);
            if (picked !== undefined) props.onPick(picked);
          }}
        >
          {AVALON_ENGINE_ICONS.map((icon) => (
            <Toggle key={icon} value={icon} aria-label={icon} title={icon}>
              <EngineIcon icon={icon} />
            </Toggle>
          ))}
        </ToggleGroup>
      </PopoverPopup>
    </Popover>
  );
}
