import { useAtomValue } from "@effect/atom-react";
import { avalonAccessAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import {
  AVALON_ASK_SHARED_COPY,
  avalonAskSharedShown,
  avalonAskWidgetView,
  avalonHomeAskBar,
} from "@t3tools/client-runtime/avalon/avalonAskBlocks";
import {
  type AvalonCardBar as AvalonCardBarView,
  avalonQuestionBar,
} from "@t3tools/client-runtime/avalon/avalonCardBar";
import {
  AVALON_CARD_REREAD_COPY,
  avalonChoiceFailureNotice,
} from "@t3tools/client-runtime/avalon/avalonChoicePresentation";
import { createAvalonCardActions } from "@t3tools/client-runtime/avalon/avalonDeferralPresentation";
import {
  formatAvalonTime,
  type AvalonWaitingRowView,
} from "@t3tools/client-runtime/avalon/avalonScreenState";
import {
  avalonWaitingAskInput,
  type AvalonWaitingAskView,
} from "@t3tools/client-runtime/avalon/avalonWaitingAsk";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  AvalonAskId,
  AvalonPersonId,
  AvalonWaitingItem,
  AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { avalonWaitingKind } from "@t3tools/client-runtime/avalon/avalonHome";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { RowPressable } from "../../../components/ui/RowPressable";
import { uuidv4 } from "../../../lib/uuid";
import { appAtomRegistry } from "../../../state/atom-registry";
import { useAtomCommand } from "../../../state/use-atom-command";
import { avalonHaptics } from "../avalonHaptics";
import { avalonClient } from "../state/avalonClient";
import { AVALON_ASK_PHONE_COPY } from "../widgets/AvalonAskBlocks";
import { AvalonCardBar } from "../widgets/AvalonCardBar";
import { AvalonNoticeMark } from "./AvalonNoticeMark";
import { AvalonAskSheet } from "./AvalonAskSheet";

// A choice card follows no links; the sheet's card never asks to open one.
const NO_LINK = () => undefined;

interface AvalonWaitingAskProps {
  readonly ask: AvalonWaitingAskView;
  readonly row: AvalonWaitingRowView;
  /** The row as the host last sent it; a new one is a fresh read. */
  readonly item: AvalonWaitingItem;
  /** Who answers: the viewer, not always the row's person (a co-owner's owner-level ask). */
  readonly viewerPersonId: AvalonPersonId | null;
  readonly environmentId: EnvironmentId;
  /** Whether the ask's chat is someone's own with the agent; undefined until the inbox is read. */
  readonly direct: boolean | undefined;
  /** Jumps straight to the ask's message in its chat when the viewer can open it. */
  readonly onOpenChat?: () => void;
  /** Reads Home again from the host. */
  readonly onReread: () => void;
  /** After any answer, Dismiss too: Home offers a dismissed one's Undo. */
  readonly onTapped?: (widgetId: AvalonWidgetId) => void;
}

/** An open question on Home: an ask by its id, else the question as before. */
export function AvalonWaitingAsk(props: AvalonWaitingAskProps) {
  const askId = props.item.askId;
  return askId === undefined ? (
    <AvalonWaitingQuestion {...props} />
  ) : (
    <AvalonWaitingOneAsk {...props} askId={askId} />
  );
}

/** The host's status for the ask, as one line. */
function AvalonWaitingAskFacts(props: { readonly ask: AvalonWaitingAskView }) {
  return props.ask.status === null ? null : (
    <Text textRole="caption" className="text-foreground-muted">
      {props.ask.status}
    </Text>
  );
}

/**
 * An ask on Home: its answers to tap here, where one tap gives them (`avalonHomeAskBar`), an action
 * under its own facts line. A mail is confirmed only in the sheet the row opens, beside its words.
 */
function AvalonWaitingOneAsk(props: AvalonWaitingAskProps & { readonly askId: AvalonAskId }) {
  const { environmentId, row } = props;
  const [open, setOpen] = useState(false);
  const when = formatAvalonTime(new Date(row.createdAt));
  const m = useMessages();
  const read = avalonClient.askCard({ environmentId, input: { askId: props.askId } });
  const card = Option.getOrNull(AsyncResult.value(useAtomValue(read)));
  const access = useAtomValue(avalonAccessAtom(connectionAtomRuntime, environmentId));
  const widget = card?.kind === "card" ? card.ask.widget : null;
  const view =
    widget === null
      ? null
      : avalonAskWidgetView(widget, { personId: props.viewerPersonId, access });
  const bar =
    widget === null || view === null
      ? null
      : avalonHomeAskBar(widget, view, props.viewerPersonId, m);
  return (
    <>
      <RowPressable
        accessibilityRole="button"
        accessibilityLabel={`${row.about}. ${[row.text, row.excerpt].filter(Boolean).join(" ")}`}
        accessibilityHint={AVALON_ASK_PHONE_COPY.openHint}
        onPress={() => {
          avalonHaptics.selection();
          setOpen(true);
        }}
        className="flex-row items-center gap-3 bg-grouped-card px-4 py-3"
      >
        <AvalonNoticeMark kind={avalonWaitingKind(props.item)} />
        <View className="min-w-0 flex-1 gap-1">
          <View className="flex-row items-baseline gap-2">
            <Text
              textRole="caption"
              numberOfLines={2}
              className="min-w-0 flex-1 font-t3-medium text-foreground-muted"
            >
              {row.about}
            </Text>
            <Text textRole="caption" className="shrink-0 text-foreground-muted tabular-nums">
              {when}
            </Text>
          </View>
          {row.text === null ? null : (
            <Text textRole="body" numberOfLines={3} className="font-t3-medium text-foreground">
              {row.text}
            </Text>
          )}
          {row.excerpt === null ? null : (
            <Text textRole="footnote" numberOfLines={3} className="text-foreground-secondary">
              {row.excerpt}
            </Text>
          )}
          <AvalonWaitingAskFacts ask={props.ask} />
        </View>
        <SymbolView
          name="chevron.right"
          size={13}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </RowPressable>
      {bar === null || widget === null ? null : (
        <View className="bg-grouped-card pr-4 pb-3 pl-12">
          {avalonAskSharedShown(props.direct, view?.mayTap === true) ? (
            <Text textRole="footnote" className="text-foreground-muted">
              {m(AVALON_ASK_SHARED_COPY)}
            </Text>
          ) : null}
          <AvalonWaitingAnswers
            {...props}
            target={widget}
            bar={bar}
            onTapped={(widgetId) => {
              appAtomRegistry.refresh(read);
              props.onTapped?.(widgetId);
            }}
          />
        </View>
      )}
      {open ? (
        <AvalonAskSheet
          askId={props.askId}
          environmentId={environmentId}
          viewerPersonId={props.viewerPersonId}
          chatId={props.item.chatId}
          direct={props.direct}
          onOpenLink={NO_LINK}
          {...(props.onOpenChat === undefined
            ? {}
            : {
                onOpenChat: () => {
                  setOpen(false);
                  props.onOpenChat?.();
                },
              })}
          onClose={() => setOpen(false)}
          onTapped={() => {
            props.onReread();
            if (widget !== null) props.onTapped?.(widget.widgetId);
          }}
        />
      ) : null}
    </>
  );
}

/** An agent's open question on Home: what it will do and when, its answers to tap here, and Dismiss. */
function AvalonWaitingQuestion(props: AvalonWaitingAskProps) {
  const { ask, row } = props;
  const m = useMessages();
  const when = formatAvalonTime(new Date(row.createdAt));
  return (
    <View className="gap-2.5 bg-grouped-card px-4 py-3">
      <View className="flex-row items-center gap-3">
        <AvalonNoticeMark kind={avalonWaitingKind(props.item)} />
        <View className="min-w-0 flex-1 gap-1">
          <View className="flex-row items-baseline gap-2">
            <Text
              textRole="caption"
              numberOfLines={2}
              className="min-w-0 flex-1 font-t3-medium text-foreground-muted"
            >
              {row.about}
            </Text>
            <Text textRole="caption" className="shrink-0 text-foreground-muted tabular-nums">
              {when}
            </Text>
          </View>
          {row.text === null ? null : (
            <Text textRole="body" numberOfLines={3} className="font-t3-medium text-foreground">
              {row.text}
            </Text>
          )}
          {row.excerpt === null ? null : (
            <Text textRole="footnote" numberOfLines={3} className="text-foreground-secondary">
              {row.excerpt}
            </Text>
          )}
          <Text textRole="footnote" className="text-foreground-muted">
            {ask.line}
          </Text>
          <AvalonWaitingAskFacts ask={ask} />
        </View>
      </View>
      <View className="pl-8">
        <AvalonWaitingAnswers
          {...props}
          target={ask.target}
          bar={avalonQuestionBar(
            ask.options.map(({ optionId: id, label }) => ({ id, label, kind: null })),
            true,
            m,
          )}
        />
      </View>
    </View>
  );
}

/**
 * The answers to a question on Home. A tap answers it as the card's own would; the row leaves once
 * the host settles it. One the host refuses as settled or changed hides them and reads the list again.
 */
function AvalonWaitingAnswers(
  props: Pick<AvalonWaitingAskProps, "environmentId" | "item" | "onReread"> & {
    readonly target: AvalonWaitingAskView["target"];
    readonly bar: AvalonCardBarView;
    readonly onTapped?: (widgetId: AvalonWidgetId) => void;
  },
) {
  const m = useMessages();
  const { environmentId } = props;
  const canAct = useAtomValue(avalonClient.widgetAction.permissionAtom(environmentId));
  const post = useAtomCommand(avalonClient.widgetAction, { reportFailure: false });
  const actions = useRef<ReturnType<
    typeof createAvalonCardActions<AvalonWaitingAskView["target"], string>
  > | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // Held for the row the refused tap saw: the host's next read of it clears this.
  const [behind, setBehind] = useState<AvalonWaitingItem | null>(null);
  const rereading = behind === props.item;
  const press = async (optionId: string) => {
    if (actions.current === null)
      actions.current = createAvalonCardActions<AvalonWaitingAskView["target"], string>({
        newId: uuidv4,
        toInput: avalonWaitingAskInput,
        failureNotice: avalonChoiceFailureNotice,
        post: async (input) => {
          const result = await post({ environmentId, input });
          return AsyncResult.isFailure(result)
            ? { ok: false, cause: squashAtomCommandFailure(result) }
            : { ok: true };
        },
      });
    const outcome = await actions.current(props.target, optionId, () => {
      setPending(optionId);
      setProblem(null);
    });
    if (outcome.status === "ignored") return;
    props.onTapped?.(props.target.widgetId);
    if (outcome.status === "failed") {
      setPending(null);
      if (outcome.behind === true) {
        setBehind(props.item);
        props.onReread();
      } else setProblem(outcome.notice.text);
    }
  };
  return (
    <>
      {rereading ? (
        <Text
          accessibilityRole="alert"
          textRole="footnote"
          className="font-t3-medium text-warning-foreground"
        >
          {AVALON_CARD_REREAD_COPY.checking}
        </Text>
      ) : canAct ? (
        <AvalonCardBar bar={props.bar} pending={pending} onPress={(id) => void press(id)} />
      ) : null}
      {problem === null || rereading ? null : (
        <Text accessibilityRole="alert" textRole="footnote" className="text-danger-foreground">
          {m(problem)}
        </Text>
      )}
    </>
  );
}
