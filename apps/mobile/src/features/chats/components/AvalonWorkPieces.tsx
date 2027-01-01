import { useAvalonPreventRemove } from "../avalonFormNavigation";
import { useMessages } from "gt-react-native";
import { AVALON_GATE_FAILED, type AvalonGate } from "@t3tools/client-runtime/avalon/avalonAccess";
import { AVALON_OFFLINE_PAGE, AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import {
  AVALON_WORK_PRIVATE,
  avalonWorkStaleNotice,
} from "@t3tools/client-runtime/avalon/avalonWork";
import { AVALON_WORK_COPY } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import { AVALON_FORM_DISCARD } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { useNavigation } from "@react-navigation/native";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type ComponentRef, createContext, use, useEffect, useRef, useState } from "react";
import { Keyboard, Platform, Pressable, TextInput, View } from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppBar } from "./AvalonAppBar";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import * as Dialog from "../../../components/ui/Dialog";
import { EmptyState } from "../../../components/ui/EmptyState";
import { RefreshControl } from "../../../components/ui/RefreshControl";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { RowPressable } from "../../../components/ui/RowPressable";
import { Notice } from "../../../components/ui/Notice";
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { avalonLiftAboveKeyboard } from "./avalonKeyboardLift";
import { avalonNumbersKeyboard } from "./avalonKeyboardTypes";
import { AvalonScrollView } from "./AvalonScrollView";
import { useAvalonTab } from "./AvalonTab";
import { useBarOverlap } from "../../../components/ui/useBarInset";
import { cn } from "../../../lib/cn";
import { retryAvalonAccess } from "../state/avalonClient";
import { useAvalonHost, useAvalonHostAt } from "../state/useAvalonHost";
import { AvalonLoadFailed } from "./AvalonLoadFailed";
import { AvalonUnfold } from "./avalonRowMotion";
import { useAvalonTextStacks } from "./avalonTextGrows";

type Bar = React.ComponentProps<typeof AppBar>;

/**
 * Scrolls the screen so a node sits above the keyboard and anything pinned over it; null where
 * the screen can't. UIKit only keeps the focused field itself in view.
 */
export const AvalonWorkAboveKeyboard = createContext<
  ((node: ComponentRef<typeof View>) => void) | null
>(null);

/** The one question before typing that isn't saved is lost. */
export function askAvalonDiscard(onDiscard: () => void, detail?: string) {
  Dialog.alert(
    AVALON_FORM_DISCARD.title,
    detail,
    [
      { text: AVALON_FORM_DISCARD.keep, style: "cancel" },
      { text: AVALON_FORM_DISCARD.discard, style: "destructive", onPress: onDiscard },
    ],
    { cancelable: true },
  );
}

/** The same question for a `Sheet` drawn over a screen: spread it on the sheet. */
export function useAvalonSheetDiscard(typed: boolean) {
  const [open, setOpen] = useState(true);
  return {
    open,
    onCloseRequest: typed ? () => askAvalonDiscard(() => setOpen(false)) : undefined,
  };
}

/** A way out already being asked about, so two edits on one screen still ask once. */
let asked: unknown = null;

/**
 * Closing a form sheet that holds typed, unsaved words asks once, whether by its ✕, a swipe down or
 * Android's Back; an untouched one closes at once. Call the returned `leave` before closing it
 * after a save, so the save itself is never asked about. While `saving`, nothing closes the form:
 * what was typed must still be here if the save fails.
 */
export function useAvalonAskBeforeDiscard(typed: boolean, onDiscard?: () => void, saving = false) {
  const navigation = useNavigation();
  const left = useRef(false);
  useAvalonPreventRemove(typed || saving, ({ data }) => {
    if (left.current) return navigation.dispatch(data.action);
    if (saving || asked === data.action) return;
    asked = data.action;
    askAvalonDiscard(() => {
      asked = null;
      onDiscard?.();
      navigation.dispatch(data.action);
    });
  });
  return () => {
    left.current = true;
  };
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
  const insetsItself = form === true || showTop !== undefined;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves the native scroll view so a save's problem, drawn at the top, isn't left under the header
  useEffect(() => {
    if (showTop === null || showTop === undefined || showTop === "") return;
    scroll.current?.scrollTo({ y: 0, animated: true });
  }, [showTop]);
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar {...bar} />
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
          // These inset themselves under the bar: React Native clamps a scroll above offset 0, so
          // with UIKit's automatic inset a problem drawn at the top could never be scrolled to.
          contentInsetAdjustmentBehavior={insetsItself ? "never" : "automatic"}
          scrollIndicatorInsets={insetsItself ? { top: barOverlap } : undefined}
          contentContainerStyle={{
            padding: 16,
            paddingTop: insetsItself ? 16 + barOverlap : 16,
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
      <View className="flex-row flex-wrap items-center justify-between gap-x-2 gap-y-1">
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
                ? avalonNumbersKeyboard(Platform.OS)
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
  const stacks = useAvalonTextStacks();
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
        className={cn(
          "gap-3 rounded-2xl border border-warning-border bg-warning px-3.5 py-3",
          !stacks && "flex-row items-center",
        )}
      >
        <Text
          textRole="footnote"
          className={cn("font-t3-medium text-warning-foreground", !stacks && "min-w-0 flex-1")}
        >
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
  readonly accessibilityLabel?: string;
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
        accessibilityLabel={
          props.accessibilityLabel ??
          [props.title, props.summary].filter((part) => part !== null).join(". ")
        }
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
      <AvalonUnfold open={open && onOpen === undefined}>{props.children}</AvalonUnfold>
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

export { AvalonWorkToggleRow } from "./AvalonWorkToggleRow";
