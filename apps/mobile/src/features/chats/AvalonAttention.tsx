import { useMessages } from "gt-react-native";
import {
  AVALON_ATTENTION,
  avalonAsideOf,
  avalonAttention,
  avalonAttentionMenu,
  avalonGotItCall,
  avalonNotNowCall,
  avalonNotNowLabel,
  avalonPickDayCopy,
  avalonSetAsideDays,
  runAvalonAttentionCall,
  type AvalonAsideRow,
  type AvalonAttentionOpen,
  type AvalonAttentionRow,
  type AvalonAttentionScope,
} from "@t3tools/client-runtime/avalon/avalonAttention";
import { avalonDatesMonth, avalonShiftMonth } from "@t3tools/client-runtime/avalon/avalonDates";
import type { AvalonWorkNames } from "@t3tools/client-runtime/avalon/avalonWork";
import type { AvalonPulseRead, AvalonRecordKey } from "@t3tools/contracts";
import { useState } from "react";
import { Platform, Pressable, View } from "react-native";
import { useResolveClassNames } from "uniwind";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Chip } from "../../components/ui/Chip";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Menu } from "../../components/ui/Menu";
import { RowPressable } from "../../components/ui/RowPressable";
import { useNowMinuteMs } from "../../lib/clock";
import { AvalonMonthGrid, avalonPhoneWeekStartsOn } from "./components/AvalonMonthGrid";
import {
  useAvalonAskAbout,
  useAvalonAttention,
  useAvalonAttentionHandle,
} from "./state/useAvalonAttention";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

const avalonAttentionNames = (names: AvalonWorkNames) =>
  new Map([...names.agents, ...names.people]);

type Handler = ReturnType<typeof useAvalonAttentionHandle>;

const GOT_IT = "got-it";
const NOT_NEEDED = "not-needed";
const ASK = "ask";
const LATER = "later";
const LATER_CHOICE = "later:";
const WHATS_NEXT = "whats-next";
const NOT_NOW = "not-now";

/** "Pick a day" unfolded under its row: a day it comes back on, or until lifted for a record. */
function AvalonSetAsidePicker(props: {
  readonly names: AvalonWorkNames;
  readonly allowUntilLifted: boolean;
  readonly onPick: (until: string | undefined) => void;
  readonly onCancel: () => void;
}) {
  const now = new Date(useNowMinuteMs());
  const days = avalonSetAsideDays(now, props.names.zone);
  const copy = avalonPickDayCopy(props.allowUntilLifted, useMessages());
  const [month, setMonth] = useState(days.initial.slice(0, 7));
  const grid = avalonDatesMonth(month, [], props.names, now, undefined, avalonPhoneWeekStartsOn());
  return (
    <View className="gap-3 bg-grouped-card px-2 py-3">
      <Text className="px-2 text-sm text-foreground-muted">{copy.title}</Text>
      <View className="flex-row flex-wrap gap-2 px-2">
        {copy.untilLifted === null ? null : (
          <Chip label={copy.untilLifted} onPress={() => props.onPick(undefined)} />
        )}
        <Chip label={AVALON_ATTENTION.cancel} onPress={props.onCancel} />
      </View>
      <AvalonMonthGrid
        label={grid.label}
        weeks={grid.weeks}
        selected={null}
        onPick={(day) => {
          if (day >= days.min) props.onPick(day);
        }}
        onShift={(by) => setMonth(avalonShiftMonth(month, by))}
      />
    </View>
  );
}

/** One row: tapping it opens the thing itself; its menu holds the answers to it. */
export function AvalonAttentionItem(
  props: AvalonWorkTarget & {
    readonly row: AvalonAttentionRow;
    readonly names: AvalonWorkNames;
    readonly handler: Handler;
    readonly onOpen: (open: AvalonAttentionOpen) => void;
  },
) {
  const { row, handler } = props;
  const [asiding, setAsiding] = useState(false);
  const now = new Date(useNowMinuteMs());
  const asker = useAvalonAskAbout(props)(row.agentId);
  const ripple = useResolveClassNames("bg-subtle-strong");
  const busy = handler.busy === row.factKey;
  const menu = avalonAttentionMenu(row, now, props.names.zone, useMessages());
  const pickDay = menu.later.choices.find((choice) => choice.id === "pick_day")!;
  const description =
    row.about === null ? row.detail : `${row.detail.replace(/\.$/, "")} · ${row.about}`;
  const layout = (
    <ListRowLayout
      icon={"exclamationmark.circle"}
      label={row.title}
      description={description}
      disabled={busy}
      labelWholeWords
    />
  );
  return (
    <>
      <View className="flex-row items-center bg-grouped-card">
        <View className="flex-1">
          {row.open.type === "none" ? (
            layout
          ) : (
            <RowPressable
              accessibilityRole="button"
              accessibilityLabel={`${row.title}, ${description}`}
              onPress={() => props.onOpen(row.open)}
              android_ripple={{ color: ripple.backgroundColor }}
              unstable_pressDelay={Platform.OS === "android" ? 50 : undefined}
            >
              {layout}
            </RowPressable>
          )}
        </View>
        <Menu
          title={row.title}
          accessible
          accessibilityRole="button"
          accessibilityLabel={AVALON_ATTENTION.menu(row.title)}
          actions={[
            ...(row.whatsNext === null
              ? []
              : [
                  { id: WHATS_NEXT, title: AVALON_ATTENTION.whatsNext, image: "arrow.up.right" },
                  { id: NOT_NOW, title: avalonNotNowLabel(now, props.names.zone), image: "clock" },
                ]),
            { id: GOT_IT, title: AVALON_ATTENTION.gotIt, image: "hand.raised" },
            {
              id: LATER,
              title: menu.later.label,
              image: "clock",
              subactions: menu.later.choices.map((choice) => ({
                id: `${LATER_CHOICE}${choice.id}`,
                title: choice.label,
                image: choice.id === "pick_day" ? "calendar" : "clock",
              })),
            },
            { id: NOT_NEEDED, title: menu.notNeeded.label, image: "xmark" },
            ...(asker === null
              ? []
              : [{ id: ASK, title: AVALON_ATTENTION.ask(asker.name), image: "bubble.left" }]),
          ]}
          onPressAction={({ nativeEvent: { event } }) => {
            if (busy) return;
            const deal = row.whatsNext;
            if (event === WHATS_NEXT && deal !== null) props.onOpen({ type: "record", key: deal });
            else if (event === NOT_NOW)
              runAvalonAttentionCall(handler, avalonNotNowCall(row, now, props.names.zone));
            else if (event === GOT_IT) runAvalonAttentionCall(handler, avalonGotItCall(row));
            else if (event === NOT_NEEDED) runAvalonAttentionCall(handler, menu.notNeeded.call);
            else if (event === ASK) asker?.ask(row.askDraft);
            else if (event.startsWith(LATER_CHOICE)) {
              const id = event.slice(LATER_CHOICE.length);
              const choice = menu.later.choices.find((one) => one.id === id);
              if (choice === undefined) return;
              if (choice.id === "pick_day") setAsiding(true);
              else runAvalonAttentionCall(handler, choice.call);
            }
          }}
        >
          <Pressable className="size-11 items-center justify-center me-1" hitSlop={4}>
            <SymbolView
              name="ellipsis.circle"
              size={22}
              tintColorClassName="accent-icon"
              type="monochrome"
              weight="regular"
            />
          </Pressable>
        </Menu>
      </View>
      {!asiding ? null : (
        <AvalonSetAsidePicker
          names={props.names}
          allowUntilLifted={pickDay.allowUntilLifted}
          onCancel={() => setAsiding(false)}
          onPick={(until) => {
            setAsiding(false);
            runAvalonAttentionCall(handler, pickDay.callForDay(until));
          }}
        />
      )}
    </>
  );
}

/** One handled row: what it is, and its Undo as a control of its own. */
function AvalonHandledRow(props: {
  readonly title: string;
  readonly detail: string | null;
  readonly busy: boolean;
  readonly resume?: string | undefined;
  readonly onUndo: (() => void) | null;
}) {
  return (
    <View className="flex-row items-center bg-grouped-card">
      <View className="flex-1">
        <ListRowLayout
          label={props.title}
          description={props.detail ?? undefined}
          labelWholeWords
        />
      </View>
      {props.onUndo === null ? null : (
        <View className="pe-4">
          <Button
            label={props.resume ?? AVALON_ATTENTION.undo}
            accessibilityLabel={props.resume ?? AVALON_ATTENTION.undoFor(props.title)}
            tone="outline"
            size="compact"
            loading={props.busy}
            onPress={props.onUndo}
          />
        </View>
      )}
    </View>
  );
}

/** What someone already has in hand or set aside, folded away, each with its Undo. */
export function AvalonAttentionHandled(props: {
  readonly rows: ReadonlyArray<AvalonAttentionRow>;
  readonly asides: ReadonlyArray<AvalonAsideRow>;
  readonly handler: Handler;
}) {
  const [open, setOpen] = useState(false);
  const m = useMessages();
  const count = props.rows.length + props.asides.length;
  if (count === 0) return null;
  return (
    <>
      <ListActionRow
        icon="clock"
        label={`${m(AVALON_ATTENTION.handled)} (${count})`}
        onPress={() => setOpen((held) => !held)}
      />
      {open
        ? props.asides.map((row) => (
            <AvalonHandledRow
              key={row.id}
              title={row.title}
              detail={row.detail}
              busy={props.handler.busy === row.record}
              resume={row.canResumeTeam ? m(AVALON_ATTENTION.resumeTeam) : undefined}
              onUndo={
                row.canResumeTeam
                  ? () => void props.handler.aside(row.record, "resume_team")
                  : row.liftable
                    ? () => void props.handler.aside(row.record, "lift")
                    : null
              }
            />
          ))
        : null}
      {open
        ? props.rows.map((row) => (
            <AvalonHandledRow
              key={row.id}
              title={row.title}
              detail={row.handled}
              busy={props.handler.busy === row.factKey}
              onUndo={() =>
                void props.handler.send(row.factKey, "undo", undefined, row.undoHandled)
              }
            />
          ))
        : null}
    </>
  );
}

/** "Needs attention" on a project, a client or Money: only what is about it; absent when nothing is open or set aside. */
/** How many money facts are open for this person: Money's "To look at" row counts them. */
export function useAvalonMoneyFacts(target: AvalonWorkTarget, names: AvalonWorkNames) {
  const read = useAvalonAttention(target, true, false, { type: "money" });
  const now = new Date(useNowMinuteMs());
  return avalonAttention(read, {
    scope: { type: "money" },
    names: avalonAttentionNames(names),
    now,
  }).open;
}

export function AvalonAttentionSection(
  props: AvalonWorkTarget & {
    readonly scope: AvalonAttentionScope;
    readonly names: AvalonWorkNames;
    readonly onOpen: (open: AvalonAttentionOpen) => void;
    readonly read?: AvalonPulseRead | null;
  },
) {
  const own = useAvalonAttention(props, props.read === undefined, false, props.scope);
  const read = props.read === undefined ? own : props.read;
  const handler = useAvalonAttentionHandle(props, props.scope);
  const now = new Date(useNowMinuteMs());
  const { open, handled, asides, more } = avalonAttention(read, {
    scope: props.scope,
    names: avalonAttentionNames(props.names),
    zone: props.names.zone,
    now,
  });
  if (open.length === 0 && asides.length === 0 && handled.length === 0) return null;
  // Only Money's scope carries these, and this section already sits on Money.
  const notListed = more.map((line) => line.text).join("\n");
  return (
    <ListSection
      title={AVALON_ATTENTION.title}
      {...(notListed === "" ? {} : { footer: notListed })}
    >
      {open.map((row) => (
        <AvalonAttentionItem
          key={row.id}
          environmentId={props.environmentId}
          orgId={props.orgId}
          row={row}
          names={props.names}
          handler={handler}
          onOpen={props.onOpen}
        />
      ))}
      <AvalonAttentionHandled rows={handled} asides={asides} handler={handler} />
      {handler.problem === null ? null : (
        <Text className="px-4 py-2 text-sm text-danger-foreground">{handler.problem}</Text>
      )}
    </ListSection>
  );
}

/**
 * One quiet row on a client's, project's, entry's or deal's own screen while it is set aside, with
 * Undo for whoever may lift it. Nothing when it isn't, or the host can't say.
 */
export function AvalonAsideNote(
  props: AvalonWorkTarget & { readonly record: AvalonRecordKey; readonly names: AvalonWorkNames },
) {
  const read = useAvalonAttention(props);
  const handler = useAvalonAttentionHandle(props);
  const now = new Date(useNowMinuteMs());
  const m = useMessages();
  const row = avalonAsideOf(read, props.record, {
    names: avalonAttentionNames(props.names),
    zone: props.names.zone,
    now,
  });
  if (row === null) return null;
  return (
    <ListSection>
      {row.liftable || row.canResumeTeam ? (
        <ListActionRow
          icon="clock"
          label={row.detail}
          detail={row.canResumeTeam ? m(AVALON_ATTENTION.resumeTeam) : AVALON_ATTENTION.undo}
          loading={handler.busy === row.record}
          onPress={() => void handler.aside(row.record, row.canResumeTeam ? "resume_team" : "lift")}
        />
      ) : (
        <View className="bg-grouped-card">
          <ListRowLayout icon="clock" label={row.detail} />
        </View>
      )}
      {handler.problem === null ? null : (
        <Text className="px-4 py-2 text-sm text-danger-foreground">{handler.problem}</Text>
      )}
    </ListSection>
  );
}
