import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_CARD_REREAD_COPY,
  AVALON_CHOICE_DISMISS_COPY,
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
import {
  AVALON_CHOICE_DISMISS_ACTION,
  type EnvironmentId,
  type AvalonAskId,
  type AvalonPersonId,
  type AvalonWaitingItem,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useRef, useState } from "react";
import { View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { RowPressable } from "../../../components/ui/RowPressable";
import { uuidv4 } from "../../../lib/uuid";
import { useAtomCommand } from "../../../state/use-atom-command";
import { avalonHaptics } from "../avalonHaptics";
import { avalonClient } from "../state/avalonClient";
import { AVALON_ASK_PHONE_COPY } from "../widgets/AvalonAskBlocks";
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
  /** Reads Waiting on you again from the host. */
  readonly onReread: () => void;
}

/**
 * One cohesive waiting card for an ask: tapping an ask-by-id card opens its sheet directly with a
 * single affordance; a legacy inline question renders its answer buttons without a duplicate chevron.
 */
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
 * An ask in Waiting on you: one cohesive card whose tap reads the card by id and opens it in a
 * sheet, so a protected button is tapped only beside its facts without duplicate open controls.
 */
function AvalonWaitingOneAsk(props: AvalonWaitingAskProps & { readonly askId: AvalonAskId }) {
  const { environmentId, row } = props;
  const [open, setOpen] = useState(false);
  const when = formatAvalonTime(new Date(row.createdAt));
  return (
    <>
      <RowPressable
        accessibilityRole="button"
        accessibilityLabel={`${row.label}, ${row.chatTitle}. ${[row.text, row.excerpt].filter(Boolean).join(" ")}`}
        accessibilityHint={AVALON_ASK_PHONE_COPY.openHint}
        onPress={() => {
          avalonHaptics.selection();
          setOpen(true);
        }}
        className="flex-row items-center gap-3 bg-grouped-card px-4 py-3"
      >
        <SymbolView
          name="questionmark.bubble"
          size={20}
          tintColorClassName="accent-primary"
          type="monochrome"
        />
        <View className="min-w-0 flex-1 gap-1">
          <View className="flex-row items-baseline gap-2">
            <Text
              textRole="caption"
              numberOfLines={1}
              className="min-w-0 flex-1 font-t3-medium text-foreground-muted"
            >
              {row.label} · {row.chatTitle}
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
          onTapped={props.onReread}
        />
      ) : null}
    </>
  );
}

/**
 * An agent's open question in Waiting on you: what it will do and when, its answers to tap here,
 * and Dismiss. A tap answers it as the card's own would; the row leaves once the host settles it.
 * A tap the host refuses as settled or changed hides the answers and reads the list again.
 */
function AvalonWaitingQuestion(props: AvalonWaitingAskProps) {
  const { ask, environmentId, row } = props;
  const when = formatAvalonTime(new Date(row.createdAt));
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
    const outcome = await actions.current(ask.target, optionId, () => {
      setPending(optionId);
      setProblem(null);
    });
    if (outcome.status === "ignored") return;
    if (outcome.status === "failed") {
      setPending(null);
      if (outcome.behind === true) {
        setBehind(props.item);
        props.onReread();
      } else setProblem(outcome.notice.text);
    }
  };
  return (
    <View className="gap-2.5 bg-grouped-card px-4 py-3">
      <View className="flex-row items-center gap-3">
        <SymbolView
          name="questionmark.bubble"
          size={20}
          tintColorClassName="accent-primary"
          type="monochrome"
        />
        <View className="min-w-0 flex-1 gap-1">
          <View className="flex-row items-baseline gap-2">
            <Text
              textRole="caption"
              numberOfLines={1}
              className="min-w-0 flex-1 font-t3-medium text-foreground-muted"
            >
              {row.label} · {row.chatTitle}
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
      {rereading ? (
        <Text
          accessibilityRole="alert"
          textRole="footnote"
          className="font-t3-medium text-warning-foreground"
        >
          {AVALON_CARD_REREAD_COPY.checking}
        </Text>
      ) : canAct ? (
        <View className="flex-row flex-wrap gap-2 pl-8" accessibilityLabel="Answer">
          {ask.options.map((option) => (
            <Button
              key={option.optionId}
              label={option.label}
              accessibilityHint={
                option.isDefault
                  ? "The default; sends this as your answer"
                  : "Sends this as your answer"
              }
              tone="outline"
              size="compact"
              loading={pending === option.optionId}
              disabled={pending !== null}
              onPress={() => {
                avalonHaptics.confirm();
                void press(option.optionId);
              }}
            />
          ))}
          <Button
            label={AVALON_CHOICE_DISMISS_COPY.dismiss}
            accessibilityLabel={AVALON_CHOICE_DISMISS_COPY.dismissName}
            tone="text"
            size="compact"
            loading={pending === AVALON_CHOICE_DISMISS_ACTION}
            disabled={pending !== null}
            onPress={() => void press(AVALON_CHOICE_DISMISS_ACTION)}
          />
        </View>
      ) : null}
      {problem === null || rereading ? null : (
        <Text accessibilityRole="alert" textRole="footnote" className="pl-8 text-danger-foreground">
          {problem}
        </Text>
      )}
    </View>
  );
}
