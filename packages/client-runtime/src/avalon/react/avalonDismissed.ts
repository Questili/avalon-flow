import type { AvalonDismissedItem } from "@t3tools/contracts/avalonBell";
import type { AvalonWidgetId, AvalonWidgetsActInput } from "@t3tools/contracts/avalonChat";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { mSource, msg, type M } from "gt-i18n";

import type { AvalonBellClient } from "../avalonBellClient.ts";
import {
  avalonChoiceDismissInput,
  avalonChoiceFailureNotice,
} from "../avalonChoicePresentation.ts";
import { createAvalonCardActions } from "../avalonDeferralPresentation.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import { avalonReread } from "./avalonHookApp.ts";

/** What a person dismissed, on Home, and its way back; web and phone. */
export const AVALON_DISMISSED = {
  title: msg({ context: "questions closed without choosing" })`Dismissed`,
  undo: msg("Undo"),
  undoName: (question: string) => msg`Undo dismiss: ${{ question }}`,
  back: msg("Back in Needs you"),
  from: (agent: string) => msg`Asked by ${{ agent }}`,
};

type Bell = Pick<AvalonBellClient, "listRead" | "page">;

/**
 * Reads what this person dismissed again, and gives this card's entry. Undefined when it was not
 * dismissed, can't be brought back, or the host is older and doesn't say: no Undo is offered then.
 */
export async function avalonDismissedNow(
  registry: AtomRegistry.AtomRegistry,
  bell: Bell,
  { environmentId, orgId }: AvalonScreenTarget,
  widgetId: AvalonWidgetId,
): Promise<AvalonDismissedItem | undefined> {
  if (!registry.get(bell.listRead.permissionAtom(environmentId))) return undefined;
  const page = bell.page({ environmentId, input: { orgId } });
  await avalonReread(registry, page);
  return Option.getOrNull(AsyncResult.value(registry.get(page)))?.dismissed?.find(
    (item) => item.widgetId === widgetId,
  );
}

/** Opens a dismissed question again. Null once it waits again, else why it doesn't. */
export async function avalonBringBack(
  input: {
    readonly item: AvalonDismissedItem;
    readonly newId: () => string;
    readonly post: (
      input: AvalonWidgetsActInput,
    ) => Promise<{ readonly ok: true } | { readonly ok: false; readonly cause: unknown }>;
  },
  resolve: M = mSource,
): Promise<string | null> {
  const undo = createAvalonCardActions<AvalonDismissedItem, "undismiss">({
    newId: input.newId,
    toInput: (item, _action, id) => avalonChoiceDismissInput(item, true, id),
    failureNotice: avalonChoiceFailureNotice,
    post: input.post,
  });
  const outcome = await undo(input.item, "undismiss");
  return outcome.status === "failed" ? resolve(outcome.notice.text) : null;
}
