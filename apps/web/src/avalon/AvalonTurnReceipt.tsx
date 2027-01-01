import { useMessages } from "gt-react";
import { useAtomValue } from "@effect/atom-react";
import { AVALON_AGENT_CHANGES } from "@t3tools/client-runtime/avalon/avalonAgentPage";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  avalonTurnReceiptOpen,
  AVALON_TURN_RECEIPT_LABEL,
  avalonTurnReceiptRows,
  type AvalonTurnReceiptRow,
} from "@t3tools/client-runtime/avalon/avalonTurnReceipt";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AvalonOrgId,
  type AvalonMessageLink,
  type AvalonTurnChanges,
} from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";

import { Button } from "../components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { useAtomCommand } from "../state/use-atom-command";
import { avalonClient } from "./avalonClient";
import { AvalonCardPresses } from "./AvalonCardPresses";
import { avalonChatRecordPlace } from "./avalonPlaces";
import { AVALON_TOUCH_HIT } from "./avalonTouchHit";

/** "Changed W-25 and W-26" under an agent's reply; a click lists each change with its Undo. */
export function AvalonTurnReceipt(props: {
  readonly line: string;
  readonly turnChanges: AvalonTurnChanges | undefined;
  readonly links: ReadonlyArray<AvalonMessageLink> | undefined;
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  readonly connected: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label={avalonTurnReceiptOpen(props.line)}
            className={`${AVALON_TOUCH_HIT} max-w-full rounded-md pointer-coarse:mb-3.5 px-1 text-left text-xs text-muted-foreground tabular-nums outline-none ring-ring hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset`}
          />
        }
      >
        <span className="block truncate">{props.line}</span>
      </PopoverTrigger>
      <PopoverPopup width="md" padding="compact" align="start" touchBackdrop>
        <AvalonTurnReceiptList {...props} onOpenEntry={() => setOpen(false)} />
      </PopoverPopup>
    </Popover>
  );
}

// Mounted only while the list is open, so a reply's line costs no command or atom subscription.
function AvalonTurnReceiptList(props: {
  readonly turnChanges: AvalonTurnChanges | undefined;
  readonly links: ReadonlyArray<AvalonMessageLink> | undefined;
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  readonly connected: boolean;
  readonly onOpenEntry: () => void;
}) {
  const m = useMessages();
  const { environmentId } = props;
  const orgId = AvalonOrgId.make(props.orgId);
  const undo = useAtomCommand(avalonClient.agentUndoChange, { reportFailure: false });
  const canUndo = useAtomValue(avalonClient.agentUndoChange.permissionAtom(environmentId));
  const [busy, setBusy] = useState<string | null>(null);
  const [refused, setRefused] = useState<{ readonly id: string; readonly text: string } | null>(
    null,
  );
  const { rows, more } = avalonTurnReceiptRows(props.turnChanges);
  // The refreshed reply redraws the row; nothing here patches it.
  const run = async (row: AvalonTurnReceiptRow) => {
    setBusy(row.id);
    setRefused(null);
    const outcome = await undo({
      environmentId,
      input: { orgId, agentId: row.change.agentId, seq: row.change.seq },
    });
    setBusy(null);
    if (AsyncResult.isFailure(outcome))
      setRefused({
        id: row.id,
        text: avalonFailureText(
          squashAtomCommandFailure(outcome),
          AVALON_AGENT_CHANGES.failed,
          undefined,
          m,
        ),
      });
  };
  return (
    <ul aria-label={AVALON_TURN_RECEIPT_LABEL} className="flex flex-col">
      {rows.map((row) => {
        const place = avalonChatRecordPlace(row);
        const name = (
          <span className="truncate text-foreground">{row.title.trim() || row.key}</span>
        );
        const undone = row.undo === "undone";
        return (
          <li key={row.id} className="flex items-start gap-2 py-1.5">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <Link
                to={place.to}
                params={{ environmentId, orgId: props.orgId, ...place.params }}
                search={place.search}
                onClick={props.onOpenEntry}
                className="flex min-w-0 items-baseline gap-1.5 rounded-sm text-sm outline-none ring-ring hover:underline focus-visible:ring-2 focus-visible:ring-inset"
              >
                {name}
              </Link>
              <span className="text-xs text-muted-foreground">
                {undone ? `${row.what} · ${AVALON_AGENT_CHANGES.undone}` : row.what}
              </span>
              {refused?.id === row.id ? (
                <span role="status" className="text-xs text-muted-foreground">
                  {refused.text}
                </span>
              ) : null}
            </div>
            {row.undo === "undo" && canUndo ? (
              <AvalonCardPresses row={row.id} className="shrink-0">
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy !== null || !props.connected}
                  aria-busy={busy === row.id}
                  aria-label={`${AVALON_AGENT_CHANGES.undo} ${row.title.trim() || row.key}: ${row.what}`}
                  onClick={() => void run(row)}
                >
                  {busy === row.id ? AVALON_AGENT_CHANGES.undoing : AVALON_AGENT_CHANGES.undo}
                </Button>
              </AvalonCardPresses>
            ) : null}
          </li>
        );
      })}
      {more === null ? null : <li className="py-1.5 text-xs text-muted-foreground">{more}</li>}
    </ul>
  );
}
