import { useAtomValue } from "@effect/atom-react";
import {
  avalonSwitcherDot,
  avalonSwitcherLabel,
  type AvalonList,
  type AvalonSwitcherDot,
} from "@t3tools/client-runtime/avalon/avalonListSwitch";
import { useLocation, useNavigate } from "@tanstack/react-router";

import {
  avalonInboxAttentionAtom,
  avalonListShownAt,
  avalonReturnHref,
  noAttentionAtom,
} from "./avalonListSwitch";
import { isChatOnlySession } from "./avalonChatOnlySession";
import { useAvalonHost } from "./useAvalonHost";
import { AVALON_WEB_ONLY } from "./avalonWebOnly";

export interface AvalonListSwitch {
  readonly current: AvalonList;
  readonly dot: AvalonSwitcherDot;
  readonly title: string;
  readonly accessibilityLabel: string;
  readonly switchList: () => void;
}

/** The way from coding threads into Avalon (palette and shortcut); null while no host runs Avalon. */
export function useAvalonListSwitch(): AvalonListSwitch | null {
  const host = useAvalonHost();
  const navigate = useNavigate();
  const current = useLocation({ select: (location) => avalonListShownAt(location.pathname) });
  const hosted = host._tag === "host";
  // Read only over the threads, so the dot costs nothing it doesn't show.
  const avalon = useAtomValue(
    hosted && current === "threads"
      ? avalonInboxAttentionAtom(host.environmentId)
      : noAttentionAtom,
  );
  if (!hosted) return null;
  const dot = avalonSwitcherDot(avalon);
  return {
    current,
    dot,
    ...avalonSwitcherLabel(dot),
    switchList: () => void navigate({ href: avalonReturnHref() }),
  };
}

/** What the sidebar's mark names, or null where it stays T3 Code's home link. */
export function useAvalonBrandProduct(): "Avalon Flow" | "Code" | null {
  const avalonSwitch = useAvalonListSwitch();
  // A teammate's session and the Avalon web app have no coding threads to switch to or go home to.
  if (isChatOnlySession() || AVALON_WEB_ONLY) return "Avalon Flow";
  // With Avalon on, the mark names the area you're in; the destinations above the list move between them.
  if (avalonSwitch !== null) return avalonSwitch.current === "avalon" ? "Avalon Flow" : "Code";
  return null;
}
