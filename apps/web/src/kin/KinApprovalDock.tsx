import { KIN_CHOICE_INLINE_COPY } from "@t3tools/client-runtime/kin/kinChoicePresentation";
import type { KinChatDocks } from "@t3tools/client-runtime/kin/react/useKinChatDocks";
import type { EnvironmentId, KinPersonId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, ChevronUpIcon } from "lucide-react";
import { useState } from "react";

import { ComposerBanner } from "../components/chat/ComposerBanner";
import { Button } from "../components/ui/button";
import { KinCard } from "./KinCards";

export interface KinApprovalDockProps {
  readonly docks: KinChatDocks;
  readonly environmentId: EnvironmentId;
  readonly viewerPersonId: KinPersonId | null;
  readonly direct?: boolean | undefined;
}

export function KinApprovalDock({
  docks,
  environmentId,
  viewerPersonId,
  direct,
}: KinApprovalDockProps) {
  const gt = useGT();
  const m = useMessages();
  const [collapsed, setCollapsed] = useState(true);
  const { item, positionLabel } = docks;
  if (item === null || viewerPersonId === null || !item.widget.awaiting.includes(viewerPersonId))
    return null;
  const { widget } = item;
  const heading = m(KIN_CHOICE_INLINE_COPY.dockHeading[item.kind]);
  return (
    <ComposerBanner.Root detached>
      <div className="flex min-w-0 items-center gap-1 px-2">
        <button
          type="button"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed(!collapsed)}
          className="flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-md text-left text-muted-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {collapsed ? (
            <ChevronUpIcon className="size-4 shrink-0" />
          ) : (
            <ChevronDownIcon className="size-4 shrink-0" />
          )}
          <span className="truncate font-medium">
            {collapsed ? `${heading} · ${item.inline.ask.question}` : heading}
          </span>
        </button>
        {positionLabel === null ? null : (
          <>
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`Previous card`}
              disabled={!docks.canPrevious}
              onClick={docks.previous}
            >
              <ChevronLeftIcon />
            </Button>
            <span aria-live="polite" className="shrink-0 text-muted-foreground">
              {positionLabel}
            </span>
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`Next card`}
              disabled={!docks.canNext}
              onClick={docks.next}
            >
              <ChevronRightIcon />
            </Button>
          </>
        )}
      </div>
      <div
        key={widget.widgetId}
        hidden={collapsed}
        className="max-h-[min(42dvh,26rem)] overflow-y-auto overscroll-contain"
      >
        <KinCard
          docked
          widget={widget}
          environmentId={environmentId}
          viewerPersonId={viewerPersonId}
          orgId={widget.orgId}
          heldFor={null}
          direct={direct}
        />
      </div>
    </ComposerBanner.Root>
  );
}
