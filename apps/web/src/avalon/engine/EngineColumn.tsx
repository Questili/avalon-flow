import { AVALON_ENGINE_COPY } from "@t3tools/client-runtime/avalon/engine/copy";
import { avalonEngineToday } from "@t3tools/client-runtime/avalon/engine/cells";
import {
  AVALON_COLUMN_COPY,
  avalonPastedLines,
} from "@t3tools/client-runtime/avalon/engine/column";
import type { AvalonEngineListPlace } from "@t3tools/client-runtime/avalon/engine/hooks";
import type { AvalonViewQuery } from "@t3tools/client-runtime/avalon/engine/lists";
import { AVALON_MANY_COPY } from "@t3tools/client-runtime/avalon/engine/many";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_WORK_COPY } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import type { AvalonDraftValue } from "@t3tools/client-runtime/avalon/engine/forms";
import type { AvalonLookContext } from "@t3tools/client-runtime/avalon/engine/lookTypes";
import type {
  AvalonEngineColumn,
  AvalonEngineListBlock,
  AvalonEngineRow,
} from "@t3tools/contracts/avalonEngine";
import { useGT, useLocale, useMessages } from "gt-react";
import { useId, useRef, type KeyboardEvent } from "react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { useStableCallback } from "../../hooks/useStableCallback";
import { cn } from "../../lib/utils";
import { useAvalonFormDiscard, useAvalonLeaveGuard } from "../AvalonFormDiscard";
import { SPACE_HAIRLINE, SpaceHeading, SpaceRowSkeletons, SpaceSurface } from "../space/surfaces";
import { useAvalonColumn } from "./engineColumnHooks";
import { EngineDayField } from "./EngineDayField";
import { useSaid } from "./EngineMany";
import type { EngineHost } from "./engineHost";

type Box = ReturnType<ReturnType<typeof useAvalonColumn>["boxOf"]>;

/** One field typed down a list, in the list's own place: a box in every row and one Save. */
export function EngineColumn(props: {
  readonly host: EngineHost;
  readonly draftKey: string;
  readonly place: AvalonEngineListPlace;
  readonly block: AvalonEngineListBlock;
  readonly column: AvalonEngineColumn;
  readonly query: AvalonViewQuery;
  readonly seq: number;
  readonly context: AvalonLookContext;
  readonly onClose: () => void;
}) {
  const { block, column, host } = props;
  const gt = useGT();
  const m = useMessages();
  const list = useRef<HTMLUListElement>(null);
  const say = useSaid(() => host.saved?.(), props.place.space);
  const locale = useLocale();
  const filling = useAvalonColumn({
    target: host.target,
    draftKey: props.draftKey,
    place: props.place,
    block,
    column,
    query: props.query,
    seq: props.seq,
    online: host.online,
    context: { currency: host.currency, m, locale },
    look: props.context,
    onSaved: (saved) => say(m(AVALON_MANY_COPY.saved(saved.changes)), saved),
    onDone: props.onClose,
  });
  const { count, missing, rows, says, stale } = filling;
  const typed = count > 0;
  const hasDraft = typed || missing.length > 0;
  const leave = () => {
    filling.drop();
    props.onClose();
  };
  const discard = useAvalonFormDiscard(hasDraft, leave);
  const guard = useAvalonLeaveGuard(hasDraft, filling.drop);
  const boxes = () => [...(list.current?.querySelectorAll<HTMLElement>("[data-column-box]") ?? [])];
  const go = (from: EventTarget & HTMLElement, by: number) => {
    const all = boxes();
    const next = all[all.indexOf(from) + by];
    next?.focus();
    return next !== undefined;
  };
  const save = async () => {
    await filling.save();
    requestAnimationFrame(() =>
      list.current?.querySelector<HTMLElement>("[data-column-box][aria-invalid]")?.focus(),
    );
  };
  const onPut = useStableCallback(filling.put);
  const onKey = useStableCallback((event: KeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing || event.altKey) return;
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      return void save();
    }
    const by =
      event.key === "ArrowDown" || (event.key === "Enter" && !event.shiftKey)
        ? 1
        : event.key === "ArrowUp" || event.key === "Enter"
          ? -1
          : 0;
    if (by === 0) return;
    event.preventDefault();
    go(event.currentTarget, by);
  });
  const onPaste = useStableCallback((row: AvalonEngineRow, text: string) => {
    const last = filling.fill(row, text);
    requestAnimationFrame(() =>
      list.current
        ?.querySelector<HTMLElement>(`[data-column-row="${CSS.escape(last.id)}"] [data-column-box]`)
        ?.focus(),
    );
  });
  const unit = column.type._tag === "number" ? column.type.unit : undefined;
  return (
    <section
      className="flex w-full max-w-2xl min-w-0 flex-col gap-3"
      data-engine-column={column.name}
    >
      {/* The way to save stays in reach however far down the list the typing is. */}
      <div className="sticky top-0 z-10 -my-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 bg-background py-2">
        <SpaceHeading title={unit === undefined ? column.label : `${column.label} (${unit})`} />
        <p role="status" className="min-w-0 text-sm text-destructive-foreground empty:hidden">
          {says}
        </p>
        <div className="ms-auto flex items-center gap-1.5">
          <Button size="sm" variant="outline" disabled={filling.saving} onClick={discard.close}>
            {gt`Cancel`}
          </Button>
          <Button
            size="sm"
            disabled={!typed || filling.saving || !host.online || !host.may}
            aria-busy={filling.saving}
            onClick={() => void save()}
          >
            {m(AVALON_COLUMN_COPY.save(count))}
          </Button>
        </div>
      </div>
      {filling.failed !== null ? (
        <div className="flex flex-col items-start gap-3">
          <Alert variant="error">
            <AlertDescription>{filling.failed}</AlertDescription>
          </Alert>
          <Button size="sm" variant="outline" onClick={filling.retry}>
            {m(AVALON_RETRY)}
          </Button>
        </div>
      ) : rows === null ? (
        <SpaceRowSkeletons />
      ) : (
        <>
          {stale === null ? null : (
            <div className="flex flex-wrap items-center gap-3">
              <Alert variant="error" className="min-w-0 flex-1">
                <AlertDescription>{stale}</AlertDescription>
              </Alert>
              <Button size="sm" variant="outline" onClick={filling.retry}>
                {m(AVALON_RETRY)}
              </Button>
            </div>
          )}
          {missing.length === 0 ? null : (
            <div className="flex flex-wrap items-center gap-3">
              <Alert variant="error" className="min-w-0 flex-1">
                <AlertDescription>
                  {m(AVALON_COLUMN_COPY.removedFromList(missing.length))}
                </AlertDescription>
              </Alert>
              <Button size="sm" variant="outline" onClick={() => filling.dropMissing()}>
                {m(AVALON_COLUMN_COPY.discardRemoved)}
              </Button>
            </div>
          )}
          <SpaceSurface className="overflow-clip">
            <ul ref={list} className={cn("flex flex-col divide-y", SPACE_HAIRLINE)}>
              {rows.map((row) => {
                const box = filling.boxOf(row);
                return (
                  <ColumnRow
                    today={avalonEngineToday(props.context)}
                    key={row.id}
                    row={row}
                    column={column}
                    value={box.value}
                    may={box.may}
                    problem={box.problem}
                    currency={box.currency}
                    moved={box.moved}
                    onPut={onPut}
                    onKey={onKey}
                    onPaste={onPaste}
                  />
                );
              })}
            </ul>
          </SpaceSurface>
        </>
      )}
      {discard.ask}
      {guard}
    </section>
  );
}

function ColumnRow(
  props: Box & {
    readonly row: AvalonEngineRow;
    readonly column: AvalonEngineColumn;
    readonly today: string;
    readonly onPut: (row: AvalonEngineRow, value: AvalonDraftValue) => void;
    readonly onKey: (event: KeyboardEvent<HTMLElement>) => void;
    readonly onPaste: (row: AvalonEngineRow, text: string) => void;
  },
) {
  const { column, moved, problem, row } = props;
  const { type } = column;
  const gt = useGT();
  const m = useMessages();
  const id = useId();
  const value = typeof props.value === "string" ? props.value : "";
  const put = (next: string) => props.onPut(row, next);
  const note = problem ?? (moved === null ? null : AVALON_WORK_COPY.nowSays(moved || gt`nothing`));
  const control = {
    disabled: !props.may,
    "aria-labelledby": props.currency ? `${id}-name ${id}-currency` : `${id}-name`,
    "aria-describedby": note === null ? undefined : `${id}-note`,
    "aria-invalid": problem !== null || undefined,
    "data-column-box": "",
  };
  const numeric = type._tag === "number" || type._tag === "money";
  return (
    <li
      data-column-row={row.id}
      onPaste={(event) => {
        const text = event.clipboardData.getData("text/plain");
        const typedIn = type._tag !== "choice" && type._tag !== "date";
        if (typedIn && avalonPastedLines(text).length < 2) return;
        event.preventDefault();
        props.onPaste(row, text);
      }}
      // Rows out of sight cost nothing to draw, and stay in reach of Tab and of the page's own find.
      className="flex min-h-12 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-1.5 [contain-intrinsic-size:auto_3rem] [content-visibility:auto]"
    >
      <span
        id={`${id}-name`}
        className={cn(
          "min-w-0 flex-1 basis-0 text-sm font-medium wrap-anywhere text-foreground",
          !props.currency && "line-clamp-2",
        )}
      >
        {row.title.trim() || m(AVALON_ENGINE_COPY.untitled)}
      </span>
      {props.currency && (
        <span id={`${id}-currency`} className="shrink-0 text-xs font-medium text-muted-foreground">
          {props.currency}
        </span>
      )}
      <span
        className={cn(
          "shrink-0",
          numeric ? "w-32" : type._tag === "text" ? "w-1/2 max-w-80" : "w-44",
        )}
      >
        {type._tag === "choice" ? (
          <Select
            disabled={!props.may}
            value={value}
            onValueChange={(next) => put(typeof next === "string" ? next : "")}
          >
            <SelectTrigger {...control}>
              <SelectValue>
                {type.of.find((one) => one.id === value)?.label ?? (
                  <span className="text-muted-foreground">{gt`Choose`}</span>
                )}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup alignItemWithTrigger={false}>
              <SelectItem value="">{gt`None`}</SelectItem>
              {type.of.map((one) => (
                <SelectItem key={one.id} value={one.id}>
                  {one.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        ) : type._tag === "date" ? (
          <span className="grid">
            <EngineDayField control={control} today={props.today} value={value} onChange={put} />
          </span>
        ) : (
          <Input
            {...control}
            nativeInput
            autoComplete="off"
            inputMode={numeric ? "decimal" : undefined}
            value={value}
            className={numeric ? "[&_input]:text-end" : undefined}
            onFocus={(event) => event.currentTarget.select()}
            onKeyDown={props.onKey}
            onChange={(event) => put(event.currentTarget.value)}
          />
        )}
      </span>
      {note === null ? null : (
        <p
          id={`${id}-note`}
          className={cn(
            "basis-full text-end text-xs",
            problem === null ? "text-muted-foreground" : "text-destructive-foreground",
          )}
        >
          {note}
        </p>
      )}
    </li>
  );
}
