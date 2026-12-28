import { AVALON_HOME } from "@t3tools/client-runtime/avalon/avalonHome";
import type { AvalonScreenTarget } from "@t3tools/client-runtime/avalon/avalonScreenReads";
import { Link, useLocation, useRouter } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { ArrowLeftIcon, BellIcon } from "lucide-react";

import { Button } from "../components/ui/button";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { AVALON_TOUCH_HIT } from "./avalonTouchHit";
import { useAvalonHomeMark } from "./useAvalonHomeMark";
import { avalonHostKeptTarget, useAvalonHost } from "./useAvalonHost";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** Opened with the bell, so the page before it in this tab is the one to go back to. */
    avalonFromBell?: true;
  }
}

/** The bell page's way back: to the page the bell was on, else to Chats. */
export function AvalonPhoneBellBack(target: AvalonScreenTarget) {
  const gt = useGT();
  const router = useRouter();
  const fromBell = useLocation({ select: ({ state }) => state.avalonFromBell === true });
  const label = fromBell ? gt`Back` : gt`Back to chats`;
  return (
    <Button
      size="icon-sm"
      variant="ghost"
      aria-label={label}
      className="[-webkit-app-region:no-drag]"
      {...(fromBell
        ? { onClick: () => router.history.back() }
        : { render: <Link to="/avalon/$environmentId/$orgId/chats" params={target} /> })}
    >
      <ArrowLeftIcon className="rtl:rotate-180" />
    </Button>
  );
}

/** The way to what needs this person, in a page's header where no sidebar shows Home. */
export function AvalonPhoneBell() {
  const phone = !useMediaQuery("md");
  const target = avalonHostKeptTarget(useAvalonHost());
  return phone && target ? <Bell {...target} /> : null;
}

function Bell(target: AvalonScreenTarget) {
  const gt = useGT();
  const m = useMessages();
  const { count, news } = useAvalonHomeMark(target);
  const name = m(AVALON_HOME.title);
  const says = count !== null ? gt`${{ count }} waiting on you` : news ? gt`New` : null;
  return (
    <Button
      size="icon-sm"
      variant="ghost"
      aria-label={says === null ? name : `${name}, ${says}`}
      className={`${AVALON_TOUCH_HIT} [-webkit-app-region:no-drag]`}
      render={
        <Link to="/avalon/$environmentId/$orgId" params={target} state={{ avalonFromBell: true }} />
      }
    >
      <span className="relative inline-flex">
        <BellIcon />
        {says === null ? null : (
          <span
            aria-hidden
            className={
              count === null
                ? "absolute -top-0.5 -right-0.5 size-2 rounded-full bg-primary"
                : "absolute -top-2 -right-2.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-warning px-1 text-3xs leading-none font-semibold text-black tabular-nums"
            }
          >
            {count}
          </span>
        )}
      </span>
    </Button>
  );
}
