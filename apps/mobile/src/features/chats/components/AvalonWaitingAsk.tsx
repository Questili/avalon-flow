import { useAtomValue } from "@effect/atom-react";
import { avalonAccessAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import {
  AVALON_ASK_SHARED_COPY,
  avalonAskSharedShown,
  avalonAskWidgetView,
  avalonHomeAskBar,
} from "@t3tools/client-runtime/avalon/avalonAskBlocks";
import type { AvalonCardBar as AvalonCardBarView } from "@t3tools/client-runtime/avalon/avalonCardBar";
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
  type AvalonWaitingAskTarget,
} from "@t3tools/client-runtime/avalon/avalonWaitingAsk";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AvalonAskId, AvalonPersonId, AvalonWaitingItem } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { AVALON_SCREEN_COPY } from "@t3tools/client-runtime/avalon/avalonScreenCopy";
import { AVALON_HOME, avalonWaitingKind } from "@t3tools/client-runtime/avalon/avalonHome";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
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
import { AvalonLoadFailedRow } from "./AvalonLoadFailed";

// A choice card follows no links; the sheet's card never asks to open one.
const NO_LINK = () => undefined;

interface AvalonWaitingAskProps {
  readonly askId: AvalonAskId;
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
}

/**
 * An ask on Home: the answers of a card that is only its question (`avalonHomeAskBar`). Any other
 * is answered in the sheet the row and its Open button open, where the whole card is.
 */
export function AvalonWaitingAsk(props: AvalonWaitingAskProps) {
  const { environmentId, row } = props;
  const [open, setOpen] = useState(false);
  const when = formatAvalonTime(new Date(row.createdAt));
  const m = useMessages();
  const read = avalonClient.askCard({ environmentId, input: { askId: props.askId } });
  const result = useAtomValue(read);
  const card = Option.getOrNull(AsyncResult.value(result));
  const access = useAtomValue(avalonAccessAtom(connectionAtomRuntime, environmentId));
  const ask = card?.kind === "card" ? card.ask : null;
  const view =
    ask === null
      ? null
      : avalonAskWidgetView(ask.widget, { personId: props.viewerPersonId, access });
  const bar =
    ask === null || view === null
      ? null
      : avalonHomeAskBar(ask, view, props.viewerPersonId, props.item, m);
  const openCard = () => {
    avalonHaptics.selection();
    setOpen(true);
  };
  return (
    <>
      <RowPressable
        accessibilityRole="button"
        accessibilityLabel={`${row.about}. ${[row.text, row.excerpt].filter(Boolean).join(" ")}`}
        accessibilityHint={AVALON_ASK_PHONE_COPY.openHint}
        onPress={openCard}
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
            <Text
              textRole="body"
              {...(bar === null ? { numberOfLines: 3 } : {})}
              className="font-t3-medium text-foreground"
            >
              {row.text}
            </Text>
          )}
          {row.excerpt === null ? null : (
            <Text textRole="footnote" numberOfLines={3} className="text-foreground-secondary">
              {row.excerpt}
            </Text>
          )}
          {props.item.status === undefined ? null : (
            <Text textRole="caption" className="text-foreground-muted">
              {props.item.status}
            </Text>
          )}
        </View>
        <SymbolView
          name="chevron.right"
          size={13}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </RowPressable>
      {card === null && AsyncResult.isFailure(result) ? (
        <AvalonLoadFailedRow
          title={m(AVALON_SCREEN_COPY.askCardFailed)}
          cause={result}
          onRetry={() => appAtomRegistry.refresh(read)}
        />
      ) : null}
      {ask === null ? null : bar === null ? (
        <AvalonWaitingOpen onPress={openCard} about={row.text ?? row.about} />
      ) : (
        <View className="bg-grouped-card pr-4 pb-3 pl-12">
          {avalonAskSharedShown(props.direct, view?.mayTap === true) ? (
            <Text textRole="footnote" className="text-foreground-muted">
              {m(AVALON_ASK_SHARED_COPY)}
            </Text>
          ) : null}
          <AvalonWaitingAnswers
            {...props}
            target={ask.widget}
            bar={bar}
            onTapped={() => appAtomRegistry.refresh(read)}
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
          onTapped={props.onReread}
        />
      ) : null}
    </>
  );
}

/** Under a row that is answered on its whole card: the way there, in words. */
export function AvalonWaitingOpen(props: { readonly about: string; readonly onPress: () => void }) {
  const label = useMessages()(AVALON_HOME.open);
  return (
    <View className="bg-grouped-card pr-4 pb-3 pl-12">
      <Button
        tone="outline"
        size="compact"
        label={label}
        accessibilityLabel={`${label}. ${props.about}`}
        onPress={props.onPress}
      />
    </View>
  );
}

/**
 * The answers to a question on Home. A tap answers it as the card's own would; the row leaves once
 * the host settles it. One the host refuses as settled or changed hides them and reads the list again.
 */
function AvalonWaitingAnswers(
  props: Pick<AvalonWaitingAskProps, "environmentId" | "item" | "onReread"> & {
    readonly target: AvalonWaitingAskTarget;
    readonly bar: AvalonCardBarView;
    readonly onTapped?: () => void;
  },
) {
  const m = useMessages();
  const { environmentId } = props;
  const canAct = useAtomValue(avalonClient.widgetAction.permissionAtom(environmentId));
  const post = useAtomCommand(avalonClient.widgetAction, { reportFailure: false });
  const actions = useRef<ReturnType<
    typeof createAvalonCardActions<AvalonWaitingAskTarget, string>
  > | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // Held for the row the refused tap saw: the host's next read of it clears this.
  const [behind, setBehind] = useState<AvalonWaitingItem | null>(null);
  const rereading = behind === props.item;
  const press = async (optionId: string) => {
    if (actions.current === null)
      actions.current = createAvalonCardActions<AvalonWaitingAskTarget, string>({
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
    props.onTapped?.();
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
