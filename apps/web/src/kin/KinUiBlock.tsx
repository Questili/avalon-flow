import { formatKinChartValue, kinChartView } from "@t3tools/client-runtime/kin/kinChart";
import {
  KIN_UI_COPY,
  kinUiSelections,
  kinUiAction,
  kinUiSelected,
} from "@t3tools/client-runtime/kin/kinUiRuntime";
import { useKinUiBlock } from "@t3tools/client-runtime/kin/react/kinUiHooks";
import type {
  EnvironmentId,
  KinUiNode,
  KinUiRef,
  KinUiSubscribeInput,
  KinUiCell,
  KinUiRow,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { ArrowDownIcon, ArrowUpDownIcon, ArrowUpIcon } from "lucide-react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogPanel,
  DialogFooter,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { NumberField, NumberFieldGroup, NumberFieldInput } from "../components/ui/number-field";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectPopup,
  SelectItem,
} from "../components/ui/select";
import { KinChart } from "./KinChart";
import { kinHookApp } from "./kinHookApp";

type View = NonNullable<ReturnType<typeof useKinUiBlock>>;
type OnReply = ((text: string) => void) | undefined;
const cell = (value: KinUiCell | undefined) => String(value ?? "–");

export function KinUiBlock(props: {
  readonly environmentId: EnvironmentId;
  readonly input: KinUiSubscribeInput;
  readonly figure: KinUiRef;
  readonly onReply?: OnReply;
}) {
  const gt = useGT();
  const view = useKinUiBlock(kinHookApp, props.environmentId, props.input);
  return (
    <section
      data-kin-ui={props.figure.figureId}
      aria-label={props.figure.title}
      className="@container flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card px-4 py-3 text-sm wrap-anywhere"
    >
      <h3 className="font-medium">{props.figure.title}</h3>
      {view === undefined ? (
        <p aria-busy="true" className="text-muted-foreground">
          {props.figure.fallback}
        </p>
      ) : !view ? (
        <p className="text-muted-foreground">{gt`Unavailable`}</p>
      ) : (
        <>
          <UiNode view={view} id={view.snapshot.root} reply={props.onReply} />
          <Review view={view} />
        </>
      )}
    </section>
  );
}

function Review({ view }: { readonly view: View }) {
  const gt = useGT();
  const m = useMessages();
  const { review, settle } = view;
  if (review.phase === "done")
    return (
      <div role="status">
        <Badge variant="success">{gt`Saved`}</Badge>
      </div>
    );
  if (review.phase === "error")
    return (
      <p role="alert" className="text-destructive">
        {m(KIN_UI_COPY.checkRecordBeforeChange)}
      </p>
    );
  if (review.phase !== "reviewing" && review.phase !== "confirming")
    return review.phase === "idle" ? null : <p role="status">{gt`Loading…`}</p>;
  const busy = review.phase === "confirming";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) void settle(false);
      }}
    >
      <DialogPopup showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{gt`Review changes`}</DialogTitle>
          <DialogDescription>
            <span className="wrap-anywhere">{review.proposal.record}</span>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <dl className="space-y-4 wrap-anywhere">
            {review.proposal.changes.map((change) => (
              <div key={change.field}>
                <dt className="font-medium first-letter:uppercase">{change.field}</dt>
                <dd className="mt-1 grid grid-cols-2 gap-3 whitespace-pre-wrap">
                  <div>
                    <p className="text-xs text-muted-foreground">{gt`Before`}</p>
                    <bdi>{change.before === "" ? '""' : cell(change.before)}</bdi>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">{gt`After`}</p>
                    <bdi>{change.after === "" ? '""' : cell(change.after)}</bdi>
                  </div>
                </dd>
              </div>
            ))}
          </dl>
        </DialogPanel>
        <DialogFooter>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => void settle(false)}
          >{gt`Cancel`}</Button>
          <Button disabled={busy} onClick={() => void settle(true)}>{gt`Confirm`}</Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function Field({
  view,
  bind,
  label,
}: {
  readonly view: View;
  readonly bind: string;
  readonly label: string;
}) {
  const slot = view.snapshot.state.find((one) => one.id === bind);
  if (!slot) return null;
  const value = view.local.values[bind];
  const set = (next: KinUiCell) => view.change({ kind: "set", id: bind, value: next });
  if (slot.type === "boolean")
    return (
      <label className="flex items-center gap-2">
        <Checkbox checked={value === true} onCheckedChange={set} />
        {label}
      </label>
    );
  return (
    <label className="flex min-w-0 flex-col gap-1.5 text-sm">
      {label}
      {slot.type === "choice" ? (
        <Select value={String(value)} onValueChange={set}>
          <SelectTrigger aria-label={label}>
            <SelectValue />
          </SelectTrigger>
          <SelectPopup>
            {slot.options.map((option) => (
              <SelectItem key={option} value={option}>
                {option}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      ) : slot.type === "number" ? (
        <NumberField min={slot.min} max={slot.max} value={Number(value)} onValueChange={set}>
          <NumberFieldGroup>
            <NumberFieldInput aria-label={label} />
          </NumberFieldGroup>
        </NumberField>
      ) : (
        <Input value={String(value)} onChange={(event) => set(event.target.value)} />
      )}
    </label>
  );
}

function Rows({
  view,
  node,
}: {
  readonly view: View;
  readonly node: Extract<KinUiNode, { kind: "table" | "spaceView" }>;
}) {
  const gt = useGT();
  const m = useMessages();
  const data = view.projection.data.get(node.data);
  if (!data) return <p className="text-muted-foreground">{gt`Unavailable`}</p>;
  const rows = view.projection.tables.get(node.id) ?? data.rows;
  const columns =
    node.kind === "table"
      ? node.columns.filter((column) => data.columns.includes(column.field))
      : data.columns.map((field) => ({ field, label: field }));
  const sort = view.local.sorts[node.id];
  const picks = kinUiSelections(view.snapshot, node.data);
  const selectable = view.canEdit && picks.length > 0 && rows.some((row) => row.editable);
  const pick = (row: KinUiRow) => {
    if (!selectable || !row.editable || !row.key) return null;
    const key = row.key;
    const selected = picks.every((id) => view.local.values[id] === key);
    return (
      <Button
        size="sm"
        variant={selected ? "default" : "outline"}
        aria-pressed={selected}
        onClick={() => {
          for (const id of picks) view.change({ kind: "set", id, value: key });
        }}
      >
        {selected ? gt`Selected` : gt`Select`}
      </Button>
    );
  };
  if (rows.length === 0) return <p className="text-muted-foreground">{gt`No results`}</p>;
  if (!columns.length) return <p className="text-muted-foreground">{gt`Unavailable`}</p>;
  const scope = rows.some((row) => row.key !== undefined) ? (
    <p className="text-xs text-muted-foreground">{m(KIN_UI_COPY.shownRowsOnly)}</p>
  ) : null;
  if (node.kind === "spaceView" && node.layout === "summary")
    return (
      <div>
        <p className="text-xl font-semibold tabular-nums">{rows.length}</p>
        {scope}
      </div>
    );
  if (node.kind === "spaceView" && node.layout === "list")
    return (
      <div>
        <ul className="divide-y divide-border">
          {rows.map((row, i) => (
            <li key={row.key ?? i} className="flex items-center justify-between gap-3 py-2">
              <div>
                {row.cells.map((value, index) => (
                  <p
                    key={data.columns[index]}
                    className={index === 0 ? "font-medium" : "text-xs text-muted-foreground"}
                  >
                    {cell(value)}
                  </p>
                ))}
              </div>
              {pick(row)}
            </li>
          ))}
        </ul>
        {scope}
      </div>
    );
  return (
    <div className="min-w-0 space-y-2">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm tabular-nums">
          <thead>
            <tr>
              {columns.map(({ field, label }) => {
                const active = sort?.field === field;
                const Icon = !active
                  ? ArrowUpDownIcon
                  : sort.descending
                    ? ArrowDownIcon
                    : ArrowUpIcon;
                return (
                  <th
                    scope="col"
                    key={field}
                    className="py-1 pr-3 text-xs font-medium text-muted-foreground"
                    aria-sort={!active ? undefined : sort.descending ? "descending" : "ascending"}
                  >
                    {node.kind === "table" && node.sortable ? (
                      <Button
                        size="xs-multiline"
                        variant="ghost"
                        onClick={() => view.change({ kind: "sort", id: node.id, field })}
                      >
                        {label}
                        <Icon aria-hidden />
                      </Button>
                    ) : (
                      label
                    )}
                  </th>
                );
              })}
              {selectable ? <th aria-label={gt`Select`} /> : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={row.key ?? i} className="border-t border-border/70">
                {columns.map(({ field }) => (
                  <td className="min-w-20 py-2 pr-3" key={field}>
                    {cell(row.cells[data.columns.indexOf(field)])}
                  </td>
                ))}
                {selectable ? <td className="py-1 text-right">{pick(row)}</td> : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {scope}
    </div>
  );
}

function UiNode({
  id,
  view,
  reply,
}: {
  readonly id: string;
  readonly view: View;
  readonly reply: OnReply;
}) {
  const { snapshot, local, projection, change, review } = view;
  const node = snapshot.nodes.find((one) => one.id === id);
  if (!node) return null;
  const child = (key: string) => <UiNode key={key} view={view} id={key} reply={reply} />;
  switch (node.kind) {
    case "grid":
      return (
        <div
          className="grid min-w-0 gap-4"
          style={{
            gridTemplateColumns: `repeat(auto-fit,minmax(min(100%,max(9rem,calc((100% - ${node.columns - 1}rem) / ${node.columns}))),1fr))`,
          }}
        >
          {node.children.map(child)}
        </div>
      );
    case "stack":
    case "calculator":
      return (
        <div
          className={
            node.kind === "stack" && node.direction === "horizontal"
              ? "flex min-w-0 flex-wrap items-center gap-4"
              : "flex min-w-0 flex-col gap-4"
          }
        >
          {node.children.map(child)}
        </div>
      );
    case "chart":
      return <KinChart view={kinChartView(node.chart)} />;
    case "metric": {
      const value = projection.metrics.get(id);
      return (
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">{node.label}</p>
          <output className="text-2xl font-semibold tracking-tight tabular-nums">
            {node.format && typeof value === "number"
              ? formatKinChartValue(node.format, value)
              : cell(value)}
          </output>
        </div>
      );
    }
    case "table":
    case "spaceView":
      return <Rows view={view} node={node} />;
    case "tabs": {
      const active =
        node.items.find((item) => item.value === local.values[node.bind]) ?? node.items[0];
      return (
        <div className="min-w-0 space-y-3">
          <div className="flex flex-wrap gap-1">
            {node.items.map((item) => (
              <div key={item.value} className="max-w-full">
                <Button
                  size="sm-multiline"
                  variant={active === item ? "secondary" : "ghost"}
                  aria-pressed={active === item}
                  onClick={() => change({ kind: "set", id: node.bind, value: item.value })}
                >
                  {item.label}
                </Button>
              </div>
            ))}
          </div>
          {active ? child(active.child) : null}
        </div>
      );
    }
    case "slider": {
      const slot = snapshot.state.find((one) => one.id === node.bind);
      if (slot?.type !== "number") return null;
      return (
        <label className="flex min-w-0 flex-col gap-1">
          <span className="flex items-baseline justify-between gap-3">
            {node.label}
            <Badge variant="secondary">{cell(local.values[node.bind])}</Badge>
          </span>
          <input
            aria-label={node.label}
            className="h-7 w-full accent-primary"
            type="range"
            min={slot.min}
            max={slot.max}
            step={node.step}
            value={Number(local.values[node.bind])}
            onChange={(event) =>
              change({ kind: "set", id: node.bind, value: event.target.valueAsNumber })
            }
          />
        </label>
      );
    }
    case "filterBar":
      return projection.data.has(node.data) ? (
        <div className="grid min-w-0 gap-3 @lg:grid-cols-2">
          {node.filters.map((field) => (
            <Field key={field.bind} view={view} {...field} />
          ))}
        </div>
      ) : null;
    case "actionButton":
    case "form": {
      const action = kinUiAction(node);
      const allowed =
        action?.kind === "spaceEdit"
          ? view.canEdit && kinUiSelected(action, local, projection) !== null
          : !!reply;
      const busy = review.phase !== "idle" && review.phase !== "done" && review.phase !== "error";
      return (
        <div className="flex min-w-0 flex-col items-start gap-3">
          {node.kind === "form"
            ? node.fields.map((field) => (
                <div key={field.bind} className="w-full">
                  <Field view={view} {...field} />
                </div>
              ))
            : null}
          <div className="max-w-full">
            <Button
              size="multiline"
              disabled={!allowed || busy}
              onClick={() => view.act(node, reply)}
            >
              {node.kind === "form" ? node.submit.label : node.label}
            </Button>
          </div>
        </div>
      );
    }
  }
}
