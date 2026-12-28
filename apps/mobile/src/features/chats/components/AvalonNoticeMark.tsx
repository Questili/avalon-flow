import {
  AVALON_NOTICE_KINDS,
  type AvalonNoticeKind,
} from "@t3tools/client-runtime/avalon/avalonHome";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../../components/ui/AppSymbol";
import { cn } from "../../../lib/cn";

const ASK = { tint: "accent-adaptive-amber-700-300", fill: "bg-adaptive-amber-500-a12-a16" };
const QUIET = { tint: "accent-icon-muted", fill: "bg-adaptive-neutral-500-a10-a16" };
const LATE = { tint: "accent-adaptive-rose-600-400", fill: "bg-adaptive-rose-500-a12-a16" };
const LOOK: Record<
  AvalonNoticeKind,
  { readonly icon: AppSymbolName; readonly tint: string; readonly fill: string }
> = {
  approval: { icon: "checkmark.shield", ...ASK },
  decision: { icon: "exclamationmark.circle", ...ASK },
  question: { icon: "questionmark.bubble", ...ASK },
  mail: { icon: "envelope", ...ASK },
  bill: {
    icon: "doc.plaintext",
    tint: "accent-adaptive-emerald-600-400",
    fill: "bg-adaptive-emerald-500-a12-a16",
  },
  reminder: {
    icon: "clock",
    tint: "accent-adaptive-sky-600-400",
    fill: "bg-adaptive-sky-500-a12-a16",
  },
  mention: {
    icon: "at",
    tint: "accent-adaptive-violet-600-400",
    fill: "bg-adaptive-violet-500-a12-a16",
  },
  done: {
    icon: "checkmark.circle",
    tint: "accent-adaptive-emerald-600-400",
    fill: "bg-adaptive-emerald-500-a12-a16",
  },
  chat: { icon: "text.bubble", ...QUIET },
  person: { icon: "person.crop.circle", ...QUIET },
  file: { icon: "doc", ...QUIET },
  account: { icon: "key", ...QUIET },
  space: {
    icon: "square.stack.3d.up",
    tint: "accent-adaptive-indigo-600-300",
    fill: "bg-adaptive-indigo-500-a12-a16",
  },
};

/** What sort of thing a row on the bell's page is, at a glance, with a dot while it is unread. */
export function AvalonNoticeMark(props: {
  readonly kind: AvalonNoticeKind;
  readonly late?: boolean;
  readonly unread?: boolean;
}) {
  const m = useMessages();
  const gt = useGT();
  const { icon, tint, fill } = { ...LOOK[props.kind], ...(props.late === true ? LATE : {}) };
  const kind = m(AVALON_NOTICE_KINDS[props.kind]);
  return (
    <View
      accessible
      accessibilityLabel={props.unread === true ? `${gt`Unread`}. ${kind}` : kind}
      className={cn("size-9 items-center justify-center rounded-full", fill)}
    >
      <SymbolView name={icon} size={18} tintColorClassName={tint} type="monochrome" />
      {props.unread === true ? (
        <View className="absolute -top-0.5 -right-0.5 size-3 rounded-full border-2 border-grouped-card bg-primary" />
      ) : null}
    </View>
  );
}
