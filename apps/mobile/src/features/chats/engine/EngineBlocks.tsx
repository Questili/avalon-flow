import { kinChartView } from "@t3tools/client-runtime/kin/kinChart";
import type {
  KinBarsLook,
  KinCellLook,
  KinFiguresLook,
  KinRecordLook,
} from "@t3tools/client-runtime/kin/engine/lookTypes";
import {
  kinChartProblem,
  type KinEngineBlockView,
  type KinEngineCell,
  type KinEngineDoable,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Platform, useWindowDimensions, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { LevelMark } from "../../../components/ui/LevelMark";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { ListToggleRow } from "../../../components/ui/ListToggleRow";
import { tryOpenExternalUrl } from "../../../lib/openExternalUrl";
import { KinListPickRow } from "../components/KinListPickRow";
import { KinFigureTile } from "../KinSpaceFigures";
import { KinChart } from "../widgets/KinChart";
import { engineCharts } from "./enginePage";

const ON_A_PHONE = 3;

/** The first three across the top; the rest wait behind one row. Large text gives each its own line. */
export function EngineFigures(props: { readonly figures: KinFiguresLook }) {
  const gt = useGT();
  const { fontScale } = useWindowDimensions();
  const [all, setAll] = useState(false);
  const { items } = props.figures;
  const shown = all ? items : items.slice(0, ON_A_PHONE);
  const stacks = fontScale >= 1.3;
  const rows = stacks
    ? shown.map((one) => [one])
    : Array.from({ length: Math.ceil(shown.length / ON_A_PHONE) }, (_, row) =>
        shown.slice(row * ON_A_PHONE, (row + 1) * ON_A_PHONE),
      );
  return (
    <View className="gap-3">
      {rows.map((row) => (
        <View key={row[0]!.name} className="flex-row gap-3 px-2">
          {row.map((figure) => (
            <View key={figure.name} className="min-w-0 flex-1">
              <KinFigureTile
                name={[figure.label, figure.period].filter(Boolean).join(", ")}
                value={figure.each.length > 1 ? figure.each.join("\n") : (figure.text ?? "–")}
                spoken={figure.spoken}
              />
            </View>
          ))}
        </View>
      ))}
      {items.length > shown.length ? (
        <ListSection>
          <ListActionRow
            tone="accent"
            label={gt`${{ count: items.length - shown.length }} more`}
            onPress={() => setAll(true)}
          />
        </ListSection>
      ) : null}
    </View>
  );
}

/** A figure by its parts, drawn by the app's own chart. */
export function EngineBars(props: {
  readonly block: Extract<KinEngineBlockView, { readonly _tag: "bars" }>;
  readonly look: KinBarsLook;
}) {
  const { block, look } = props;
  const labels = new Map(
    look.series.flatMap((one) => one.bars.map((bar) => [bar.key, bar.label] as const)),
  );
  const charts = engineCharts(block, (key) => labels.get(key) ?? key);
  const drawable = charts.every((chart) => kinChartProblem(chart) === null);
  return (
    <ListSection title={block.label}>
      {charts.length > 0 && drawable
        ? charts.map((chart) => (
            <View key={chart.title} className="px-4 py-3">
              <KinChart view={kinChartView(chart)} />
            </View>
          ))
        : look.series.flatMap((one) =>
            one.bars.map((bar) => (
              <ListRowLayout
                key={`${one.name}/${bar.key}`}
                label={bar.label}
                detail={bar.text}
              />
            )),
          )}
    </ListSection>
  );
}

const LINKS: Partial<Record<KinCellLook["role"], (text: string) => string>> = {
  phone: (text) => `tel:${text.replaceAll(/[^\d+]/g, "")}`,
  email: (text) => `mailto:${text}`,
  address: (text) =>
    `${Platform.OS === "ios" ? "https://maps.apple.com/" : "geo:0,0"}?q=${encodeURIComponent(text)}`,
  web: (text) => (/^https?:\/\//i.test(text) ? text : `https://${text}`),
};
/** Longer than this wraps under its label rather than being cut at the row's end. */
const FITS_BESIDE = 18;

export interface EngineFieldActs {
  readonly busy: boolean;
  /** Null while this person can't change the record. */
  readonly onSet: ((name: string, value: string | boolean | null) => void) | null;
  /** Opens the form on one field. */
  readonly onEdit: ((name: string) => void) | null;
  readonly onOpen: (id: string) => void;
}

function Field(props: { readonly cell: KinCellLook; readonly raw: KinEngineCell; readonly acts: EngineFieldActs }) {
  const gt = useGT();
  const { cell, acts } = props;
  const { type } = cell.column;
  const changes = cell.column.editable && acts.onSet !== null;
  const value = cell.text ?? "";
  if (changes && type._tag === "yesno")
    return (
      <ListToggleRow
        label={cell.label}
        value={props.raw === true}
        disabled={acts.busy}
        onValueChange={(next) => acts.onSet?.(cell.name, next)}
      />
    );
  if (changes && type._tag === "choice")
    return (
      <KinListPickRow
        label={cell.label}
        shown={cell.text}
        current={typeof props.raw === "string" ? props.raw : null}
        choices={type.of.map((one) => ({ value: one.id, label: one.label }))}
        disabled={acts.busy}
        onPick={(next) => acts.onSet?.(cell.name, next)}
      />
    );
  const beside = value.length <= FITS_BESIDE && !value.includes("\n");
  const words = {
    label: cell.label,
    ...(value === "" ? {} : beside ? { detail: value } : { description: value }),
  };
  const url = cell.text === null ? undefined : LINKS[cell.role]?.(cell.text);
  const edit = cell.column.editable ? acts.onEdit : null;
  const opens = cell.parts.flatMap((part) =>
    cell.role === "link" && part.id !== null ? [{ id: part.id, text: part.text }] : [],
  );
  return (
    <>
      {url !== undefined ? (
        <ListRow {...words} onPress={() => void tryOpenExternalUrl(url)} />
      ) : opens.length > 0 ? (
        opens.map((one, index) => (
          <ListRow
            key={one.id}
            label={index === 0 ? cell.label : one.text}
            {...(index > 0
              ? {}
              : one.text.length <= FITS_BESIDE
                ? { detail: one.text }
                : { description: one.text })}
            onPress={() => acts.onOpen(one.id)}
          />
        ))
      ) : edit !== null ? (
        <ListRow
          {...words}
          {...(value === "" ? { detail: gt`Add` } : {})}
          disabled={acts.busy}
          onPress={() => edit(cell.name)}
        />
      ) : (
        <ListRowLayout {...words} />
      )}
    </>
  );
}

/** A record's own facts: what it is waiting on first, then its fields, each changed where it sits. */
export function EngineRecord(props: {
  readonly record: KinRecordLook;
  readonly edit: KinEngineDoable | null;
  readonly acts: EngineFieldActs;
}) {
  const { record, acts } = props;
  const { headline } = record;
  const lead = headline?.lead;
  return (
    <View className="gap-5">
      {headline === null && record.late === null ? null : (
        <View className="gap-2 px-2">
          {headline === null ? null : (
            <Text
              textRole="title"
              accessibilityRole="header"
              className="font-t3-semibold tabular-nums text-foreground"
            >
              {headline.text}
            </Text>
          )}
          {lead?._tag === "level" ? (
            <LevelMark
              label={lead.text}
              tight={lead.tone === "near" || lead.tone === "late"}
              filled={lead.dots?.on ?? lead.share * 100}
              of={lead.dots?.of ?? 100}
            />
          ) : null}
          {record.late === null ? null : (
            <Text textRole="footnote" className="font-t3-medium text-danger-foreground">
              {record.late}
            </Text>
          )}
        </View>
      )}
      {record.fields.length === 0 ? null : (
        <ListSection>
          {record.fields.map((cell) => (
            <Field
              key={cell.name}
              cell={cell}
              raw={record.row.cells[cell.name] ?? null}
              acts={acts}
            />
          ))}
        </ListSection>
      )}
    </View>
  );
}
