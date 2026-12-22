import { avalonSpaceRollups } from "@t3tools/client-runtime/avalon/avalonSpaceFields";
import {
  avalonSpaceRecordExtras,
  avalonSpaceRecordPanel,
  avalonSpaceRecordProperties,
} from "@t3tools/client-runtime/avalon/avalonSpaceRecordActions";
import { avalonSpaceRecordText } from "@t3tools/client-runtime/avalon/avalonSpaceDisplay";
import { AVALON_WORK_COPY } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import { AvalonSpaceFieldValues } from "./AvalonSpaceFieldValues";
import {
  AVALON_SPACE_COPY,
  avalonSpaceBlockTitle,
} from "@t3tools/client-runtime/avalon/avalonSpace";
import {
  avalonSpaceCurrencyOf,
  avalonSpaceGroups,
  avalonSpaceSourceRows,
  type AvalonSpaceBlockSummary,
  type AvalonSpaceChange,
  type AvalonSpaceFigure,
  type AvalonSpaceRecordBlock as RecordBlock,
  type AvalonSpaceRow,
  type AvalonSpaceView,
} from "@t3tools/contracts";
import { lazy, Suspense, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import { AvalonWorkPrivateMark } from "./components/AvalonWorkPieces";
import {
  useAvalonSpaceHeading,
  groupName,
  summaryOf,
  summarySumText,
  sumText,
  type AvalonSpaceKit,
} from "./state/avalonSpaceKit";
import { useAvalonSectionOn } from "./state/useAvalonShell";

const AvalonRecordExtras = lazy(() => import("./AvalonRecordExtras"));

type List = AvalonSpaceView["lists"][number];

export function figureValues(kit: AvalonSpaceKit, block: AvalonSpaceFigure, list: List) {
  const { source, agg, groupBy } = block;
  const name = agg.op === "sum" ? agg.field : undefined;
  const field = list.fields.find((one) => one.name === name);
  const empty = field?.kind === "number" ? kit.amount(0, null) : null;
  const summary = summaryOf(kit, block.id);
  if (summary !== undefined) {
    const amount = (part: Pick<AvalonSpaceBlockSummary, "count" | "sums" | "unseen">) => {
      if (agg.op === "count") return kit.amount(part.count, null);
      return (
        summarySumText(kit, part.sums, {
          count: part.count,
          unseen: part.unseen === true,
          zeroIn: summary.currency ?? null,
        }) ?? (part.count === 0 ? empty : null)
      );
    };
    return {
      value: amount(summary),
      note: field?.note,
      groups:
        summary.count === 0 || groupBy === undefined
          ? []
          : (summary.groups ?? []).map((group) => ({ key: group.value, value: amount(group) })),
    };
  }

  // A first page cannot stand in for the whole source on a host without summaries.
  if (list.more > 0) return null;
  const context = { me: kit.view.me, param: kit.param, now: kit.now, zone: kit.view.zone };
  const rows = avalonSpaceSourceRows(source, list.fields, list.rows, context);
  const currency = avalonSpaceCurrencyOf(agg, rows);
  const amount = (some: ReadonlyArray<AvalonSpaceRow>) =>
    agg.op === "count"
      ? kit.amount(some.length, null)
      : (sumText(kit, name, some, currency) ?? (some.length === 0 ? empty : null));
  return {
    value: amount(rows),
    note: field?.note,
    groups:
      rows.length === 0 || groupBy === undefined
        ? []
        : avalonSpaceGroups(source, list.fields, rows, groupBy, context).map((group) => ({
            key: group.value,
            value: amount(group.rows),
          })),
  };
}

export function AvalonSpaceFigureBlock({
  kit,
  block,
}: {
  readonly kit: AvalonSpaceKit;
  readonly block: AvalonSpaceFigure;
}) {
  const dealsOn = useAvalonSectionOn(kit.target.environmentId, "deals");
  if (block.hidden) return null;
  const list = kit.view.lists.find((one) => one.list === block.source.list);
  const figure = list === undefined ? null : figureValues(kit, block, list);
  const groupField = list?.fields.find((one) => one.name === block.groupBy);
  const none = kit.m(AVALON_SPACE_COPY.none);
  return (
    <ListSection title={avalonSpaceBlockTitle(block)}>
      {figure === null ? (
        <Text textRole="footnote" className="px-4 py-3 text-foreground-muted">
          {kit.m(
            list !== undefined
              ? AVALON_SPACE_COPY.loadFailed
              : block.source.list === "deals" && !dealsOn
                ? AVALON_SPACE_COPY.dealsOff
                : AVALON_SPACE_COPY.notYours,
          )}
        </Text>
      ) : (
        <View className="gap-1 px-4 py-3">
          <Text textRole="title" className="font-t3-medium tabular-nums">
            {figure.value ?? none}
          </Text>
          {figure.note === undefined ? null : (
            <Text textRole="footnote" className="text-foreground-muted">
              {figure.note}
            </Text>
          )}
          {figure.groups.map((group) => (
            <View
              key={group.key ?? ""}
              className="flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1 pt-1"
            >
              <Text textRole="footnote" className="text-foreground-muted">
                {groupName(kit, groupField, group.key)}
              </Text>
              <Text textRole="footnote" className="font-t3-medium tabular-nums">
                {group.value ?? none}
              </Text>
            </View>
          ))}
        </View>
      )}
    </ListSection>
  );
}

export function useAvalonSpaceRemoval(
  kit: AvalonSpaceKit,
  list: RecordBlock["list"] | undefined,
  row: AvalonSpaceRow | undefined,
) {
  const [removed, setRemoved] = useState<{
    readonly key: AvalonSpaceRow["key"];
    readonly list: RecordBlock["list"];
    readonly rev: number;
    readonly title: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { param, m, send } = kit;
  const run = async (one: AvalonSpaceChange, done: (rev: number) => void) => {
    setBusy(true);
    setProblem(null);
    const out = await send.change(one).finally(() => setBusy(false));
    if (!out.ok) return setProblem(out.problem);
    done(out.value.rev);
  };
  // Removed here: it says so, with a way to bring it back, until the page is left.
  const undo =
    removed !== null && removed.key === param ? (
      <ListSection>
        <Text textRole="body" className="px-4 py-3">
          {m(AVALON_SPACE_COPY.removed) + ": " + removed.title}
        </Text>
        {problem ? (
          <Text accessibilityRole="alert" className="px-4 pb-2 text-danger-foreground">
            {problem}
          </Text>
        ) : null}
        <ListActionRow
          tone="accent"
          label={AVALON_WORK_COPY.undo}
          accessibilityLabel={AVALON_WORK_COPY.undo + ": " + removed.title}
          loading={busy}
          onPress={() =>
            void run(
              { _tag: "restore", list: removed.list, key: removed.key, rev: removed.rev },
              () => setRemoved(null),
            )
          }
        />
      </ListSection>
    ) : null;
  const name = row?.values.title;
  const title = typeof name === "string" && name ? name : row?.key;
  const action =
    kit.mayChange && list && row?.can.remove && !undo
      ? {
          id: "remove-record",
          title: m(AVALON_SPACE_COPY.remove),
          disabled: busy,
          destructive: true,
          onPress: () =>
            Dialog.confirm({
              title: m(AVALON_SPACE_COPY.remove) + ": " + title + "?",
              cancelText: m(AVALON_SPACE_COPY.cancel),
              confirmText: m(AVALON_SPACE_COPY.remove),
              destructive: true,
              onConfirm: () =>
                void run({ _tag: "remove", list, key: row.key, rev: row.rev }, (rev) =>
                  setRemoved({ list, key: row.key, rev, title: title ?? row.key }),
                ),
            }),
        }
      : null;
  const error =
    !undo && problem ? (
      <Text accessibilityRole="alert" className="px-4 py-2 text-danger-foreground">
        {problem}
      </Text>
    ) : null;
  return { action, error, undo };
}

export function AvalonSpaceRecordBlock({
  kit,
  block,
}: {
  readonly kit: AvalonSpaceKit;
  readonly block: RecordBlock;
}) {
  const { view, param, m, send } = kit;
  const list = view.lists.find((one) => one.list === block.list);
  const selected = view.opened?.find((one) => one.list === block.list && one.row.key === param);
  const row = selected?.row ?? list?.rows.find((one) => one.key === param);
  const paired = avalonSpaceRecordPanel(kit, block) !== null;
  const headingInBar = useAvalonSpaceHeading(param ?? "");
  const { action, undo, error } = useAvalonSpaceRemoval(
    kit,
    block.list,
    paired || kit.removalInBar === block.list ? undefined : row,
  );
  if (block.hidden) return null;
  if (undo) return undo;
  if (list === undefined || row === undefined)
    return (
      <Text textRole="footnote" className="text-foreground-muted">
        {m(AVALON_SPACE_COPY.notOpen)}
      </Text>
    );
  const properties = avalonSpaceRecordProperties(list.fields, block.fields, paired);
  const heading = paired
    ? undefined
    : (properties.find((field) => field.name === "title") ??
      properties.find((field) => field.name === "name"));
  const first = heading?.name;
  const editable = kit.mayChange === true && row.can.edit;
  const controls = properties.filter(
    (field) =>
      (editable && field.writes) ||
      field.name.startsWith("xSpace") ||
      field.kind === "link" ||
      field.attachment,
  );
  const rollups = avalonSpaceRollups(row, kit.amount);
  const title = (heading && kit.text(heading, row.values[heading.name])) ?? row.key;
  const showHeading =
    !paired &&
    headingInBar !== title &&
    (selected !== undefined || !(heading && controls.includes(heading)));
  const extras = avalonSpaceRecordExtras(kit, block);
  // A custom record's steps are ticked in its own checklist, not read as text.
  const recordText =
    !paired && selected
      ? avalonSpaceRecordText(selected, kit.amount, { steps: !extras.record?.checklist })
      : "";
  const details = properties.flatMap((field) => {
    if (field === heading || controls.includes(field)) return [];
    const value = kit.text(field, row.values[field.name]);
    return value ? [{ field, value }] : [];
  });
  const summary = showHeading || recordText || details.length || (!paired && row.sensitive);
  if (
    !extras.commands &&
    !extras.tables.length &&
    !extras.record &&
    !summary &&
    !rollups.length &&
    !controls.length &&
    !action &&
    !error
  )
    return null;
  return (
    <ListSection>
      {summary ? (
        <View className="gap-3 px-4 py-3">
          {!paired && row.sensitive ? (
            <AvalonWorkPrivateMark label={m(AVALON_SPACE_COPY.privateMark)} />
          ) : null}
          {showHeading ? (
            <Text textRole="headline" accessibilityRole="header" className="font-t3-medium">
              {title}
            </Text>
          ) : null}
          {recordText ? (
            <Text textRole="body" selectable>
              {recordText}
            </Text>
          ) : null}
          {details.map(({ field, value }) => (
            <View
              key={field.name}
              className="flex-row items-baseline justify-between gap-4 border-t border-border-subtle pt-2.5"
            >
              <Text textRole="footnote" className="shrink-0 text-foreground-muted">
                {field.label}
              </Text>
              <Text textRole="body" selectable className="min-w-0 flex-1 text-right tabular-nums">
                {value}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      {controls.length ? (
        <AvalonSpaceFieldValues
          key={row.key}
          kit={kit}
          row={editable ? row : { ...row, can: { ...row.can, edit: false } }}
          list={block.list}
          fields={controls}
          send={send}
          people={view.people}
          zone={view.zone}
          headingField={headingInBar === title || showHeading ? first : undefined}
        />
      ) : null}
      {rollups.map((one) => (
        <View
          className="flex-row items-baseline justify-between gap-4 border-t border-border-subtle px-4 py-2.5"
          key={one.key}
        >
          <Text textRole="footnote" className="shrink-0 text-foreground-muted">
            {one.label}
          </Text>
          <Text textRole="body" selectable className="min-w-0 flex-1 text-right tabular-nums">
            {[m(AVALON_SPACE_COPY.count) + ": " + one.count, ...one.totals].join(" · ")}
          </Text>
        </View>
      ))}
      {extras.commands || extras.tables.length || extras.record ? (
        <Suspense fallback={null}>
          <AvalonRecordExtras kit={kit} {...extras} />
        </Suspense>
      ) : null}
      {error}
      {action ? (
        <ListActionRow
          tone="danger"
          label={action.title}
          accessibilityLabel={action.title + ": " + title}
          loading={action.disabled}
          onPress={action.onPress}
        />
      ) : null}
    </ListSection>
  );
}
