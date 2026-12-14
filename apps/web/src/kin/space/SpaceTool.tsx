import type { LucideIcon } from "lucide-react";
import { Button } from "../../components/ui/button";
import { useSpaceAdd } from "./SpaceAdds";

export function SpaceToolButton(props: {
  readonly label: string;
  readonly same: string;
  readonly icon: LucideIcon;
  readonly disabled?: boolean | undefined;
  readonly compact?: boolean | undefined;
  readonly onClick: () => void;
}) {
  const lifted = useSpaceAdd(
    {
      same: props.same,
      label: props.label,
      icon: props.icon,
      disabled: props.disabled,
      run: props.onClick,
    },
    "actions",
  );
  if (lifted) return null;
  const Icon = props.icon;
  return (
    <Button
      size="sm"
      variant="ghost"
      aria-label={props.label}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      <Icon />
      {props.compact ? null : <span className="max-sm:hidden">{props.label}</span>}
    </Button>
  );
}
