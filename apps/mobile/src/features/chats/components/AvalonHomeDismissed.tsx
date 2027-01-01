import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_DISMISSED,
  avalonBringBack,
  avalonDismissedNow,
} from "@t3tools/client-runtime/avalon/react/avalonDismissed";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AvalonDismissedItem } from "@t3tools/contracts/avalonBell";
import type { AvalonWidgetId } from "@t3tools/contracts/avalonChat";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react-native";
import { useState } from "react";

import { Button } from "../../../components/ui/Button";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { uuidv4 } from "../../../lib/uuid";
import { appAtomRegistry } from "../../../state/atom-registry";
import { useAtomCommand } from "../../../state/use-atom-command";
import { avalonHaptics } from "../avalonHaptics";
import { sayAvalonEngineDone } from "../engine/engineDone";
import { avalonBell, avalonClient } from "../state/avalonClient";
import { useAvalonRowTime } from "../state/useAvalonRowTime";
import type { AvalonWorkTarget } from "../state/useAvalonWork";
import { AvalonFoldSection } from "./AvalonWorkPieces";

function useBringBack() {
  const m = useMessages();
  const act = useAtomCommand(avalonClient.widgetAction, { reportFailure: false });
  return (environmentId: AvalonWorkTarget["environmentId"], item: AvalonDismissedItem) =>
    avalonBringBack(
      {
        item,
        newId: uuidv4,
        post: async (input) => {
          const result = await act({ environmentId, input });
          return AsyncResult.isFailure(result)
            ? { ok: false, cause: squashAtomCommandFailure(result) }
            : { ok: true };
        },
      },
      m,
    );
}

/** After a tap on a card on Home: if that dismissed it, says so, with Undo. */
export function useAvalonDismissedToast(target: AvalonWorkTarget | null) {
  const m = useMessages();
  const bringBack = useBringBack();
  const offer = async (widgetId: AvalonWidgetId) => {
    if (target === null) return;
    const item = await avalonDismissedNow(appAtomRegistry, avalonBell, target, widgetId);
    if (item === undefined) return;
    sayAvalonEngineDone(
      target,
      m(AVALON_DISMISSED.title),
      async () => (await bringBack(target.environmentId, item)) ?? m(AVALON_DISMISSED.back),
    );
  };
  return (widgetId: AvalonWidgetId) => void offer(widgetId);
}

/** What this person dismissed lately, folded at first, each with its way back. */
export function AvalonHomeDismissed(props: {
  readonly target: AvalonWorkTarget;
  readonly items: ReadonlyArray<AvalonDismissedItem>;
}) {
  const { items, target } = props;
  const m = useMessages();
  const bringBack = useBringBack();
  const canAct = useAtomValue(avalonClient.widgetAction.permissionAtom(target.environmentId));
  if (items.length === 0 || !canAct) return null;
  return (
    <AvalonFoldSection title={m(AVALON_DISMISSED.title)} summary={String(items.length)}>
      {items.map((item) => (
        <AvalonDismissedRow
          key={`${item.widgetId}:${item.revision}`}
          item={item}
          onBringBack={() => bringBack(target.environmentId, item)}
        />
      ))}
    </AvalonFoldSection>
  );
}

function AvalonDismissedRow(props: {
  readonly item: AvalonDismissedItem;
  readonly onBringBack: () => Promise<string | null>;
}) {
  const { item } = props;
  const m = useMessages();
  const time = useAvalonRowTime(item.at);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const undo = async () => {
    setPending(true);
    setProblem(null);
    const why = await props.onBringBack();
    // Once it is back the row goes with the host's next list; its Undo stays held until then.
    if (why === null) {
      avalonHaptics.success();
      return;
    }
    avalonHaptics.warning();
    setPending(false);
    setProblem(why);
  };
  const from = item.from === "" ? null : m(AVALON_DISMISSED.from(item.from));
  return (
    <ListRowLayout
      label={item.question}
      description={[from, time].filter((part) => part !== null).join(" · ")}
      {...(problem === null ? {} : { problem })}
      accessory={
        <Button
          label={m(AVALON_DISMISSED.undo)}
          accessibilityLabel={m(AVALON_DISMISSED.undoName(item.question))}
          tone="outline"
          size="compact"
          loading={pending}
          disabled={pending}
          onPress={() => void undo()}
        />
      }
    />
  );
}
