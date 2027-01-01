import type {
  AvalonBarLook,
  AvalonBarsLook,
  AvalonBehindLook,
  AvalonFigureLook,
  AvalonPanelLook,
  AvalonPlotLook,
} from "@t3tools/client-runtime/avalon/engine/lookTypes";
import { useGT } from "gt-react-native";
import { createContext, useContext, useRef, useState, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, View, type ScrollViewInstance } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { LIST_SECTION_RADIUS } from "../../../components/ui/ListSection";
import { cn } from "../../../lib/cn";
import { avalonWholeWords, useAvalonTextStacks } from "./avalonTextGrows";

/** One colour and one grey; only what is late is red. */
const FILLS = [
  "bg-primary",
  "bg-foreground-muted opacity-50",
  "bg-primary opacity-45",
  "bg-foreground-muted",
];
const fillOf = ({ series }: AvalonPlotLook, at: number) =>
  series[at]?.late ? "bg-danger-foreground" : FILLS[at % FILLS.length];
/** Past this many names, the smallest wait behind a button. */
const ROWS = 6;
/** A chart's height, and that of one block in it. */
const TALL = 112;
const BLOCK = 24;
/** Room for the name of one month or day, and for the thinnest bar with its gap. */
const NAME = 44;
const LEAST_BAR = 8;
/** A bar at least this wide has room for its value. */
const SAYS_VALUE = 34;
const titleOf = (one: AvalonFigureLook) =>
  one.from === null || one.from === one.label ? one.label : `${one.from}: ${one.label}`;
const notesOf = (one: AvalonFigureLook) =>
  [one.period, one.of, one.partly].filter((note) => note !== null).join(" · ");

const Hairline = () => (
  <View className="bg-border-subtle" style={{ height: StyleSheet.hairlineWidth }} />
);

export interface AvalonPanelPress {
  /** The pressed number, by its `key`. */
  readonly pressed: string | null;
  readonly press: (behind: AvalonBehindLook) => void;
}
const PressContext = createContext<AvalonPanelPress | undefined>(undefined);

/** A number or a bar: a button where it opens what it counts, and only itself where it can't. */
function Opens(props: {
  readonly behind: AvalonBehindLook | null;
  readonly spoken: string;
  readonly className?: string;
  /** While pressed; a bar shows it by the others stepping back instead. */
  readonly pressedClassName?: string;
  readonly children: ReactNode;
}) {
  const { behind, children, className, spoken } = props;
  const on = useContext(PressContext);
  if (behind === null || on === undefined)
    return (
      <View accessible accessibilityLabel={spoken} className={className}>
        {children}
      </View>
    );
  const selected = on.pressed === behind.key;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={spoken}
      accessibilityState={{ selected }}
      onPress={() => on.press(behind)}
      className={cn("active:opacity-60", className, selected && props.pressedClassName)}
    >
      {children}
    </Pressable>
  );
}

/** What a page's records come to: the number it is opened for, the others, then a chart; a second starts folded. */
export function AvalonPanel(props: {
  readonly look: AvalonPanelLook;
  /** Opens what a number counts; absent where nothing can be read for it. */
  readonly behind?: AvalonPanelPress | undefined;
  /** The line on top where more is known than who changed it last. */
  readonly top?: ReactNode;
}) {
  const stacks = useAvalonTextStacks();
  const { charts, fresh, lead, rest } = props.look;
  const top =
    props.top != null ? (
      <View className="py-1">{props.top}</View>
    ) : fresh === null ? null : (
      <Text textRole="caption" className="px-4 py-2 text-foreground-muted">
        {fresh}
      </Text>
    );
  return (
    <PressContext value={props.behind}>
      <View
        className="overflow-hidden border-continuous bg-grouped-card"
        style={{ borderRadius: LIST_SECTION_RADIUS }}
      >
        {top === null ? null : (
          <>
            {top}
            <Hairline />
          </>
        )}
        {lead === null && rest.length === 0 ? null : (
          <View className="gap-2 px-4 py-3">
            {lead === null ? null : (
              <Opens
                behind={lead.behind}
                spoken={lead.spoken}
                className="-mx-2 -my-1 rounded-lg px-2 py-1"
                pressedClassName="bg-subtle"
              >
                <Text textRole="footnote" className="text-foreground-muted">
                  {titleOf(lead)}
                </Text>
                {(lead.each.length === 0 ? ["–"] : lead.each).map((text) => (
                  <Text
                    key={text}
                    {...avalonWholeWords(text, stacks)}
                    textRole={lead.each.length > 1 ? "largeTitle" : "display"}
                    className={cn(
                      "font-t3-semibold tabular-nums",
                      lead.late ? "text-danger-foreground" : "text-foreground",
                    )}
                  >
                    {text}
                  </Text>
                ))}
                {notesOf(lead) === "" ? null : (
                  <Text textRole="caption" className="text-foreground-muted">
                    {notesOf(lead)}
                  </Text>
                )}
              </Opens>
            )}
            {rest.length === 0 ? null : (
              <View>
                {rest.map((one, at) => (
                  <View key={one.name}>
                    {at === 0 ? null : <Hairline />}
                    <Beside figure={one} />
                  </View>
                ))}
              </View>
            )}
          </View>
        )}
        {charts.map((chart, at) => (
          <View key={chart.id}>
            {at === 0 && lead === null && rest.length === 0 ? null : <Hairline />}
            <Chart chart={chart} folds={at > 0} />
          </View>
        ))}
      </View>
    </PressContext>
  );
}

function Beside(props: { readonly figure: AvalonFigureLook }) {
  const stacks = useAvalonTextStacks();
  const { figure } = props;
  const notes = notesOf(figure);
  return (
    <Opens
      behind={figure.behind}
      spoken={figure.spoken}
      className={cn(
        "-mx-2 min-h-[44px] rounded-lg px-2 py-1.5",
        stacks ? "gap-0.5" : "flex-row items-center justify-between gap-3",
      )}
      pressedClassName="bg-subtle"
    >
      <View className="min-w-0 shrink">
        <Text textRole="footnote" className="text-foreground-muted">
          {titleOf(figure)}
        </Text>
        {notes === "" ? null : (
          <Text textRole="caption" className="text-foreground-muted">
            {notes}
          </Text>
        )}
      </View>
      <View className={stacks ? "items-start" : "items-end"}>
        {(figure.each.length === 0 ? ["–"] : figure.each).map((text) => (
          <Text
            key={text}
            {...avalonWholeWords(text, stacks)}
            textRole={figure.stopped ? "caption" : "body"}
            className={cn(
              figure.stopped
                ? "text-foreground-muted"
                : figure.late
                  ? "font-t3-semibold tabular-nums text-danger-foreground"
                  : "font-t3-semibold tabular-nums text-foreground",
            )}
          >
            {text}
          </Text>
        ))}
      </View>
    </Opens>
  );
}

function Chart(props: { readonly chart: AvalonBarsLook; readonly folds: boolean }) {
  const { chart, folds } = props;
  const [open, setOpen] = useState(!folds);
  const title = (
    <Text textRole="footnote" className="min-w-0 shrink text-foreground-muted">
      {[chart.label, ...chart.notes].join(" · ")}
    </Text>
  );
  return (
    <View className="px-4">
      {folds ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={chart.label}
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen(!open)}
          className="min-h-[44px] flex-row items-center justify-between gap-3 active:opacity-60"
        >
          {title}
          <SymbolView
            name={open ? "chevron.up" : "chevron.down"}
            size={12}
            tintColorClassName="accent-foreground-muted"
          />
        </Pressable>
      ) : (
        <View className="pt-3">{title}</View>
      )}
      {open ? (
        <View className="gap-4 pb-3 pt-2">
          {chart.plots.map((plot) => (
            <View key={plot.key} className="gap-2">
              {plot.label === null ? null : (
                <Text textRole="caption" className="text-foreground-muted">
                  {plot.label}
                </Text>
              )}
              {plot.upright ? <Columns plot={plot} /> : <Rows plot={plot} />}
              {plot.series.length < 2 ? null : (
                <View className="flex-row flex-wrap gap-x-4 gap-y-1">
                  {plot.series.map((one, at) => (
                    <View key={one.name} className="flex-row items-center gap-1.5">
                      <View className={cn("size-2 rounded-xs", fillOf(plot, at))} />
                      <Text textRole="caption" className="shrink text-foreground-muted">
                        {one.label}
                      </Text>
                    </View>
                  ))}
                </View>
              )}
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** While one bar of a plot is pressed, its others step back. */
function useStepsBack({ groups }: AvalonPlotLook) {
  const pressed = useContext(PressContext)?.pressed ?? null;
  const isHere =
    pressed !== null && groups.some(({ bars }) => bars.some((bar) => bar.behind?.key === pressed));
  return (bar: AvalonBarLook) => isHere && bar.behind?.key !== pressed;
}

/** One bar, or as many blocks as it counts while those are few. */
function Fill(props: {
  readonly bar: AvalonBarLook;
  readonly fill: string | undefined;
  readonly upright: boolean;
}) {
  const { bar, fill, upright } = props;
  if (bar.blocks === null || bar.blocks === 0)
    return <View className={cn("flex-1 rounded-[3px]", fill)} />;
  return (
    <View className={cn("flex-1 gap-0.5", upright ? "flex-col" : "flex-row")}>
      {Array.from({ length: bar.blocks }, (_, at) => (
        <View key={at} className={cn("flex-1 rounded-[3px]", fill)} />
      ))}
    </View>
  );
}

/** Months or days side by side, over one line. Past what fits it scrolls, and opens on the latest. */
function Columns(props: { readonly plot: AvalonPlotLook }) {
  const { below, blocks, groups, series, step } = props.plot;
  const height = blocks === null ? TALL : Math.min(TALL, blocks * BLOCK);
  const [width, setWidth] = useState(0);
  const scroll = useRef<ScrollViewInstance>(null);
  const stepsBack = useStepsBack(props.plot);
  const roomy = width / (groups.length * series.length) >= SAYS_VALUE;
  return (
    <ScrollView
      ref={scroll}
      horizontal
      showsHorizontalScrollIndicator={false}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}
      contentContainerStyle={{ flexGrow: 1 }}
    >
      {groups.map((group) => (
        <View
          key={group.key}
          className="grow basis-0 gap-1"
          style={{ minWidth: Math.max(NAME / step, group.bars.length * LEAST_BAR) }}
        >
          <View
            className={cn("flex-row justify-center gap-0.5", step === 1 && "px-1")}
            style={{ height, marginTop: 16, marginBottom: below > 0 ? 16 : 0 }}
          >
            <View
              className="absolute inset-x-0 bg-border"
              style={{ bottom: height * below, height: StyleSheet.hairlineWidth }}
            />
            {group.bars.map((bar, at) => {
              const tall = bar.share === 0 ? 0 : Math.max(2, Math.abs(bar.share) * height);
              const foot = bar.share < 0 ? below * height - tall : below * height;
              return (
                <Opens
                  key={bar.key}
                  behind={bar.behind}
                  spoken={bar.spoken}
                  className={cn("min-w-1 max-w-[36px] flex-1", stepsBack(bar) && "opacity-40")}
                >
                  <View className="absolute inset-x-0" style={{ bottom: foot, height: tall }}>
                    <Fill bar={bar} fill={fillOf(props.plot, at)} upright />
                  </View>
                  {bar.share !== 0 && (roomy || bar.peak) ? (
                    <Text
                      numberOfLines={1}
                      maxFontSizeMultiplier={1.2}
                      textRole="micro"
                      className="absolute -inset-x-6 text-center tabular-nums text-foreground"
                      style={
                        bar.share < 0 ? { top: height - foot + 1 } : { bottom: foot + tall + 1 }
                      }
                    >
                      {bar.short}
                    </Text>
                  ) : null}
                </Opens>
              );
            })}
          </View>
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={1.2}
            textRole="caption"
            className="min-h-4 text-center text-foreground-muted"
            // It may reach over the unnamed ones beside it.
            style={{ marginHorizontal: step === 1 ? 0 : -NAME / 2 }}
          >
            {group.named ? group.label : ""}
          </Text>
        </View>
      ))}
    </ScrollView>
  );
}

/** Choices, people or records: a row each, the largest first, so a long name is read whole. */
function Rows(props: { readonly plot: AvalonPlotLook }) {
  const stacks = useAvalonTextStacks();
  const gt = useGT();
  const { plot } = props;
  const [all, setAll] = useState(false);
  const stepsBack = useStepsBack(plot);
  const shown = all || plot.groups.length <= ROWS + 1 ? plot.groups : plot.groups.slice(0, ROWS);
  const more = plot.groups.length - shown.length;
  return (
    <View className="gap-2.5">
      {shown.map((group) => (
        <View key={group.key} className={stacks ? "gap-1" : "flex-row items-center gap-3"}>
          <Text textRole="footnote" className={stacks ? "" : "w-2/5"}>
            {group.label}
          </Text>
          <View className={cn("gap-1", !stacks && "min-w-0 flex-1")}>
            {group.bars.map((bar, at) => (
              <Opens
                key={bar.key}
                behind={bar.behind}
                spoken={bar.spoken}
                className={cn(
                  "-my-1.5 flex-row items-center gap-x-2 py-1.5",
                  stacks && "flex-wrap",
                  stepsBack(bar) && "opacity-40",
                )}
              >
                <View
                  className={cn("h-3.5", bar.share < 0 && "opacity-50")}
                  style={{ width: `${Math.abs(bar.share) * 65}%`, minWidth: 2 }}
                >
                  <Fill bar={bar} fill={fillOf(plot, at)} upright={false} />
                </View>
                <Text textRole="caption" className="tabular-nums">
                  {bar.text}
                </Text>
              </Opens>
            ))}
          </View>
        </View>
      ))}
      {more === 0 ? null : (
        <View className="flex-row">
          <Button
            tone="text"
            size="compact"
            label={gt`${{ count: more }} more`}
            onPress={() => setAll(true)}
          />
        </View>
      )}
    </View>
  );
}
