import { formatKinChartValue, kinChartView } from "@t3tools/client-runtime/kin/kinChart";
import {
  KIN_UI_COPY,
  kinUiAction,
  kinUiSelected,
  kinUiSelections,
} from "@t3tools/client-runtime/kin/kinUiRuntime";
import { useKinUiBlock } from "@t3tools/client-runtime/kin/react/kinUiHooks";
import type {
  EnvironmentId,
  KinUiCell,
  KinUiNode,
  KinUiRef,
  KinUiRow,
  KinUiSubscribeInput,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { use, useRef, useState, type ComponentRef } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { AppText as Text, AppTextInput } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { Chip } from "../../../components/ui/Chip";
import { IconButton } from "../../../components/ui/IconButton";
import { Sheet } from "../../../components/ui/Sheet";
import { SheetScrollView } from "../../../components/ui/SheetScrollView";
import { SliderRow } from "../../../components/ui/SliderRow";
import { ThemedSwitch } from "../../../components/ui/ThemedSwitch";
import { KinFeedReveal } from "../components/kinFeedReveal";
import { kinHookApp } from "../state/kinHookApp";
import { KinChart } from "./KinChart";

type Figure = NonNullable<ReturnType<typeof useKinUiBlock>>;
type Reply = ((text: string) => void) | undefined;
const cell = (value: KinUiCell | undefined) => String(value ?? "–");

export function KinUiBlock(props: {
  readonly environmentId: EnvironmentId;
  readonly input: KinUiSubscribeInput;
  readonly figure: KinUiRef;
  readonly onReply?: Reply;
}) {
  const gt = useGT();
  const view = useKinUiBlock(kinHookApp, props.environmentId, props.input);
  return (
    <View className="w-full gap-3 rounded-[20px] border border-border bg-card-alt p-4">
      <Text accessibilityRole="header" textRole="headline" className="font-t3-bold">
        {props.figure.title}
      </Text>
      {view ? (
        <>
          <UiNode
            key={view.snapshot.revision}
            view={view}
            id={view.snapshot.root}
            reply={props.onReply}
          />
          <Review view={view} />
        </>
      ) : (
        <Text
          textRole="footnote"
          accessibilityState={{ busy: view === undefined }}
          className="text-foreground-muted"
        >
          {view === undefined ? props.figure.fallback : gt`Unavailable`}
        </Text>
      )}
    </View>
  );
}

function Review({ view }: { readonly view: Figure }) {
  const gt = useGT();
  const m = useMessages();
  const { review, settle } = view;
  if (review.phase === "idle") return null;
  if (review.phase === "error")
    return (
      <Text accessibilityRole="alert" textRole="footnote" className="text-danger-foreground">
        {m(KIN_UI_COPY.checkRecordBeforeChange)}
      </Text>
    );
  if (review.phase !== "reviewing" && review.phase !== "confirming")
    return (
      <Text accessibilityLiveRegion="polite" textRole="footnote" className="text-foreground-muted">
        {review.phase === "done" ? gt`Saved` : gt`Loading…`}
      </Text>
    );
  const busy = review.phase === "confirming";
  const cancel = () => void settle(false);
  return (
    <Sheet title={gt`Review changes`} dismissDisabled={busy} onClose={cancel}>
      <SheetScrollView contentContainerClassName="gap-4 px-5 pt-4">
        <Text textRole="headline" className="font-t3-bold">
          {review.proposal.record}
        </Text>
        {review.proposal.changes.map((change) => (
          <View key={change.field} className="gap-2 border-t border-border pt-3">
            <Text className="font-t3-medium">{change.field}</Text>
            <View className="flex-row flex-wrap gap-3">
              {(["before", "after"] as const).map((side) => (
                <View key={side} className="grow basis-32 gap-1">
                  <Text textRole="footnote" className="text-foreground-muted">
                    {side === "before" ? gt`Before` : gt`After`}
                  </Text>
                  <Text>{change[side] === "" ? '""' : cell(change[side])}</Text>
                </View>
              ))}
            </View>
          </View>
        ))}
        <View className="flex-row flex-wrap gap-3 pt-2">
          <View className="grow basis-32">
            <Button fullWidth tone="outline" label={gt`Cancel`} disabled={busy} onPress={cancel} />
          </View>
          <View className="grow basis-32">
            <Button
              fullWidth
              tone="primary"
              label={gt`Confirm`}
              loading={busy}
              onPress={() => void settle(true)}
            />
          </View>
        </View>
      </SheetScrollView>
    </Sheet>
  );
}

function Field({
  view,
  bind,
  label,
  step,
}: {
  readonly view: Figure;
  readonly bind: string;
  readonly label: string;
  readonly step?: number;
}) {
  const gt = useGT();
  const reveal = use(KinFeedReveal);
  const box = useRef<ComponentRef<typeof View>>(null);
  const onFocus = () => {
    if (box.current) reveal(box.current);
  };
  const slot = view.snapshot.state.find((one) => one.id === bind);
  // Keep incomplete decimals only while typing, never across a viewer snapshot.
  const [editing, setEditing] = useState<{ snapshot: Figure["snapshot"]; text: string } | null>(
    null,
  );
  if (editing && editing.snapshot !== view.snapshot) setEditing(null);
  if (!slot) return null;
  const value = view.local.values[bind];
  const set = (next: KinUiCell) => view.change({ kind: "set", id: bind, value: next });
  const adjust = (delta: number) => {
    setEditing(null);
    set(Number(value) + delta);
  };
  if (slot.type === "boolean")
    return (
      <View className="min-h-11 flex-row items-center gap-3">
        <Text className="flex-1">{label}</Text>
        <ThemedSwitch accessibilityLabel={label} value={value === true} onValueChange={set} />
      </View>
    );
  return (
    <View ref={box} className="gap-1.5">
      <Text textRole="footnote" className="font-t3-medium">
        {label}
      </Text>
      {slot.type === "choice" ? (
        <View className="flex-row flex-wrap gap-3 py-1.5">
          {slot.options.map((option) => (
            <Chip
              key={option}
              wrap
              label={option}
              selected={value === option}
              onPress={() => set(option)}
            />
          ))}
        </View>
      ) : slot.type === "number" ? (
        <View className="flex-row items-center gap-1">
          {step ? (
            <IconButton
              icon="minus"
              accessibilityLabel={gt`Decrease ${{ label }}`}
              disabled={slot.min !== undefined && Number(value) - step < slot.min}
              onPress={() => adjust(-step)}
            />
          ) : null}
          <AppTextInput
            className="min-w-0 flex-1"
            accessibilityLabel={label}
            onFocus={onFocus}
            keyboardType="numbers-and-punctuation"
            value={editing?.text ?? cell(value)}
            onChangeText={(text) => {
              setEditing({ snapshot: view.snapshot, text });
              if (text.trim()) set(Number(text.replace(",", ".")));
            }}
            onBlur={() => setEditing(null)}
          />
          {step ? (
            <IconButton
              icon="plus"
              accessibilityLabel={gt`Increase ${{ label }}`}
              disabled={slot.max !== undefined && Number(value) + step > slot.max}
              onPress={() => adjust(step)}
            />
          ) : null}
        </View>
      ) : (
        <AppTextInput
          accessibilityLabel={label}
          onFocus={onFocus}
          value={cell(value)}
          onChangeText={set}
        />
      )}
    </View>
  );
}

function Rows({
  view,
  node,
}: {
  readonly view: Figure;
  readonly node: Extract<KinUiNode, { kind: "table" | "spaceView" }>;
}) {
  const gt = useGT();
  const m = useMessages();
  const data = view.projection.data.get(node.data);
  const columns = !data
    ? []
    : node.kind === "table"
      ? node.columns.filter(({ field }) => data.columns.includes(field))
      : data.columns.map((field) => ({ field, label: field }));
  if (!data || !columns.length)
    return <Text textRole="footnote" className="text-foreground-muted">{gt`Unavailable`}</Text>;
  const rows = view.projection.tables.get(node.id) ?? data.rows;
  if (!rows.length)
    return <Text textRole="footnote" className="text-foreground-muted">{gt`No results`}</Text>;
  const picks = kinUiSelections(view.snapshot, node.data);
  const selectable = view.canEdit && picks.length > 0 && rows.some((row) => row.editable);
  const pick = (row: KinUiRow) => {
    const key = row.key;
    if (!selectable || !row.editable || !key) return null;
    const selected = picks.every((id) => view.local.values[id] === key);
    return (
      <Chip
        wrap
        label={selected ? gt`Selected` : gt`Select`}
        selected={selected}
        onPress={() => {
          for (const id of picks) view.change({ kind: "set", id, value: key });
        }}
      />
    );
  };
  const sort = view.local.sorts[node.id];
  const layout = node.kind === "spaceView" ? node.layout : "table";
  return (
    <View className="gap-2">
      {layout === "summary" ? (
        <Text className="font-t3-bold text-2xl tabular-nums">{rows.length}</Text>
      ) : layout === "list" ? (
        rows.map((row, index) => (
          <View
            key={row.key ?? index}
            className="min-h-11 flex-row items-center gap-3 border-t border-border-subtle py-2"
          >
            <View className="flex-1 gap-1">
              {row.cells.map((value, i) => (
                <Text
                  key={data.columns[i]}
                  textRole="footnote"
                  className={i === 0 ? "font-t3-medium" : "text-foreground-muted"}
                >
                  {cell(value)}
                </Text>
              ))}
            </View>
            {pick(row)}
          </View>
        ))
      ) : (
        <ScrollView horizontal keyboardShouldPersistTaps="handled" contentContainerClassName="grow">
          <View
            className="grow"
            style={{ minWidth: columns.length * 124 - 12 + (selectable ? 108 : 0) }}
          >
            <View className="flex-row items-center gap-3">
              {columns.map(({ field, label }) => {
                const active = sort?.field === field;
                return node.kind === "table" && node.sortable ? (
                  <Pressable
                    key={field}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    className="min-h-11 flex-1 justify-center active:opacity-60"
                    onPress={() => view.change({ kind: "sort", id: node.id, field })}
                  >
                    <Text textRole="footnote" className="font-t3-medium text-primary-text">
                      {label} {!active ? "↕" : sort.descending ? "↓" : "↑"}
                    </Text>
                  </Pressable>
                ) : (
                  <Text
                    key={field}
                    textRole="footnote"
                    className="flex-1 font-t3-medium text-foreground-muted"
                  >
                    {label}
                  </Text>
                );
              })}
              {selectable ? <View className="w-24" /> : null}
            </View>
            {rows.map((row, index) => (
              <View
                key={row.key ?? index}
                className="flex-row items-center gap-3 border-t border-border-subtle py-2"
              >
                {columns.map(({ field }) => (
                  <Text key={field} textRole="footnote" className="flex-1 tabular-nums">
                    {cell(row.cells[data.columns.indexOf(field)])}
                  </Text>
                ))}
                {selectable ? <View className="w-24 items-end">{pick(row)}</View> : null}
              </View>
            ))}
          </View>
        </ScrollView>
      )}
      {rows.some((row) => row.key !== undefined) ? (
        <Text textRole="caption" className="text-foreground-muted">
          {m(KIN_UI_COPY.shownRowsOnly)}
        </Text>
      ) : null}
    </View>
  );
}

function UiNode({
  id,
  view,
  reply,
}: {
  readonly id: string;
  readonly view: Figure;
  readonly reply: Reply;
}) {
  const { snapshot, local, projection, change, review } = view;
  const node = snapshot.nodes.find((one) => one.id === id);
  if (!node) return null;
  const child = (key: string) => <UiNode key={key} id={key} view={view} reply={reply} />;
  switch (node.kind) {
    case "grid":
      return (
        <View className="-mx-1.5 flex-row flex-wrap gap-y-3">
          {node.children.map((key) => (
            <View
              key={key}
              className="min-w-36 grow px-1.5"
              style={{ flexBasis: `${100 / node.columns}%` }}
            >
              {child(key)}
            </View>
          ))}
        </View>
      );
    case "stack":
    case "calculator":
      return node.kind === "stack" && node.direction === "horizontal" ? (
        <View className="flex-row flex-wrap items-center gap-3">
          {node.children.map((key) => (
            <View key={key} className="grow basis-36">
              {child(key)}
            </View>
          ))}
        </View>
      ) : (
        <View className="gap-4">{node.children.map(child)}</View>
      );
    case "chart":
      return <KinChart view={kinChartView(node.chart)} />;
    case "metric": {
      const value = projection.metrics.get(id);
      return (
        <View className="gap-1">
          <Text textRole="footnote" className="text-foreground-muted">
            {node.label}
          </Text>
          <Text className="font-t3-bold text-2xl tabular-nums">
            {node.format && typeof value === "number"
              ? formatKinChartValue(node.format, value)
              : cell(value)}
          </Text>
        </View>
      );
    }
    case "table":
    case "spaceView":
      return <Rows view={view} node={node} />;
    case "tabs": {
      const active =
        node.items.find((item) => item.value === local.values[node.bind]) ?? node.items[0];
      return (
        <View className="gap-3">
          <View className="flex-row flex-wrap gap-3 py-1.5">
            {node.items.map((item) => (
              <Chip
                key={item.value}
                label={item.label}
                wrap
                selected={active === item}
                onPress={() => change({ kind: "set", id: node.bind, value: item.value })}
              />
            ))}
          </View>
          {active ? child(active.child) : null}
        </View>
      );
    }
    case "slider": {
      const slot = snapshot.state.find((one) => one.id === node.bind);
      if (slot?.type !== "number" || slot.min === undefined || slot.max === undefined) return null;
      // Native sliders allocate ticks for every step; a large range must not allocate unbounded work.
      if ((slot.max - slot.min) / node.step > 1000)
        return <Field view={view} bind={node.bind} label={node.label} step={node.step} />;
      const value = Number(local.values[node.bind]);
      return (
        <SliderRow
          icon="slider.horizontal.3"
          label={node.label}
          valueLabel={cell(value)}
          value={value}
          min={slot.min}
          max={slot.max}
          step={node.step}
          onChange={(next) => change({ kind: "set", id: node.bind, value: next })}
        />
      );
    }
    case "filterBar":
      return projection.data.has(node.data) ? (
        <View className="gap-3">
          {node.filters.map((field) => (
            <Field key={field.bind} view={view} {...field} />
          ))}
        </View>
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
        <View className="gap-3">
          {node.kind === "form"
            ? node.fields.map((field) => <Field key={field.bind} view={view} {...field} />)
            : null}
          <Button
            fullWidth
            tone="primary"
            label={node.kind === "form" ? node.submit.label : node.label}
            disabled={!allowed || busy}
            onPress={() => view.act(node, reply)}
          />
        </View>
      );
    }
  }
}
