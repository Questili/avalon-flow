import { useAvalonPreventRemove } from "../avalonFormNavigation";
import { useMessages } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import { AVALON_GATE_FAILED, type AvalonGate } from "@t3tools/client-runtime/avalon/avalonAccess";
import { AVALON_OFFLINE_PAGE, AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { avalonDockTabs } from "@t3tools/client-runtime/avalon/avalonJoin";
import type { AvalonDestination } from "@t3tools/client-runtime/avalon/avalonNavigation";
import type { AvalonPlaces } from "@t3tools/client-runtime/avalon/avalonPlaces";
import { avalonSectionNamed } from "@t3tools/client-runtime/avalon/avalonShell";
import {
  AVALON_WORK_PRIVATE,
  avalonWorkGone,
  avalonWorkMissingLinkDetail,
  avalonWorkStaleNotice,
  type AvalonMissingLinkKind,
  type AvalonWorkRowView,
} from "@t3tools/client-runtime/avalon/avalonWork";
import type { AvalonAvatarView } from "@t3tools/client-runtime/avalon/avalonScreenState";
import {
  AVALON_TASKS,
  avalonTaskRowMenuPick,
  type AvalonTaskLine,
  type AvalonTaskRowMenuEntry,
  type AvalonTaskStep,
} from "@t3tools/client-runtime/avalon/avalonTasksList";
import { AVALON_PROMISES } from "@t3tools/client-runtime/avalon/avalonPromises";
import type { AvalonTaskStepStatus } from "@t3tools/client-runtime/avalon/avalonTaskSteps";
import {
  AVALON_WORK_COPY,
  type AvalonWorkAction,
} from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import type { AvalonWorkTimelineLine } from "@t3tools/client-runtime/avalon/avalonWorkClients";
import {
  AVALON_FORM_DISCARD,
  AVALON_WORK_FORM_COPY,
  type AvalonWorkFormProblem,
} from "@t3tools/client-runtime/avalon/avalonWorkForms";
import type { MenuAction } from "@react-native-menu/menu";
import { useNavigation } from "@react-navigation/native";
import type { EnvironmentId, AvalonOrgId, AvalonRecordKey } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { type ComponentRef, createContext, use, useEffect, useRef, useState } from "react";
import { Dimensions, Keyboard, Platform, Pressable, TextInput, View } from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppBar } from "./AvalonAppBar";
import { SymbolView, type AppSymbolName } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import * as Dialog from "../../../components/ui/Dialog";
import { EmptyState } from "../../../components/ui/EmptyState";
import { RefreshControl } from "../../../components/ui/RefreshControl";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { Menu } from "../../../components/ui/Menu";
import { RowPressable } from "../../../components/ui/RowPressable";
import { Notice } from "../../../components/ui/Notice";
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { AvalonScrollView } from "./AvalonScrollView";
import { AVALON_TICK_COLUMN, AvalonTick } from "./AvalonTick";
import { avalonTabActions, useAvalonTab, avalonTabFoot } from "./AvalonTab";
import { useBarOverlap } from "../../../components/ui/useBarInset";
import { environmentCatalog } from "../../../connection/catalog";
import { cn } from "../../../lib/cn";
import { MOBILE_SHAPE } from "../../../lib/designTokens";
import { environmentSession } from "../../../state/session";
import { avalonPlacesAtom } from "../state/avalonChatOnly";
import { retryAvalonAccess } from "../state/avalonClient";
import { useAvalonHost, useAvalonHostAt } from "../state/useAvalonHost";
import { useAvalonShell } from "../state/useAvalonShell";
import { AvalonLoadFailed } from "./AvalonLoadFailed";
import { AvalonAvatar } from "./AvalonAvatar";
import { AvalonUnreadButton } from "./AvalonUnreadPill";
import type { AvalonTaskRowChat } from "./AvalonTaskDiscuss";
import { AvalonWorkStateSymbol } from "./AvalonWorkStateSymbol";
import { avalonLines, useAvalonTextGrows, useAvalonTimeStacks } from "./avalonTextGrows";

type Bar = React.ComponentProps<typeof AppBar>;

/** Every state that isn't the list, inside the scroll view that clears the floating bar. */
export function AvalonWorkMessage(props: {
  readonly title: string;
  readonly menus?: Bar["menus"];
  readonly onBack?: (() => void) | undefined;
  readonly header?: React.ReactNode | undefined;
  readonly footer?: React.ReactNode | undefined;
  readonly children: React.ReactNode;
}) {
  const navigation = useNavigation();
  const tab = useAvalonTab();
  const menus = (props.menus ?? []).filter((menu) => menu.items.length > 0);
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={props.title}
        {...(menus.length > 0 ? { menus } : {})}
        {...(tab
          ? { actions: avalonTabActions(tab, []) }
          : { onBack: props.onBack ?? (() => navigation.goBack()) })}
      />
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{
            padding: 16,
            paddingBottom: avalonTabFoot(tab?.bottomClearance ?? 0),
            gap: 20,
          }}
        >
          {props.header}
          {props.children}
          {props.footer}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

/**
 * Scrolls the screen so a node sits above the keyboard and anything pinned over it; null where
 * the screen can't. UIKit only keeps the focused field itself in view.
 */
export const AvalonWorkAboveKeyboard = createContext<
  ((node: ComponentRef<typeof View>) => void) | null
>(null);

/**
 * Closing a form sheet that holds typed, unsaved words asks once, whether by its ✕, a swipe down or
 * Android's Back; an untouched one closes at once. Call the returned `leave` before closing it
 * after a save, so the save itself is never asked about.
 */
export function useAvalonAskBeforeDiscard(typed: boolean) {
  const navigation = useNavigation();
  const left = useRef(false);
  useAvalonPreventRemove(typed, ({ data }) => {
    if (left.current) return navigation.dispatch(data.action);
    Dialog.alert(AVALON_FORM_DISCARD.title, undefined, [
      { text: AVALON_FORM_DISCARD.keep, style: "cancel" },
      {
        text: AVALON_FORM_DISCARD.discard,
        style: "destructive",
        onPress: () => navigation.dispatch(data.action),
      },
    ]);
  });
  return () => {
    left.current = true;
  };
}

/**
 * Scrolls `scroll` so `node` sits above the keyboard and `below` points more. React Native's lift
 * reads the field as if the scroll view began at the screen's top; a sheet's views measure from
 * the sheet, which ends at the screen's bottom, so its offset on screen is added.
 */
export function avalonLiftAboveKeyboard(
  scroll: ComponentRef<typeof AvalonScrollView> | null,
  node: ComponentRef<typeof View>,
  below: number,
  sheet: boolean,
) {
  scroll?.measureInWindow((_x, top, _width, height) =>
    scroll.scrollResponderScrollNativeHandleToKeyboard(
      node,
      below + 8 + (sheet ? Dimensions.get("screen").height - top - height : top),
      true,
    ),
  );
}

/** A multi-line field's lift: UIKit keeps only the caret in view, so later lines sit under the keyboard. */
export function useAvalonWorkLiftWhileTyping(
  input: React.RefObject<ComponentRef<typeof TextInput> | null>,
) {
  const aboveKeyboard = use(AvalonWorkAboveKeyboard);
  return () => {
    const node = input.current;
    if (aboveKeyboard === null || node === null) return;
    if (Keyboard.isVisible()) return aboveKeyboard(node);
    const shown = Keyboard.addListener("keyboardDidShow", () => {
      shown.remove();
      if (node.isFocused()) aboveKeyboard(node);
    });
  };
}

/** A Work screen that isn't a list: everything sits in the scroll view that clears the bar. */
export function AvalonWorkFrame(
  props: Pick<
    Bar,
    | "title"
    | "onBack"
    | "guardBack"
    | "onClose"
    | "confirm"
    | "actions"
    | "menus"
    | "refresh"
    | "search"
  > & {
    /** A form: taps reach its buttons while the keyboard is up. */
    readonly form?: boolean;
    /** A problem drawn at the top: the form scrolls up to it whenever it changes. */
    readonly showTop?: string | null;
    /** Pinned under the page and above the keyboard, such as a note composer. */
    readonly footer?: {
      readonly node: React.ReactNode;
      /** The space under it with the keyboard closed, which the keyboard covers when open. */
      readonly bottomInset: number;
    };
    /** Pull to refresh, for a page whose facts change on their own. */
    readonly pull?: { readonly refreshing: boolean; readonly onRefresh: () => void };
    /** Optional handle to scroll this frame's scroll view to a section. */
    readonly scrollRef?: React.RefObject<ComponentRef<typeof AvalonScrollView> | null>;
    readonly children: React.ReactNode;
  },
) {
  const { form, showTop, footer, scrollRef, pull, children, ...bar } = props;
  const navigation = useNavigation();
  const tab = useAvalonTab();
  const guarded = props.guardBack === true;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a guarded step turns its screen's swipe and Back off (AppBar); options merge, so leaving the step must turn them on again
  useEffect(() => {
    if (!guarded) return;
    return () => navigation.setOptions({ gestureEnabled: true });
  }, [guarded, navigation]);
  const [footerHeight, setFooterHeight] = useState(0);
  const scroll = useRef<ComponentRef<typeof AvalonScrollView>>(null);
  const footerSpace = useRef(0);
  const sheet = props.onClose !== undefined;
  const [aboveKeyboard] = useState(
    () => (node: ComponentRef<typeof View>) =>
      avalonLiftAboveKeyboard(scroll.current, node, footerSpace.current, sheet),
  );
  const barOverlap = useBarOverlap();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves the native scroll view so a save's problem, drawn at the top, isn't left under the header
  useEffect(() => {
    if (showTop === null || showTop === undefined || showTop === "") return;
    scroll.current?.scrollTo({ y: 0, animated: true });
  }, [showTop]);
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        {...bar}
        {...(tab === null ? {} : { actions: avalonTabActions(tab, bar.actions ?? []) })}
      />
      <ScreenContent surface="screen">
        <AvalonScrollView
          underFooter={footer !== undefined}
          ref={(node) => {
            scroll.current = node;
            if (scrollRef !== undefined) scrollRef.current = node;
          }}
          className="flex-1"
          refreshControl={
            pull === undefined ? undefined : (
              <RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />
            )
          }
          // Every frame, not only a form: a task page's pickers have a search field too, and
          // without these a tap on a found row only closes the keyboard.
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          automaticallyAdjustKeyboardInsets
          // A form insets itself under the bar: React Native clamps a scroll above offset 0, so
          // with UIKit's automatic inset a problem drawn at the top could never be scrolled to.
          contentInsetAdjustmentBehavior={form ? "never" : "automatic"}
          scrollIndicatorInsets={form ? { top: barOverlap } : undefined}
          contentContainerStyle={{
            padding: 16,
            paddingTop: form ? 16 + barOverlap : 16,
            paddingBottom: 32 + footerHeight + (tab?.bottomClearance ?? 0),
            gap: 20,
          }}
        >
          <AvalonWorkAboveKeyboard value={aboveKeyboard}>{children}</AvalonWorkAboveKeyboard>
        </AvalonScrollView>
        {footer === undefined ? null : (
          <KeyboardStickyView
            style={{ position: "absolute", left: 0, right: 0, bottom: 0 }}
            offset={{ closed: 0, opened: footer.bottomInset }}
          >
            <View
              onLayout={(event) => {
                footerSpace.current = event.nativeEvent.layout.height;
                setFooterHeight(event.nativeEvent.layout.height);
              }}
            >
              {footer.node}
            </View>
          </KeyboardStickyView>
        )}
      </ScreenContent>
    </View>
  );
}

export function AvalonWorkLoading(props: { readonly label: string }) {
  return (
    <View
      className="items-center py-12"
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={props.label}
    >
      <AppActivityIndicator />
    </View>
  );
}

/** A small lock and a word beside whatever only the owner sees. */
export function AvalonWorkPrivateMark(props: { readonly label?: string }) {
  return (
    <View
      className="flex-row items-center gap-1"
      accessible
      accessibilityLabel={AVALON_WORK_PRIVATE}
    >
      <SymbolView name="lock" size={12} tintColorClassName="accent-icon-muted" type="monochrome" />
      {props.label === "" ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {props.label ?? AVALON_WORK_PRIVATE}
        </Text>
      )}
    </View>
  );
}

const TICK_LABEL = { done: AVALON_WORK_COPY.done, reopen: AVALON_WORK_COPY.reopen } as const;

function avalonTick(onAct: (action: AvalonWorkAction) => void, tick: keyof typeof TICK_LABEL) {
  onAct({ type: "state", state: tick === "done" ? "done" : "open" });
}

/** An urgent task's mark: a flag, as on web. */
export const AVALON_URGENT_SYMBOL: AppSymbolName = "flag.fill";

export function AvalonWorkTaskRow(props: {
  readonly row: AvalonWorkRowView;
  readonly saving: boolean;
  readonly onPress: () => void;
  /** Null where this phone or this host can't change a task. */
  readonly onAct: ((action: AvalonWorkAction) => void) | null;
  /** Inside a rounded section the row keeps to the section's edges. */
  readonly inset?: boolean;
  /** A promise to or from a client: its "Promised" mark (or `mark`), and where it was made. */
  readonly promise?: {
    readonly mark?: string;
    readonly from: string | null;
    /** Opens the chat message it was made in, where the reader may; null is words only. */
    readonly onOpen: (() => void) | null;
  } | null;
  /** Its chat while it has unread messages: the newest line under it, a pill that opens the chat. */
  readonly discussion?: AvalonTaskRowChat | null;
}) {
  const { row, onAct, promise } = props;
  const discussion = props.discussion ?? null;
  const tick = onAct === null ? null : row.tick;
  const grows = useAvalonTextGrows();
  return (
    <>
      <View className="flex-row items-start">
        {tick === null || onAct === null ? (
          <View
            className="items-center justify-center pl-2"
            style={{ width: AVALON_TICK_COLUMN, height: AVALON_TICK_COLUMN }}
          >
            <AvalonWorkStateSymbol state={row.state} />
          </View>
        ) : (
          <AvalonTick
            label={`${TICK_LABEL[tick]}: ${row.title}`}
            disabled={props.saving}
            onPress={() => avalonTick(onAct, tick)}
            className="justify-center pl-2"
          >
            {props.saving ? <AppActivityIndicator /> : <AvalonWorkStateSymbol state={row.state} />}
          </AvalonTick>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            discussion?.preview == null
              ? row.accessibilityLabel
              : `${row.accessibilityLabel}, ${discussion.preview}`
          }
          onPress={props.onPress}
          className={cn(
            "min-h-16 min-w-0 flex-1 flex-row items-start gap-3 py-3 active:opacity-60",
            props.inset ? "pr-4" : "pr-5",
          )}
        >
          <View className="min-w-0 flex-1 gap-0.5">
            <Text textRole="body" numberOfLines={avalonLines(2, grows)} className="text-foreground">
              {row.title}
            </Text>
            {/* Who has it never gives way: the rest of the line cuts off before it does. */}
            <View className={cn("min-w-0 flex-row items-center gap-1.5", grows && "flex-wrap")}>
              {row.urgent ? (
                <SymbolView
                  name={AVALON_URGENT_SYMBOL}
                  size={11}
                  tintColorClassName="accent-warning-foreground"
                  type="monochrome"
                />
              ) : null}
              <AvalonAvatar avatar={row.ownerAvatar} size="mini" />
              <Text
                textRole="footnote"
                numberOfLines={avalonLines(1, grows)}
                className={cn("text-foreground", !grows && "max-w-[60%] shrink-0")}
              >
                {row.holder}
              </Text>
              {row.detail === "" ? null : (
                <Text
                  textRole="footnote"
                  numberOfLines={avalonLines(1, grows)}
                  className="min-w-0 shrink text-foreground-muted"
                >
                  {`· ${row.detail}`}
                </Text>
              )}
            </View>
            {discussion?.preview == null ? null : (
              <Text
                textRole="footnote"
                numberOfLines={avalonLines(1, grows)}
                className="text-foreground"
              >
                {discussion.preview}
              </Text>
            )}
          </View>
          {promise == null ? null : (
            <Text textRole="footnote" className="font-t3-medium text-primary-text">
              {promise.mark ?? AVALON_PROMISES.mark}
            </Text>
          )}
          {row.markText === null ? null : (
            <Text
              textRole="footnote"
              className={cn(
                "font-t3-medium",
                row.mark === "late"
                  ? "text-danger-foreground"
                  : row.mark === "handed_back"
                    ? "text-foreground-muted"
                    : "text-warning-foreground",
              )}
            >
              {row.markText}
            </Text>
          )}
        </Pressable>
        {grows || discussion === null ? null : (
          <View className={cn("pt-3", props.inset ? "pr-4" : "pr-5")}>
            <AvalonUnreadButton
              count={discussion.unread}
              label={discussion.label}
              onPress={discussion.onOpen}
            />
          </View>
        )}
      </View>
      {/* At the largest sizes the title keeps the row's width; the count goes under it. */}
      {!grows || discussion === null || discussion.unread === 0 ? null : (
        <View className="flex-row pb-3 pl-12">
          <AvalonUnreadButton
            count={discussion.unread}
            label={discussion.label}
            onPress={discussion.onOpen}
          />
        </View>
      )}
      {promise == null || promise.from === null ? null : promise.onOpen === null ? (
        <Text
          textRole="footnote"
          numberOfLines={2}
          className="pb-3 pr-5 text-foreground-muted"
          style={{ paddingLeft: AVALON_TICK_COLUMN }}
        >
          {promise.from}
        </Text>
      ) : (
        <View className="flex-row pb-2 pr-5" style={{ paddingLeft: AVALON_TICK_COLUMN }}>
          <Button tone="text" size="compact" label={promise.from} onPress={promise.onOpen} />
        </View>
      )}
      {row.suggested && onAct !== null ? (
        <View className="flex-row gap-2 pb-3 pr-5" style={{ paddingLeft: AVALON_TICK_COLUMN }}>
          <Button
            tone="secondary"
            size="compact"
            label={AVALON_WORK_COPY.keep}
            accessibilityLabel={`${AVALON_WORK_COPY.keep}: ${row.title}`}
            disabled={props.saving}
            onPress={() => onAct({ type: "confirm" })}
          />
          <Button
            tone="text"
            size="compact"
            label={AVALON_WORK_COPY.decline}
            accessibilityLabel={`${AVALON_WORK_COPY.decline}: ${row.title}`}
            disabled={props.saving}
            onPress={() => onAct({ type: "decline" })}
          />
        </View>
      ) : null}
      <View className="h-px bg-border-subtle" style={{ marginLeft: AVALON_TICK_COLUMN }} />
    </>
  );
}

const LEAD_TONE = {
  late: "text-danger-foreground",
  soon: "text-warning-foreground",
  working: "text-update-foreground",
} as const;

const groupRadius = Platform.OS === "android" ? MOBILE_SHAPE.group.android : MOBILE_SHAPE.group.ios;

const avalonMenuAction = (entry: AvalonTaskRowMenuEntry): MenuAction => ({
  id: entry.id,
  title: entry.title,
  ...(entry.image === undefined ? {} : { image: entry.image }),
  ...(entry.subactions === undefined ? {} : { subactions: entry.subactions.map(avalonMenuAction) }),
});

/** A row's corners in its group's card: rounded at the card's ends. */
export const avalonCardCorners = (first: boolean, last: boolean) => ({
  borderTopLeftRadius: first ? groupRadius : 0,
  borderTopRightRadius: first ? groupRadius : 0,
  borderBottomLeftRadius: last ? groupRadius : 0,
  borderBottomRightRadius: last ? groupRadius : 0,
});

/**
 * One task on Tasks, inside its group's card: the circle that marks it done, the title on at most
 * two lines, who has it and one coloured word, and its one step with that step's buttons.
 */
export function AvalonTaskRow(
  props: AvalonTaskRowProps & { readonly first: boolean; readonly last: boolean },
) {
  return (
    <View
      className="mx-4 overflow-hidden border-continuous bg-grouped-card"
      style={avalonCardCorners(props.first, props.last)}
    >
      {props.first ? null : (
        <View className="h-px bg-border-subtle" style={{ marginLeft: AVALON_TICK_COLUMN }} />
      )}
      <AvalonTaskRowBody {...props} />
    </View>
  );
}

export interface AvalonTaskRowProps {
  readonly row: AvalonWorkRowView;
  readonly line: AvalonTaskLine;
  readonly avatar: AvalonAvatarView;
  readonly step: AvalonTaskStep | null;
  readonly status: AvalonTaskStepStatus | null;
  /** The host just confirmed this check in the current list. */
  readonly confirmation?: React.ReactNode;
  readonly saving: boolean;
  /** Absent where the row opens nothing, as in a Space list without a record page. */
  readonly onPress?: () => void;
  /** Beside the title on the right, such as a Space's own field. */
  readonly aside?: React.ReactNode;
  /** Null where this phone or this host can't change a task. */
  readonly onAct: ((action: AvalonWorkAction) => void) | null;
  /** Null where this phone can't answer a card. */
  readonly onChoose: ((optionId: string) => void) | null;
  readonly onOpenCard: () => void;
  readonly onNudge: () => void;
  readonly onGive: () => void;
  /** Due, Give to and Urgent on a long press (`avalonTaskRowMenu`); empty where none apply. */
  readonly menu?: ReadonlyArray<AvalonTaskRowMenuEntry>;
  readonly onMenu?: (pick: AvalonWorkAction | "give") => void;
  /** Its chat: the newest unread line under the row, and a pill or quiet mark that opens it. */
  readonly discussion?: {
    readonly unread: number;
    readonly preview: string | null;
    readonly label: string;
    readonly onOpen: () => void;
  } | null;
}

/** The Tasks row without its card, for a list that draws one card around all its rows. */
export function AvalonTaskRowBody(props: AvalonTaskRowProps) {
  const { row, line, step, status, onAct } = props;
  const discussion = props.discussion ?? null;
  const tick = onAct === null ? null : row.tick;
  const grows = useAvalonTextGrows();
  const busy = status?.kind === "busy";
  const symbol = props.saving ? (
    <View className="size-[20px] items-center justify-center">
      <AppActivityIndicator />
    </View>
  ) : (
    (props.confirmation ?? <AvalonWorkStateSymbol state={row.state} />)
  );
  const menu = props.onMenu === undefined ? [] : (props.menu ?? []);
  const { onMenu } = props;
  const detail = (
    <>
      {line.lead === null ? null : (
        <Text className={cn("font-t3-medium", LEAD_TONE[line.lead.tone])}>{line.lead.text}</Text>
      )}
      {line.lead !== null && line.rest !== "" ? " · " : null}
      {line.rest}
    </>
  );
  const title = (
    <Pressable
      {...(props.onPress === undefined ? { disabled: true } : { accessibilityRole: "button" })}
      accessibilityLabel={[
        row.accessibilityLabel,
        line.with,
        line.audience,
        discussion?.preview ?? null,
      ]
        .filter((part) => part !== null)
        .join(", ")}
      {...(menu.length === 0
        ? {}
        : {
            accessibilityActions: menu.flatMap((entry) =>
              entry.subactions === undefined
                ? [{ name: entry.id, label: entry.title }]
                : entry.subactions.map((one) => ({
                    name: one.id,
                    label: `${entry.title}: ${one.title}`,
                  })),
            ),
            onAccessibilityAction: ({ nativeEvent }) => {
              if (props.saving) return;
              const pick = avalonTaskRowMenuPick(menu, nativeEvent.actionName);
              if (pick !== null) onMenu?.(pick);
            },
          })}
      onPress={props.onPress}
      className="min-w-0 flex-1 gap-0.5 active:opacity-60"
    >
      <Text textRole="body" numberOfLines={avalonLines(2, grows)} className="text-foreground">
        {row.title}
      </Text>
      {/* Who has it never gives way: the rest of the line cuts off before it does. */}
      {!line.urgent &&
      line.holder === null &&
      line.with === null &&
      line.audience === null &&
      line.lead === null &&
      line.rest === "" ? null : (
        <View
          className={cn(
            "min-w-0 flex-row gap-1.5",
            props.aside ? "items-start" : "items-center",
            grows && "flex-wrap",
          )}
        >
          {line.urgent ? (
            <SymbolView
              name={AVALON_URGENT_SYMBOL}
              size={11}
              tintColorClassName="accent-warning-foreground"
              type="monochrome"
            />
          ) : null}
          {line.holder === null ? null : <AvalonAvatar avatar={props.avatar} size="mini" />}
          {props.aside ? (
            <Text
              textRole="footnote"
              numberOfLines={avalonLines(2, grows)}
              className="min-w-0 flex-1 text-foreground-muted"
            >
              {line.holder ? <Text className="text-foreground">{line.holder}</Text> : null}
              {line.with ? (line.holder ? " · " : "") + line.with : null}
              {line.audience ? (line.holder || line.with ? " · " : "") + line.audience : null}
              {(line.holder || line.with || line.audience) && (line.lead || line.rest)
                ? " · "
                : null}
              {detail}
            </Text>
          ) : (
            <>
              {line.holder === null ? null : (
                <Text
                  textRole="footnote"
                  numberOfLines={avalonLines(1, grows)}
                  className={cn("text-foreground", !grows && "max-w-[50%] shrink-0")}
                >
                  {line.holder}
                </Text>
              )}
              {line.with === null ? null : (
                <Text textRole="footnote" className="shrink-0 text-foreground-muted">
                  {line.holder === null ? null : "· "}
                  {line.with}
                </Text>
              )}
              {line.audience === null ? null : (
                <Text textRole="footnote" className="shrink-0 text-foreground-muted">
                  {line.holder === null && line.with === null ? null : "· "}
                  {line.audience}
                </Text>
              )}
              {line.lead === null && line.rest === "" ? null : (
                <Text
                  textRole="footnote"
                  numberOfLines={avalonLines(1, grows)}
                  className="min-w-0 shrink text-foreground-muted"
                >
                  {line.holder === null && line.with === null && line.audience === null
                    ? null
                    : "· "}
                  {detail}
                </Text>
              )}
            </>
          )}
        </View>
      )}
      {discussion?.preview == null ? null : (
        <Text textRole="footnote" numberOfLines={1} className="text-foreground">
          {discussion.preview}
        </Text>
      )}
    </Pressable>
  );
  return (
    <View className="flex-row items-start">
      {tick === null || onAct === null ? (
        <View className="items-center pt-3" style={{ width: AVALON_TICK_COLUMN }}>
          {symbol}
        </View>
      ) : (
        <AvalonTick
          label={`${TICK_LABEL[tick]}: ${row.title}`}
          disabled={props.saving}
          onPress={() => avalonTick(onAct, tick)}
          className="pt-3 pb-2"
        >
          {symbol}
        </AvalonTick>
      )}
      <View className="min-w-0 flex-1 gap-2 py-3 pr-4">
        <View className="flex-row items-start gap-2">
          {menu.length === 0 ? (
            title
          ) : (
            <Menu
              actions={menu.map(avalonMenuAction)}
              onPressAction={({ nativeEvent }) => {
                if (props.saving) return;
                const pick = avalonTaskRowMenuPick(menu, nativeEvent.event);
                if (pick !== null) onMenu?.(pick);
              }}
              shouldOpenOnLongPress
              style={{ flex: 1, minWidth: 0 }}
            >
              {title}
            </Menu>
          )}
          {props.aside}
          {grows || discussion === null ? null : (
            <AvalonUnreadButton
              count={discussion.unread}
              label={discussion.label}
              onPress={discussion.onOpen}
            />
          )}
        </View>
        {/* At the largest sizes the title keeps the row's width; the count goes under it. */}
        {!grows || discussion === null || discussion.unread === 0 ? null : (
          <View className="flex-row">
            <AvalonUnreadButton
              count={discussion.unread}
              label={discussion.label}
              onPress={discussion.onOpen}
            />
          </View>
        )}
        {step === null || step.line === null ? null : (
          <View className="flex-row items-start gap-1.5">
            <SymbolView
              name={step.kind === "send" ? "doc.text" : "text.bubble"}
              size={14}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
            <Text
              textRole="footnote"
              numberOfLines={avalonLines(2, grows)}
              className="min-w-0 flex-1 text-foreground"
            >
              {step.line}
            </Text>
          </View>
        )}
        {step?.kind !== "send" || step.mayHaveGone === null ? null : (
          <Text textRole="footnote" className="font-t3-medium text-danger-foreground">
            {step.mayHaveGone}
          </Text>
        )}
        {step === null || step.kind === "told" ? null : status?.kind === "done" ? (
          <Text textRole="footnote" className="font-t3-medium text-foreground">
            {status.text}
          </Text>
        ) : (
          <>
            <AvalonTaskStepButtons
              step={step}
              title={row.title}
              busyId={busy ? status.id : null}
              onChoose={props.onChoose}
              onOpenCard={props.onOpenCard}
              onNudge={props.onNudge}
              onGive={props.onGive}
            />
            {status?.kind === "failed" ? (
              <Text
                accessibilityRole="alert"
                textRole="footnote"
                className="text-danger-foreground"
              >
                {status.text}
              </Text>
            ) : null}
          </>
        )}
        {row.suggested && onAct !== null ? (
          <View className="flex-row gap-2">
            <Button
              tone="secondary"
              size="compact"
              label={AVALON_WORK_COPY.keep}
              accessibilityLabel={`${AVALON_WORK_COPY.keep}: ${row.title}`}
              disabled={props.saving}
              onPress={() => onAct({ type: "confirm" })}
            />
            <Button
              tone="text"
              size="compact"
              label={AVALON_WORK_COPY.decline}
              accessibilityLabel={`${AVALON_WORK_COPY.decline}: ${row.title}`}
              disabled={props.saving}
              onPress={() => onAct({ type: "decline" })}
            />
          </View>
        ) : null}
      </View>
    </View>
  );
}

function AvalonTaskStepButtons(props: {
  readonly step: AvalonTaskStep;
  readonly title: string;
  readonly busyId: string | null;
  readonly onChoose: ((optionId: string) => void) | null;
  readonly onOpenCard: () => void;
  readonly onNudge: () => void;
  readonly onGive: () => void;
}) {
  const { step, busyId, onChoose } = props;
  const busy = busyId !== null;
  const label = (what: string) => `${what}: ${props.title}`;
  if (step.kind === "told") return null;
  if (step.kind === "nudge")
    return (
      <View className="flex-row flex-wrap items-center gap-2">
        <Button
          tone="secondary"
          size="compact"
          icon={step.nudged ? "checkmark" : "bell"}
          label={step.nudged ? AVALON_TASKS.nudged : AVALON_TASKS.nudge(step.name)}
          accessibilityLabel={label(
            step.nudged ? AVALON_TASKS.nudged : AVALON_TASKS.nudge(step.name),
          )}
          loading={busyId === "nudge"}
          disabled={busy || step.nudged}
          onPress={props.onNudge}
        />
        {step.give ? (
          <Button
            tone="text"
            size="compact"
            label={AVALON_TASKS.giveTo}
            accessibilityLabel={label(AVALON_TASKS.giveTo)}
            disabled={busy}
            onPress={props.onGive}
          />
        ) : null}
      </View>
    );
  if (step.kind === "send")
    return (
      <View className="flex-row flex-wrap items-center gap-2">
        {step.approve === null || onChoose === null ? null : (
          <Button
            tone="primary"
            size="compact"
            icon="checkmark"
            label={AVALON_TASKS.approve}
            accessibilityLabel={label(AVALON_TASKS.approve)}
            loading={busyId === step.approve.optionId}
            disabled={busy}
            onPress={() => onChoose(step.approve!.optionId)}
          />
        )}
        <Button
          tone="secondary"
          size="compact"
          label={AVALON_TASKS.review}
          accessibilityLabel={label(AVALON_TASKS.review)}
          disabled={busy}
          onPress={props.onOpenCard}
        />
      </View>
    );
  return (
    <View className="flex-row flex-wrap items-center gap-2">
      {onChoose === null
        ? null
        : step.options.map((option) => (
            <Button
              key={option.optionId}
              tone="secondary"
              size="compact"
              label={option.label}
              accessibilityHint={AVALON_TASKS.replyHint}
              loading={busyId === option.optionId}
              disabled={busy}
              onPress={() => onChoose(option.optionId)}
            />
          ))}
      <Button
        tone="text"
        size="compact"
        label={AVALON_TASKS.other}
        accessibilityLabel={label(AVALON_TASKS.other)}
        disabled={busy}
        onPress={props.onOpenCard}
      />
    </View>
  );
}

/** Nothing needs the reader: said in a card where Needs you's rows would be. */
export function AvalonTasksAllClear() {
  return (
    <View
      className="mx-4 flex-row items-start gap-3.5 border-continuous bg-grouped-card px-4 py-5"
      style={{ borderRadius: groupRadius }}
    >
      <SymbolView name="checkmark.circle" size={22} tintColorClassName="accent-icon-muted" />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text textRole="body" className="font-t3-medium text-foreground">
          {AVALON_TASKS.clearTitle}
        </Text>
        <Text textRole="footnote" className="text-foreground-muted">
          {AVALON_TASKS.clearDetail}
        </Text>
      </View>
    </View>
  );
}

/** Who did what and when, newest first. A line about a task opens it. */
export function AvalonWorkTimelineLines(props: {
  readonly lines: ReadonlyArray<AvalonWorkTimelineLine>;
  readonly onOpenTask: (key: AvalonRecordKey) => void;
}) {
  const stacked = useAvalonTimeStacks();
  return (
    <>
      {props.lines.map((line) => {
        const { task } = line;
        const body = (
          <>
            <Text
              textRole="footnote"
              className={cn("text-foreground-muted", !stacked && "max-w-[50%] min-w-16")}
            >
              {line.when}
            </Text>
            <Text
              textRole="footnote"
              className={cn("text-foreground", !stacked && "min-w-0 flex-1")}
            >
              {line.text}
              {line.about === null ? null : (
                <Text textRole="footnote" className="text-foreground-muted">
                  {` · ${line.about}`}
                </Text>
              )}
            </Text>
          </>
        );
        return task === null ? (
          <View key={line.key} className={stacked ? "gap-0.5" : "flex-row gap-3"}>
            {body}
          </View>
        ) : (
          <Pressable
            key={line.key}
            accessibilityRole="button"
            accessibilityHint="Opens the task"
            onPress={() => props.onOpenTask(task)}
            className={cn(stacked ? "gap-0.5" : "flex-row gap-3", "active:opacity-60")}
          >
            {body}
          </Pressable>
        );
      })}
    </>
  );
}

/** Why a change didn't go through, with the way on where there is one. */
export function AvalonWorkProblemNotice(props: {
  readonly problem: AvalonWorkFormProblem;
  /** Opens the one that already has this name. */
  readonly onOpenExisting?: (key: AvalonRecordKey) => void;
  readonly onDismiss?: () => void;
}) {
  const { problem, onOpenExisting } = props;
  return (
    <Notice
      message={problem.text}
      tone={problem.kind === "failed" || problem.kind === "invalid" ? "danger" : "default"}
      {...(problem.kind === "duplicate" && onOpenExisting !== undefined
        ? {
            action: {
              label: AVALON_WORK_FORM_COPY.openExisting,
              onPress: () => onOpenExisting(problem.existing),
            },
          }
        : props.onDismiss === undefined
          ? {}
          : { onDismiss: props.onDismiss })}
    />
  );
}

/**
 * A label above its input. A tap anywhere on the box, the label's line included, puts the cursor
 * in the input: an empty input draws nothing, so its own line alone is no target.
 */
export function AvalonWorkFieldBox(props: {
  readonly label: string;
  readonly input: React.RefObject<ComponentRef<typeof TextInput> | null>;
  readonly disabled?: boolean;
  /** Beside the label, such as a lock or a remove button. */
  readonly beside?: React.ReactNode;
  readonly className?: string;
  readonly children: React.ReactNode;
}) {
  return (
    <Pressable
      accessible={false}
      disabled={props.disabled}
      onPress={() => props.input.current?.focus()}
      className={cn("min-h-11 gap-2 px-4 py-3", props.className)}
    >
      <View className="flex-row items-center justify-between gap-2">
        <Text className="text-sm text-foreground-muted">{props.label}</Text>
        {props.beside}
      </View>
      {props.children}
    </Pressable>
  );
}

/** One labelled field of a form, with what someone else changed it to while it was being typed. */
export function AvalonWorkTextField(props: {
  readonly label: string;
  readonly value: string;
  readonly onChangeText: (text: string) => void;
  readonly placeholder?: string;
  readonly maxLength?: number;
  readonly disabled?: boolean;
  readonly multiline?: boolean;
  /** One paragraph that wraps to as many lines as it takes; Return closes the keyboard. */
  readonly wraps?: boolean;
  readonly autoFocus?: boolean;
  readonly isPrivate?: boolean;
  readonly hint?: string | undefined;
  readonly moved?: string | undefined;
  /** `numbers` keeps letters a tap away for a currency or "9 lakh"; `decimal` is digits only. */
  readonly keyboard?: "email" | "phone" | "numbers" | "decimal" | "plain";
  /** Takes this field off, beside its label. */
  readonly remove?: { readonly label: string; readonly onPress: () => void };
  /** Return, or leaving the field. */
  readonly onDone?: () => void;
}) {
  const keyboard = props.keyboard ?? "sentences";
  const { remove } = props;
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const liftWhileTyping = useAvalonWorkLiftWhileTyping(input);
  const lift = props.multiline === true || props.wraps === true ? liftWhileTyping : () => {};
  return (
    <AvalonWorkFieldBox
      label={props.label}
      input={input}
      disabled={props.disabled}
      beside={
        props.isPrivate || remove !== undefined ? (
          <View className="flex-row items-center gap-3">
            {props.isPrivate ? <AvalonWorkPrivateMark /> : null}
            {remove === undefined ? null : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={remove.label}
                disabled={props.disabled}
                hitSlop={12}
                onPress={remove.onPress}
              >
                <SymbolView
                  name="xmark.circle.fill"
                  size={18}
                  tintColorClassName="accent-icon-muted"
                  type="monochrome"
                />
              </Pressable>
            )}
          </View>
        ) : null
      }
    >
      <TextInput
        ref={input}
        accessibilityLabel={props.label}
        value={props.value}
        editable={!props.disabled}
        autoFocus={props.autoFocus}
        onEndEditing={props.onDone}
        multiline={props.multiline || props.wraps}
        scrollEnabled={props.wraps ? false : undefined}
        submitBehavior={props.wraps ? "blurAndSubmit" : undefined}
        maxLength={props.maxLength}
        autoCapitalize={keyboard === "sentences" ? "sentences" : "none"}
        autoCorrect={keyboard === "sentences"}
        keyboardType={
          keyboard === "email"
            ? "email-address"
            : keyboard === "phone"
              ? "phone-pad"
              : keyboard === "numbers"
                ? "numbers-and-punctuation"
                : keyboard === "decimal"
                  ? "decimal-pad"
                  : "default"
        }
        onFocus={lift}
        onChangeText={(text) => {
          props.onChangeText(text);
          lift();
        }}
        textAlignVertical={props.multiline ? "top" : "center"}
        placeholder={props.placeholder ?? AVALON_WORK_COPY.typeHere}
        placeholderTextColorClassName="accent-placeholder"
        className={cn(
          "font-sans text-base text-foreground",
          props.multiline ? "min-h-20" : "min-h-8 android:min-h-[48px]",
        )}
      />
      {props.hint === undefined ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {props.hint}
        </Text>
      )}
      {props.moved === undefined ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {AVALON_WORK_COPY.nowSays(props.moved.trim() || "nothing")}
        </Text>
      )}
    </AvalonWorkFieldBox>
  );
}

/**
 * Rows older than the host's: offline says so; a failed read while connected offers a retry;
 * nothing is said while the first connection attempt is still under way.
 */
export function AvalonWorkStaleNotice(props: {
  readonly environmentId: EnvironmentId;
  readonly onRetry: () => void;
  /** When the rows shown were last read, said while offline. */
  readonly readAt?: number | null;
}) {
  const m = useMessages();
  const notice = avalonWorkStaleNotice(
    avalonHostLink(useAvalonHostAt(props.environmentId)),
    props.readAt ?? null,
  );
  if (notice === null) return null;
  // Avalon not answering reads warm, so it never looks like being offline.
  if (notice.tone === "unanswered")
    return (
      <View
        accessibilityLiveRegion="polite"
        className="flex-row items-center gap-3 rounded-2xl border border-warning-border bg-warning px-3.5 py-3"
      >
        <Text textRole="footnote" className="min-w-0 flex-1 font-t3-medium text-warning-foreground">
          {notice.message}
        </Text>
        <Button tone="secondary" size="compact" label={m(AVALON_RETRY)} onPress={props.onRetry} />
      </View>
    );
  return (
    <Notice
      message={notice.message}
      {...(notice.retry ? { action: { label: m(AVALON_RETRY), onPress: props.onRetry } } : {})}
    />
  );
}

/**
 * One row, its title and a summary, that unfolds more rows under it in the same group; with
 * `onOpen` it opens a screen instead.
 */
export function AvalonFoldRow(props: {
  readonly title: string;
  readonly summary: string | null;
  readonly onOpen?: () => void;
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  readonly children?: React.ReactNode;
}) {
  const [localOpen, setLocalOpen] = useState(false);
  const open = props.open ?? localOpen;
  const setOpen = props.onOpenChange ?? setLocalOpen;
  const { onOpen } = props;
  return (
    <>
      <RowPressable
        accessibilityRole="button"
        accessibilityLabel={[props.title, props.summary].filter((part) => part !== null).join(". ")}
        {...(onOpen === undefined ? { accessibilityState: { expanded: open } } : {})}
        onPress={onOpen ?? (() => setOpen(!open))}
        className="bg-grouped-card"
      >
        <ListRowLayout
          label={props.title}
          {...(props.summary === null ? {} : { description: props.summary })}
          accessory={
            <SymbolView
              name={onOpen !== undefined ? "chevron.right" : open ? "chevron.up" : "chevron.down"}
              size={13}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
          }
        />
      </RowPressable>
      {open && onOpen === undefined ? props.children : null}
    </>
  );
}

/** A secondary block of a page: one `AvalonFoldRow` in a group of its own. */
export const AvalonFoldSection = (props: React.ComponentProps<typeof AvalonFoldRow>) => (
  <ListSection>
    <AvalonFoldRow {...props} />
  </ListSection>
);

/** A gate whose read of what this person may open failed, with a Retry of that read. */
function AvalonGateFailed() {
  const host = useAvalonHost();
  return (
    <AvalonLoadFailed
      title={AVALON_GATE_FAILED}
      cause={null}
      onRetry={() => {
        if (host._tag === "host") retryAvalonAccess(host.environmentId);
      }}
    />
  );
}

/** A gated page before its reads: a spinner, offline, or the page's own refusal. */
export function AvalonGateView(props: {
  readonly gate: Exclude<AvalonGate, null>;
  readonly refused: { readonly title: string; readonly detail: string };
  readonly offline?: { readonly title: string; readonly detail: string };
  /** What is loading, for VoiceOver. */
  readonly label: string;
}) {
  const m = useMessages();
  if (props.gate === "refused") return <EmptyState variant="plain" {...props.refused} />;
  if (props.gate === "offline")
    return (
      <EmptyState
        variant="plain"
        {...(props.offline ?? {
          title: m(AVALON_OFFLINE_PAGE.title),
          detail: m(AVALON_OFFLINE_PAGE.detail),
        })}
      />
    );
  if (props.gate === "failed") return <AvalonGateFailed />;
  return (
    <View
      className="items-center py-12"
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={`Loading ${props.label}`}
    >
      <AppActivityIndicator />
    </View>
  );
}

const noMissingLinkSessionAtom = Atom.make(null);
const noMissingLinkPlacesAtom = Atom.make<AvalonPlaces | null>(null);

/** Empty state for a malformed Avalon link, naming a place this viewer can really open on the phone. */
export function AvalonMissingLink(props: {
  readonly title: string;
  readonly kind: AvalonMissingLinkKind | null;
  readonly environmentId?: EnvironmentId | null;
  readonly orgId?: AvalonOrgId | null;
  /** When the link carried a valid record key and only the company was missing. */
  readonly recordKey?: AvalonRecordKey | null;
}) {
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const host = useAvalonHost();
  const hostOrgId =
    host._tag === "host" && host.probe._tag === "ready"
      ? (host.probe.orgs.me[0]?.orgId ?? null)
      : null;
  const resolved =
    props.environmentId != null && props.orgId != null && catalog.entries.has(props.environmentId)
      ? { environmentId: props.environmentId, orgId: props.orgId }
      : host._tag === "host" && hostOrgId !== null
        ? { environmentId: host.environmentId, orgId: hostOrgId }
        : null;
  const session = useAtomValue(
    resolved === null
      ? noMissingLinkSessionAtom
      : environmentSession.sessionStateValueAtom(resolved.environmentId),
  );
  const chatsOnly =
    session !== null &&
    avalonDockTabs(session, true, { money: false, clients: false }).length === 1;
  const places = useAtomValue(
    resolved === null || chatsOnly ? noMissingLinkPlacesAtom : avalonPlacesAtom(resolved),
  );
  const open: ReadonlyArray<AvalonDestination> | null = chatsOnly
    ? ["chats"]
    : (places?.destinations ?? null);
  const shell = useAvalonShell(resolved?.environmentId ?? null);
  const detail = avalonSectionNamed(
    shell,
    props.recordKey != null
      ? avalonWorkGone(props.recordKey, open).detail
      : avalonWorkMissingLinkDetail(props.kind, open),
  );
  return <EmptyState variant="plain" title={props.title} detail={detail} />;
}

export { AvalonWorkToggleRow } from "./AvalonWorkToggleRow";
