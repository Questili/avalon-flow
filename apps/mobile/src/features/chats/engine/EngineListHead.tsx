import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import type {
  AvalonListLook,
  AvalonTabsLook,
} from "@t3tools/client-runtime/avalon/engine/lookTypes";
import { avalonTabRow } from "@t3tools/client-runtime/avalon/engine/spaceLook";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { Chip } from "../../../components/ui/Chip";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { GroupHeading } from "../../../components/ui/RecordRow";
import { AvalonDayField } from "../components/AvalonDayField";
import { AvalonTabChips } from "../components/AvalonTabChips";
import { useAvalonTextGrows } from "../components/avalonTextGrows";
import type { EngineListChosen } from "./engineListMenu";
import { engineFilterOf, engineWithFilter } from "./engineQuery";
import type { EngineListState } from "./EngineLists";

/** Every list and chart of a page, each a tap away. */
export function EngineTabRow(props: {
  readonly tabs: AvalonTabsLook;
  readonly open: string;
  /** With the Space's own row of tabs right above, which stays the stronger of the two. */
  readonly quiet: boolean;
  readonly onTab: (place: string, list: string) => void;
}) {
  const gt = useGT();
  const { tabs, open } = props;
  return (
    <AvalonTabChips
      quiet={props.quiet}
      label={gt`Lists here`}
      tabs={avalonTabRow(tabs, open).all.map(({ id, label, count }) => ({
        id,
        label: count === null || count === 0 ? label : `${label} · ${count}`,
        selected: id === open,
        onPress: () => props.onTab(tabs.id, id),
      }))}
    />
  );
}

/** A list's name and total, and what is switched on in the page's menu. */
export function EngineListHead(props: {
  readonly list: AvalonListLook;
  /** The other lists in this one's place, each a tap away. */
  readonly tabs: AvalonTabsLook | null;
  /** Whether the Space's own row of tabs stands above them. */
  readonly tabbed: boolean;
  readonly onTab: (place: string, list: string) => void;
  readonly state: EngineListState;
  /** What is switched on, each a tap away from off. */
  readonly chosen: ReadonlyArray<EngineListChosen>;
  readonly now: Date;
  readonly zone: string | null;
  /** What the page's own figures say, so a list's total doesn't say it again. */
  readonly said: ReadonlySet<string>;
  /** Draft pages show what an agent wrote; nothing in them can be asked for again. */
  readonly fixed: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const grows = useAvalonTextGrows();
  const { chosen, list, state, tabs } = props;
  const { block } = list;
  const { query, setQuery: change } = state;
  const home = list.from === null || list.from === list.label ? null : list.from;
  // The tab above already says its name and count.
  const title =
    tabs === null ? [list.label, home].filter(Boolean).join(" · ") : (home ?? list.label);
  const total = list.total === null || props.said.has(list.total) ? null : list.total;
  const detail =
    tabs === null && list.count > 0
      ? [String(list.count), total].filter(Boolean).join(" · ")
      : total;
  const { on } = block;
  const from = on === undefined ? undefined : engineFilterOf(query, on)?.from;
  // Beside tabs, a line that would only repeat the open one is left out.
  const titled = tabs === null || home !== null || total !== null;
  return (
    <View className="gap-3">
      {tabs === null ? null : (
        <EngineTabRow tabs={tabs} open={list.id} quiet={props.tabbed} onTab={props.onTab} />
      )}
      {titled ? <GroupHeading title={title} {...(detail === null ? {} : { detail })} /> : null}
      {list.same.length === 0 ? null : (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {list.same
            .map((cell) => `${cell.label === "" ? "" : `${cell.label}: `}${cell.text ?? ""}`)
            .join(" · ")}
        </Text>
      )}
      {list.view === "calendar" && on !== undefined && !props.fixed ? (
        <ListSection>
          <AvalonDayField
            label={gt`Go to a day`}
            icon="calendar.badge.clock"
            day={from ?? null}
            zone={props.zone}
            now={props.now}
            none={gt`Any day`}
            onPick={(day) =>
              change(engineWithFilter(query, on, day === null ? null : { from: day }))
            }
          />
        </ListSection>
      ) : null}
      {chosen.length === 0 ? null : (
        <View className="flex-row flex-wrap items-center gap-x-2">
          {chosen.map((one) => (
            <View key={one.id} className="min-h-11 justify-center">
              <Chip
                selected
                label={one.label}
                accessibilityLabel={gt`Remove ${{ filter: one.label }}`}
                trailingIcon="xmark"
                wrap={grows}
                onPress={one.off}
              />
            </View>
          ))}
        </View>
      )}
      {state.fresh > 0 ? (
        <Button
          tone="secondary"
          size="compact"
          icon="arrow.up"
          label={gt`Show ${{ count: state.fresh }} new`}
          onPress={state.showNew}
        />
      ) : null}
      {state.saveProblem === null ? null : (
        <Notice tone="danger" message={state.saveProblem} onDismiss={state.clearSaveProblem} />
      )}
      {state.failed === null ? null : (
        <Notice
          message={state.failed.problem}
          {...(state.failed.retry
            ? { action: { label: m(AVALON_RETRY), onPress: state.retry } }
            : {})}
        />
      )}
    </View>
  );
}
