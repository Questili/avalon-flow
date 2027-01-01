import { useAtomValue } from "@effect/atom-react";
import type { AvalonScreenTarget } from "@t3tools/client-runtime/avalon/avalonScreenReads";
import { AVALON_UNDO_MS } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import {
  AVALON_DISMISSED,
  avalonBringBack,
  avalonDismissedNow,
} from "@t3tools/client-runtime/avalon/react/avalonDismissed";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AvalonDismissedItem } from "@t3tools/contracts/avalonBell";
import type { AvalonWidgetId } from "@t3tools/contracts/avalonChat";
import { useMessages } from "gt-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { useRelativeTimeState } from "../hooks/useRelativeTimeState";
import { cn, randomUUID } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAtomCommand } from "../state/use-atom-command";
import { avalonBell } from "./avalonBellState";
import { avalonChatRowWords } from "./avalonChatRowTime";
import { avalonClient } from "./avalonClient";
import { avalonKeepFocus } from "./avalonFocus";
import { AvalonPendingLabel } from "./AvalonPendingLabel";
import { AVALON_MAIN_ID } from "./AvalonSidebar";
import { toastAvalonUndo } from "./avalonUndoToast";
import { SPACE_HAIRLINE, SpaceSurface } from "./space/surfaces";

function useBringBack(environmentId: AvalonScreenTarget["environmentId"]) {
  const m = useMessages();
  const act = useAtomCommand(avalonClient.widgetAction, { reportFailure: false });
  return (item: AvalonDismissedItem) =>
    avalonBringBack(
      {
        item,
        newId: randomUUID,
        post: async (input) => {
          const result = await act({ environmentId, input });
          return AsyncResult.isFailure(result)
            ? { ok: false, cause: squashAtomCommandFailure(result) }
            : { ok: true };
        },
      },
      m,
    );
}

/** After a tap on a card on Home: if that dismissed it, says so, with Undo. */
export function useAvalonDismissedToast(target: AvalonScreenTarget, personId: string | null) {
  const m = useMessages();
  const bringBack = useBringBack(target.environmentId);
  const offer = async (widgetId: AvalonWidgetId) => {
    const item = await avalonDismissedNow(appAtomRegistry, avalonBell, target, widgetId);
    if (item === undefined) return;
    toastAvalonUndo({
      title: m(AVALON_DISMISSED.title),
      detail: item.question,
      timeout: AVALON_UNDO_MS,
      undone: m(AVALON_DISMISSED.back),
      undo: () => bringBack(item),
      place: {
        environmentId: target.environmentId,
        orgId: target.orgId,
        personId: personId ?? undefined,
      },
    });
  };
  return (widgetId: AvalonWidgetId) => void offer(widgetId);
}

/** The last row taken out of the list takes the list with it: the keyboard goes to the page. */
const keepPlace = avalonKeepFocus(undefined, () => document.getElementById(AVALON_MAIN_ID));

/** What this person dismissed lately, folded at first, each with its way back. */
export function AvalonHomeDismissed(props: {
  readonly target: AvalonScreenTarget;
  readonly items: ReadonlyArray<AvalonDismissedItem>;
}) {
  const { items, target } = props;
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const bringBack = useBringBack(target.environmentId);
  const canAct = useAtomValue(avalonClient.widgetAction.permissionAtom(target.environmentId));
  if (items.length === 0 || !canAct) return null;
  return (
    <div ref={keepPlace} tabIndex={-1} className="outline-none">
      <SpaceSurface className="flex flex-col p-1">
        <Button
          variant="ghost"
          size="sm-multiline"
          aria-expanded={open}
          className="justify-start"
          onClick={() => setOpen(!open)}
        >
          {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
          <span className="min-w-0 flex-1 text-start font-medium">{m(AVALON_DISMISSED.title)}</span>
          <Badge size="sm" variant="outline">
            {items.length}
          </Badge>
        </Button>
        {open ? (
          <ul className={cn("flex flex-col divide-y", SPACE_HAIRLINE)}>
            {items.map((item) => (
              <AvalonDismissedRow
                key={`${item.widgetId}:${item.revision}`}
                item={item}
                onBringBack={bringBack}
              />
            ))}
          </ul>
        ) : null}
      </SpaceSurface>
    </div>
  );
}

function AvalonDismissedRow(props: {
  readonly item: AvalonDismissedItem;
  readonly onBringBack: (item: AvalonDismissedItem) => Promise<string | null>;
}) {
  const { item, onBringBack } = props;
  const m = useMessages();
  const when = useRelativeTimeState(item.at);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const undo = async () => {
    setPending(true);
    setProblem(null);
    const why = await onBringBack(item);
    // Once it is back the row goes with the host's next list; its Undo stays held until then.
    if (why === null) return;
    setPending(false);
    setProblem(why);
  };
  return (
    <li className="flex items-start gap-3 px-3 py-2.5">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span dir="auto" className="line-clamp-2 text-sm text-foreground wrap-anywhere">
          {item.question}
        </span>
        <span className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
          {item.from === "" ? null : <span>{m(AVALON_DISMISSED.from(item.from))}</span>}
          <time dateTime={item.at} className="tabular-nums">
            {when.status === "relative" ? avalonChatRowWords(when, m) : null}
          </time>
        </span>
        {problem === null ? null : (
          <p role="alert" className="text-xs font-medium text-destructive-foreground">
            {problem}
          </p>
        )}
      </div>
      <Button
        size="sm"
        variant="outline"
        aria-label={m(AVALON_DISMISSED.undoName(item.question))}
        aria-busy={pending}
        disabled={pending}
        onClick={() => void undo()}
      >
        <AvalonPendingLabel pending={pending}>{m(AVALON_DISMISSED.undo)}</AvalonPendingLabel>
      </Button>
    </li>
  );
}
