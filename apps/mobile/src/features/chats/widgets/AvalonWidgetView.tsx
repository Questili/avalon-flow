import { useMessages } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import {
  avalonAskWidgetView,
  avalonHasAskBlocks,
} from "@t3tools/client-runtime/avalon/avalonAskBlocks";
import type { AvalonChartView } from "@t3tools/client-runtime/avalon/avalonChart";
import { avalonAccessAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import {
  avalonOwnerLevel,
  type EnvironmentId,
  type AvalonSecretRequestCardState,
  type AvalonPersonId,
  type AvalonWidget,
} from "@t3tools/contracts";
import { memo } from "react";
import { StyleSheet, View } from "react-native";
import { useResolveClassNames } from "uniwind";

import { AppText as Text } from "../../../components/ui/AppText";
import { environmentCatalog } from "../../../connection/catalog";
import { connectionAtomRuntime } from "../../../connection/runtime";
import {
  AVALON_MISSING_CARD_TEXT,
  avalonCardView,
} from "@t3tools/client-runtime/avalon/avalonCardPresentation";
import { useAvalonModelName } from "../state/useAvalonModelName";
import { AvalonBillBatchCard } from "./AvalonBillBatchCard";
import { AvalonChart } from "./AvalonChart";
import { AvalonChoiceCard } from "./AvalonChoiceCard";
import { AvalonCountryCard } from "./AvalonCountryCard";
import { AvalonDeferralCard } from "./AvalonDeferralCard";
import { AvalonDigestCard } from "./AvalonDigestCard";
import { AvalonDocCard } from "./AvalonDocCard";
import { AvalonHostTroubleCard } from "./AvalonHostTroubleCard";
import { AvalonMailRuleCard } from "./AvalonMailRuleCard";
import { AvalonMemoryChangesCard } from "./AvalonMemoryChangesCard";
import { AvalonMoneyInCheckCard } from "./AvalonMoneyInCheckCard";
import { AvalonOwnerCheckCard } from "./AvalonOwnerCheckCard";
import { AvalonStatementPasswordCard, AvalonStatementReviewCard } from "./AvalonStatementCards";
import { AvalonTaskCard } from "./AvalonTaskCard";
import { AvalonUiBlock } from "./AvalonUiBlock";
import { AvalonVisual } from "./AvalonVisual";
import { SecretRequestCard } from "../../threads/SecretRequestCard";

/** A chart in a card's frame, in a chat or a doc alike. */
export function AvalonChartCard(props: { readonly view: AvalonChartView }) {
  return (
    <View className="w-full rounded-[20px] border border-border bg-card-alt p-4">
      <AvalonChart view={props.view} />
    </View>
  );
}

/** The native card for a message's widget. Only a `visual` card draws a page, in a sealed view. */
export const AvalonWidgetView = memo(function AvalonWidgetView(props: {
  readonly widget: AvalonWidget | undefined;
  /** The environment hosting the chat. */
  readonly environmentId: EnvironmentId;
  readonly viewerPersonId: AvalonPersonId | null;
  readonly onOpenLink: (url: string) => void;
  /** The card's agent by name when it is retired, so its reminders and schedules read as on hold. */
  readonly heldFor?: string | null;
  /** The viewer may only read this chat: a draft's card offers no Send to. */
  readonly readOnly?: boolean;
  readonly onUiReply?: ((text: string) => void) | undefined;
  /** The chat's agents by id, for the doc card's "by Growth". */
  readonly agentNames?: ReadonlyMap<string, string>;
  /** The message's own long press, for a card that takes presses across its whole face. */
  readonly onLongPress?: () => void;
  /** After a tap on an ask read by id, which no chat stream refreshes. */
  readonly onTapped?: () => void;
  /** The card sits in a direct chat, where a question for the reader alone needn't say so. */
  readonly direct?: boolean | undefined;
}) {
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const access = useAtomValue(avalonAccessAtom(connectionAtomRuntime, props.environmentId));
  const modelName = useAvalonModelName(props.environmentId);
  const ownerLevel = access === null ? undefined : avalonOwnerLevel(access);
  // Before the catalog loads, assume the environment is known; the thread screen handles the rest.
  const m = useMessages();
  const view = avalonCardView(
    props.widget,
    props.environmentId,
    (environmentId) => !catalog.isReady || catalog.entries.has(environmentId),
    props.heldFor ?? null,
    ownerLevel,
    modelName,
    props.viewerPersonId,
    m,
  );
  switch (view.kind) {
    case "task":
      return (
        <AvalonTaskCard
          environmentId={props.environmentId}
          readOnly={props.readOnly === true}
          task={view.task}
          onOpenLink={props.onOpenLink}
        />
      );
    case "deferral":
      return <AvalonDeferralCard deferral={view.deferral} environmentId={props.environmentId} />;
    case "choice":
      return (
        <AvalonChoiceCard
          choice={view.choice}
          ask={
            avalonHasAskBlocks(props.widget)
              ? avalonAskWidgetView(props.widget, { personId: props.viewerPersonId, access })
              : null
          }
          environmentId={props.environmentId}
          viewerPersonId={props.viewerPersonId}
          ownerLevel={access === null ? undefined : avalonOwnerLevel(access)}
          direct={props.direct}
          chatId={props.widget?.chatId ?? null}
          {...(props.onTapped === undefined ? {} : { onTapped: props.onTapped })}
        />
      );
    case "country":
      return <AvalonCountryCard country={view.country} environmentId={props.environmentId} />;
    case "ui":
      return (
        <AvalonUiBlock
          environmentId={props.environmentId}
          input={{
            orgId: view.widget.orgId,
            chatId: view.widget.chatId,
            messageId: view.widget.messageId,
            figureId: view.ref.figureId,
          }}
          figure={view.ref}
          onReply={props.onUiReply}
        />
      );
    case "chart":
      return <AvalonChartCard view={view.chart} />;
    case "visual":
      return (
        <AvalonVisual environmentId={props.environmentId} orgId={view.orgId} visual={view.visual} />
      );
    case "digest":
      return <AvalonDigestCard digest={view.digest} onOpenLink={props.onOpenLink} />;
    case "memory_changes":
      return <AvalonMemoryChangesCard changes={view.changes} environmentId={props.environmentId} />;
    case "doc":
      return props.widget === undefined ? null : (
        <AvalonDocCard
          doc={view.doc}
          environmentId={props.environmentId}
          orgId={props.widget.orgId}
          ownerLevel={access === null || avalonOwnerLevel(access)}
          readOnly={props.readOnly === true}
          {...(props.agentNames === undefined ? {} : { agentNames: props.agentNames })}
          {...(props.onLongPress === undefined ? {} : { onLongPress: props.onLongPress })}
        />
      );
    case "statement_review":
      return <AvalonStatementReviewCard review={view.review} environmentId={props.environmentId} />;
    case "statement_password":
      return (
        <AvalonStatementPasswordCard password={view.password} environmentId={props.environmentId} />
      );
    case "secret_request":
      return <AvalonSecretRequest environmentId={props.environmentId} item={view.item} />;
    case "bill_batch":
      return (
        <AvalonBillBatchCard
          bills={view.bills}
          environmentId={props.environmentId}
          ownerLevel={access === null || avalonOwnerLevel(access)}
        />
      );
    case "money_in_check":
      return <AvalonMoneyInCheckCard check={view.check} />;
    case "host_trouble":
      return <AvalonHostTroubleCard widget={view.widget} environmentId={props.environmentId} />;
    case "mail_rule":
      return (
        <AvalonMailRuleCard
          widget={view.widget}
          environmentId={props.environmentId}
          viewerPersonId={props.viewerPersonId}
          readOnly={props.readOnly === true}
        />
      );
    case "owner_check":
      return (
        <AvalonOwnerCheckCard ownerCheck={view.ownerCheck} environmentId={props.environmentId} />
      );
    case "missing":
      return (
        <View className="rounded-[20px] border border-border bg-card-alt px-4 py-3">
          <Text textRole="footnote" className="text-foreground-muted">
            {AVALON_MISSING_CARD_TEXT}
          </Text>
        </View>
      );
    case "unknown":
      return (
        <View className="rounded-[20px] border border-border bg-card-alt px-4 py-3">
          <Text textRole="footnote" className="text-foreground">
            {view.text}
          </Text>
        </View>
      );
  }
});

/** T3's own card, as in a coding thread: the value goes to T3's store, never to this chat. */
function AvalonSecretRequest(props: {
  readonly environmentId: EnvironmentId;
  readonly item: AvalonSecretRequestCardState;
}) {
  const iconColor = StyleSheet.flatten(useResolveClassNames("text-icon-subtle"))?.color ?? "gray";
  return (
    <SecretRequestCard
      environmentId={props.environmentId}
      projectedItem={{ item: props.item, visibility: "local" }}
      iconColor={iconColor}
    />
  );
}
