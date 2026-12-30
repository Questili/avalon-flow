import type { AvalonRecordState } from "@t3tools/contracts/avalonWork";
import {
  CircleCheckIcon,
  CircleDotIcon,
  CircleIcon,
  CircleSlashIcon,
  HourglassIcon,
} from "lucide-react";

import { cn } from "../lib/utils";

const STATE_ICON: Record<
  AvalonRecordState,
  { readonly icon: typeof CircleIcon; readonly className: string }
> = {
  open: { icon: CircleIcon, className: "text-muted-foreground" },
  doing: { icon: CircleDotIcon, className: "text-info-foreground" },
  waiting: { icon: HourglassIcon, className: "text-warning-foreground" },
  done: { icon: CircleCheckIcon, className: "text-success-foreground" },
  dropped: { icon: CircleSlashIcon, className: "text-muted-foreground" },
};

export function AvalonWorkStateIcon(props: { readonly state: AvalonRecordState }) {
  const { icon: Icon, className } = STATE_ICON[props.state];
  return <Icon aria-hidden className={cn("size-4 shrink-0", className)} />;
}

/** A task's chat: the task's own mark where a group's face would be (chat list, chat header). */
export function AvalonTaskChatFace(props: { readonly state: AvalonRecordState }) {
  return (
    <span
      aria-hidden
      className="flex size-8 shrink-0 items-center justify-center rounded-full bg-sidebar-control-surface"
    >
      <AvalonWorkStateIcon state={props.state} />
    </span>
  );
}
