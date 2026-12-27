import {
  AVALON_NOTICE_KINDS,
  type AvalonNoticeKind,
} from "@t3tools/client-runtime/avalon/avalonHome";
import { useMessages } from "gt-react";
import {
  AlarmClockIcon,
  AtSignIcon,
  CircleCheckIcon,
  CircleHelpIcon,
  FileIcon,
  KeyRoundIcon,
  LayersIcon,
  type LucideIcon,
  MailIcon,
  MessageSquareIcon,
  ReceiptTextIcon,
  ShieldCheckIcon,
  SignpostIcon,
  UserRoundIcon,
} from "lucide-react";

import { cn } from "../lib/utils";

const ASK = "bg-warning/10 text-warning-foreground";
const QUIET = "bg-foreground/[0.06] text-muted-foreground";
const LOOK: Record<AvalonNoticeKind, { readonly icon: LucideIcon; readonly tone: string }> = {
  approval: { icon: ShieldCheckIcon, tone: ASK },
  decision: { icon: SignpostIcon, tone: ASK },
  question: { icon: CircleHelpIcon, tone: ASK },
  mail: { icon: MailIcon, tone: ASK },
  bill: {
    icon: ReceiptTextIcon,
    tone: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  },
  reminder: { icon: AlarmClockIcon, tone: "bg-sky-500/10 text-sky-600 dark:text-sky-400" },
  mention: {
    icon: AtSignIcon,
    tone: "bg-violet-500/10 text-violet-600 dark:text-violet-400",
  },
  done: { icon: CircleCheckIcon, tone: "bg-success/10 text-success-foreground" },
  chat: { icon: MessageSquareIcon, tone: QUIET },
  person: { icon: UserRoundIcon, tone: QUIET },
  file: { icon: FileIcon, tone: QUIET },
  account: { icon: KeyRoundIcon, tone: QUIET },
  space: { icon: LayersIcon, tone: "bg-indigo-500/10 text-indigo-600 dark:text-indigo-300" },
};

/** What sort of thing a row on Home is, at a glance. */
export function AvalonNoticeMark(props: {
  readonly kind: AvalonNoticeKind;
  readonly late?: boolean;
}) {
  const m = useMessages();
  const { icon: Icon, tone } = LOOK[props.kind];
  return (
    <span
      className={cn(
        "flex size-8 shrink-0 items-center justify-center rounded-full",
        props.late === true ? "bg-destructive/10 text-destructive-foreground" : tone,
      )}
    >
      <Icon aria-hidden className="size-4" />
      <span className="sr-only">{`${m(AVALON_NOTICE_KINDS[props.kind])}. `}</span>
    </span>
  );
}
