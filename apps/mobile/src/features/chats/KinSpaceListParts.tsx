import { KIN_SEARCH } from "@t3tools/client-runtime/kin/kinDocs";
import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import { kinSpaceReaderViews } from "@t3tools/client-runtime/kin/kinSpaceBlocks";
import { KIN_TASK_FILTER } from "@t3tools/client-runtime/kin/kinTasksList";
import type { KinWorkAction } from "@t3tools/client-runtime/kin/kinWorkChanges";
import { KIN_WORK_HOME } from "@t3tools/client-runtime/kin/kinWorkHome";
import type { SpaceFocus } from "@t3tools/client-runtime/kin/react/kinSpaceFocus";
import type {
  KinSpaceFocus,
  KinSpaceLayout,
  KinSpaceListBlock,
  KinSpaceView,
  KinSpaceWhere,
} from "@t3tools/contracts";
import { useRef } from "react";
import { Pressable, type TextInputInstance, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Chip } from "../../components/ui/Chip";
import { Menu } from "../../components/ui/Menu";
import { SearchField } from "../../components/ui/SearchField";
import { cn } from "../../lib/cn";
import { KinAvatar } from "./components/KinAvatar";
import { KIN_TICK_COLUMN } from "./components/KinTick";
import { KinTaskRowBody, KinWorkPrivateMark } from "./components/KinWorkPieces";
import { kinLines, useKinTextGrows } from "./components/kinTextGrows";
import { kinSpaceFilterChoices, kinSpaceSameWhere, type KinSpaceRowLook } from "./kinSpaceRowLook";
import type { KinSpaceKit } from "./state/kinSpaceKit";

/**
 * What a Space list draws around its data: each record's row, and the search, Mine or Team,
 * Filter and layout the host narrows every page by.
 */

/** The Space's own values and the amount, right of the title. */
function Aside(props: { readonly look: KinSpaceRowLook; readonly sensitive: boolean }) {
  const { look } = props;
  if (!props.sensitive && look.aside.length === 0 && look.amount === null) return null;
  return (
    <View className="shrink-0 flex-row items-center gap-1.5 pt-0.5">
      {props.sensitive ? <KinWorkPrivateMark label="" /> : null}
      {look.aside.map((one) => (
        <View key={one} className="rounded-full border border-border-subtle px-2 py-0.5">
          <Text textRole="caption" numberOfLines={1} className="font-t3-medium text-foreground">
            {one}
          </Text>
        </View>
      ))}
      {look.amount === null ? null : (
        <Text textRole="body" className="font-t3-medium tabular-nums">
          {look.amount}
        </Text>
      )}
    </View>
  );
}

/**
 * One record in a Space list. Anything with a status is Tasks' own row, its circle ticking or
 * reopening it where the reader may; the rest keep that row's shape without the circle.
 */
export function KinSpaceRowItem(props: {
  readonly look: KinSpaceRowLook;
  readonly sensitive: boolean;
  readonly privateLabel: string;
  readonly saving: boolean;
  readonly first: boolean;
  readonly onPress: (() => void) | undefined;
  readonly onAct: ((action: KinWorkAction) => void) | null;
}) {
  const { look } = props;
  const grows = useKinTextGrows();
  const aside = <Aside look={look} sensitive={props.sensitive} />;
  if (look.stated)
    return (
      <>
        {props.first ? null : (
          <View className="h-px bg-border-subtle" style={{ marginLeft: KIN_TICK_COLUMN }} />
        )}
        <KinTaskRowBody
          row={look.row}
          line={look.line}
          avatar={look.avatar ?? look.row.ownerAvatar}
          step={null}
          status={null}
          saving={props.saving}
          {...(props.onPress === undefined ? {} : { onPress: props.onPress })}
          aside={aside}
          onAct={props.onAct}
          onChoose={null}
          onOpenCard={() => undefined}
          onNudge={() => undefined}
          onGive={() => undefined}
        />
      </>
    );
  const label = [look.row.accessibilityLabel, props.sensitive ? props.privateLabel : null]
    .filter(Boolean)
    .join(". ");
  const body = (
    <View className="min-h-12 flex-row items-start gap-3 px-4 py-3">
      <View className="min-w-0 flex-1 gap-0.5">
        <Text textRole="body" numberOfLines={kinLines(2, grows)} className="text-foreground">
          {look.row.title}
        </Text>
        {look.line.holder === null && look.line.rest === "" ? null : (
          <View className={cn("min-w-0 flex-row items-center gap-1.5", grows && "flex-wrap")}>
            {look.line.holder === null ? null : (
              <>
                {look.avatar === null ? null : <KinAvatar avatar={look.avatar} size="mini" />}
                <Text
                  textRole="footnote"
                  numberOfLines={kinLines(1, grows)}
                  className={cn("text-foreground", !grows && "max-w-[50%] shrink-0")}
                >
                  {look.line.holder}
                </Text>
              </>
            )}
            {look.line.rest === "" ? null : (
              <Text
                textRole="footnote"
                numberOfLines={kinLines(1, grows)}
                className="min-w-0 shrink text-foreground-muted"
              >
                {look.line.holder === null ? look.line.rest : `· ${look.line.rest}`}
              </Text>
            )}
          </View>
        )}
      </View>
      {aside}
    </View>
  );
  return (
    <>
      {props.first ? null : <View className="ml-4 h-px bg-border-subtle" />}
      {props.onPress === undefined ? (
        <View accessible accessibilityLabel={label}>
          {body}
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={props.onPress}
          className="active:opacity-60"
        >
          {body}
        </Pressable>
      )}
    </>
  );
}

type List = KinSpaceView["lists"][number];

export interface Narrowing {
  readonly focus: SpaceFocus | null;
  /** This list's part of the focus; another list's leaves it alone. */
  readonly held: KinSpaceFocus | undefined;
}

/** The screen holds the query back until typing pauses; the field shows each key at once. */
function Search(props: { kit: KinSpaceKit; list: List["list"]; focus: SpaceFocus }) {
  const { kit, list, focus } = props;
  const input = useRef<TextInputInstance>(null);
  return (
    <SearchField
      inputRef={input}
      accessibilityLabel={KIN_SEARCH.title}
      clearAccessibilityLabel={kit.m(KIN_SPACE_COPY.clear)}
      placeholder={KIN_SEARCH.title}
      value={focus.typed?.list === list ? (focus.typed.query ?? "") : ""}
      onChangeText={(text) => focus.search(list, text)}
    />
  );
}

/** Search and Mine or Team above the list, outside its pages so typing keeps the keyboard. */
export function KinSpaceFocusBar({
  kit,
  list,
  focus,
  held,
}: Narrowing & { kit: KinSpaceKit; list: List }) {
  if (focus === null) return null;
  const mineOffered = list.fields.some((field) => field.kind === "person");
  const searching =
    focus.searchOpen && (focus.focus === undefined || focus.focus.list === list.list);
  if (!mineOffered && !searching) return null;
  return (
    <View className="gap-2">
      {searching ? <Search kit={kit} list={list.list} focus={focus} /> : null}
      {mineOffered ? (
        <View className="flex-row gap-2">
          {(["mine", "team"] as const).map((one) => {
            const selected = (held?.mine === true) === (one === "mine");
            return (
              <Pressable
                key={one}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                className="min-h-[44px] flex-1 items-center justify-center rounded-xl bg-subtle active:opacity-60"
                onPress={() => focus.mine(list.list, one === "mine")}
              >
                <Text
                  textRole="footnote"
                  className={selected ? "font-t3-semibold text-primary" : "text-foreground-muted"}
                >
                  {KIN_TASK_FILTER[one]}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

/** Filter and the reader's own pick of how the list shows, beside its title. */
export function KinSpaceListTrailing({
  kit,
  block,
  list,
  focus,
  held,
  layout,
  onLayout,
}: Narrowing & {
  kit: KinSpaceKit;
  block: KinSpaceListBlock;
  list: List;
  layout: KinSpaceLayout;
  onLayout: (layout: KinSpaceLayout) => void;
}) {
  const views = kinSpaceReaderViews(block, list.fields);
  const where = held?.where ?? [];
  const choices = focus === null ? null : kinSpaceFilterChoices(list.fields, block.source.where);
  const offered = choices !== null && (choices.menus.length > 0 || choices.dates.length > 0);
  if (views.length < 2 && !offered) return null;
  const on = (one: KinSpaceWhere) => where.some((held) => kinSpaceSameWhere(held, one));
  const state = (id: string) => {
    const one = choices?.byId.get(id);
    return one !== undefined && on(one) ? ("on" as const) : ("off" as const);
  };
  const filterLabel =
    where.length === 0 ? KIN_WORK_HOME.filter : `${KIN_WORK_HOME.filter} ${where.length}`;
  return (
    <View className="flex-row items-center gap-2 px-2">
      {!offered || focus === null ? null : (
        <Menu
          accessible
          accessibilityRole="button"
          accessibilityLabel={filterLabel}
          title={KIN_WORK_HOME.filter}
          actions={[
            ...choices.menus.map((menu) => ({
              id: menu.id,
              title: menu.title,
              subactions: menu.items.map((item) => ({ ...item, state: state(item.id) })),
            })),
            ...choices.dates.map((one) => ({ id: one.id, title: one.title, state: state(one.id) })),
            ...(where.length === 0 ? [] : [{ id: "clear", title: kit.m(KIN_SPACE_COPY.clear) }]),
          ]}
          onPressAction={({ nativeEvent: { event } }) => {
            if (event === "clear") return focus.filter(list.list, []);
            const one = choices.byId.get(event);
            if (one === undefined) return;
            const others = where.filter((held) => held.field !== one.field);
            focus.filter(list.list, on(one) ? others : [...others, one]);
          }}
        >
          <View pointerEvents="none" className="min-h-[44px] justify-center">
            <Chip
              size="small"
              icon="line.3.horizontal.decrease"
              label={filterLabel}
              selected={where.length > 0}
            />
          </View>
        </Menu>
      )}
      {views.length < 2 ? null : (
        <Menu
          accessible
          accessibilityRole="button"
          accessibilityLabel={`${kit.m(KIN_SPACE_COPY.showAs)}: ${kit.m(KIN_SPACE_COPY[layout])}`}
          title={kit.m(KIN_SPACE_COPY.showAs)}
          actions={views.map((one) => ({
            id: one,
            title: kit.m(KIN_SPACE_COPY[one]),
            state: one === layout ? ("on" as const) : ("off" as const),
          }))}
          onPressAction={({ nativeEvent: { event } }) => {
            const picked = views.find((one) => one === event);
            if (picked !== undefined) onLayout(picked);
          }}
        >
          <View pointerEvents="none" className="min-h-[44px] justify-center">
            <Chip size="small" label={kit.m(KIN_SPACE_COPY[layout])} trailingIcon="chevron.down" />
          </View>
        </Menu>
      )}
    </View>
  );
}
