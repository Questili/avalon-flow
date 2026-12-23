import {
  AVALON_MONEY,
  type AvalonListOpen,
  type AvalonMoneySuggestionView,
} from "@t3tools/client-runtime/avalon/avalonMoney";
import { avalonSuggestionKeep } from "@t3tools/client-runtime/avalon/avalonLists";
import { AVALON_WORK_COPY } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import type { AvalonListDefinition, AvalonRecord, AvalonRecordKey } from "@t3tools/contracts";

import { Button } from "../components/ui/button";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { avalonClient } from "./avalonClient";
import { AvalonWorkSection } from "./AvalonWorkParts";
import { useAvalonKeepSuggestion } from "./useAvalonMoney";
import type { AvalonWorkTarget } from "./useAvalonWork";

function KeepButtons(props: {
  readonly title: string;
  readonly busy: boolean;
  readonly onKeep: () => void;
  /** Null where Not needed can't drop it. */
  readonly onDecline: (() => void) | null;
}) {
  return (
    <span className="flex shrink-0 items-center gap-1">
      {props.onDecline === null ? null : (
        <Button
          size="xs"
          variant="ghost"
          disabled={props.busy}
          aria-label={`${AVALON_WORK_COPY.decline}: ${props.title}`}
          onClick={props.onDecline}
        >
          {AVALON_WORK_COPY.decline}
        </Button>
      )}
      <Button
        size="xs"
        variant="outline"
        disabled={props.busy}
        aria-label={`${AVALON_WORK_COPY.keep}: ${props.title}`}
        onClick={props.onKeep}
      >
        {AVALON_WORK_COPY.keep}
      </Button>
    </span>
  );
}

/** Money an agent suggested that no figure counts yet, each kept or declined in one tap. */
export function AvalonMoneySuggested(
  props: AvalonWorkTarget & {
    readonly rows: ReadonlyArray<AvalonMoneySuggestionView>;
    readonly more: ReadonlyArray<{ readonly label: string; readonly open: AvalonListOpen }>;
    readonly onOpenKey: (key: AvalonRecordKey) => void;
    readonly onOpenList: (open: AvalonListOpen) => void;
    readonly onChanged: () => void;
  },
) {
  const keep = useAvalonKeepSuggestion(props, props.onChanged);
  return (
    <AvalonWorkSection title={AVALON_MONEY.suggested}>
      <p className="px-2 text-xs text-muted-foreground">{AVALON_MONEY.suggestedNote}</p>
      <ul className="flex flex-col">
        {props.rows.map((row) => (
          <li key={row.key} className="flex flex-col gap-1">
            <div className="flex items-start gap-2">
              <button
                type="button"
                onClick={() => props.onOpenKey(row.key)}
                className="flex min-w-0 flex-1 items-start gap-3 rounded-md px-2 py-1.5 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
              >
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-sm text-foreground">{row.title}</span>
                  <span className="truncate text-xs text-muted-foreground">{row.line}</span>
                </span>
                {row.amount === null ? null : (
                  <span className="shrink-0 text-sm text-foreground tabular-nums">
                    {row.amount}
                  </span>
                )}
              </button>
              {keep.allowed ? (
                <span className="pt-1">
                  <KeepButtons
                    title={row.title}
                    busy={keep.busy}
                    onKeep={() => void keep.act(row, true)}
                    onDecline={() => void keep.act(row, false)}
                  />
                </span>
              ) : null}
            </div>
            {keep.problem?.key === row.key ? (
              <p role="alert" className="px-2 text-xs text-destructive-foreground">
                {keep.problem.text}
              </p>
            ) : null}
          </li>
        ))}
        {props.more.map((more) => (
          <li key={more.open.list}>
            <Button size="xs" variant="ghost" onClick={() => props.onOpenList(more.open)}>
              {more.label}
            </Button>
          </li>
        ))}
      </ul>
    </AvalonWorkSection>
  );
}

/** On a suggested entry's own page: what it is, and Keep or Not needed beside it. */
export function AvalonSuggestionKeep(
  props: AvalonWorkTarget & {
    readonly item: Pick<AvalonRecord, "key" | "rev" | "title" | "list" | "amount">;
    readonly def: AvalonListDefinition | null;
  },
) {
  const { environmentId, orgId, item } = props;
  const keep = useAvalonKeepSuggestion(props, () =>
    appAtomRegistry.refresh(
      avalonClient.workItem({ environmentId, input: { orgId, key: item.key } }),
    ),
  );
  if (!keep.allowed) return null;
  const { note, declines } = avalonSuggestionKeep(item, props.def);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        {note === null ? null : <p className="text-sm text-muted-foreground">{note}</p>}
        <KeepButtons
          title={item.title}
          busy={keep.busy}
          onKeep={() => void keep.act(item, true)}
          onDecline={declines ? () => void keep.act(item, false) : null}
        />
      </div>
      {keep.problem === null ? null : (
        <p role="alert" className="text-xs text-destructive-foreground">
          {keep.problem.text}
        </p>
      )}
    </div>
  );
}
