import { useAtomValue } from "@effect/atom-react";
import { kinAccessAtom } from "@t3tools/client-runtime/kin/kinAccess";
import { kinAskWidgetView, kinHasAskBlocks } from "@t3tools/client-runtime/kin/kinAskBlocks";
import { KIN_CHOICE_INLINE_COPY } from "@t3tools/client-runtime/kin/kinChoicePresentation";
import type { KinChatDocks } from "@t3tools/client-runtime/kin/react/useKinChatDocks";
import { kinOwnerLevel, type EnvironmentId, type KinPersonId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { connectionAtomRuntime } from "../../../connection/runtime";
import { KinChoiceCard } from "../widgets/KinChoiceCard";

export interface KinApprovalDockProps {
  readonly docks: KinChatDocks;
  readonly environmentId: EnvironmentId;
  readonly viewerPersonId: KinPersonId | null;
  readonly direct?: boolean | undefined;
}

export function KinApprovalDock({
  docks,
  environmentId,
  viewerPersonId,
  direct,
}: KinApprovalDockProps) {
  const gt = useGT();
  const m = useMessages();
  const [collapsed, setCollapsed] = useState(true);
  const access = useAtomValue(kinAccessAtom(connectionAtomRuntime, environmentId));
  const { item, positionLabel } = docks;
  if (item === null || viewerPersonId === null || !item.widget.awaiting.includes(viewerPersonId))
    return null;
  const { widget } = item;
  const heading = m(KIN_CHOICE_INLINE_COPY.dockHeading[item.kind]);
  return (
    <View className="max-h-[40%] shrink rounded-[20px] bg-card-alt">
      <View className="flex-row items-center px-2">
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: !collapsed }}
          onPress={() => setCollapsed(!collapsed)}
          className="min-h-11 min-w-0 flex-1 flex-row items-center gap-2 px-2"
        >
          <SymbolView
            name={collapsed ? "chevron.up" : "chevron.down"}
            size={14}
            tintColorClassName="accent-icon-muted"
          />
          <Text
            textRole="footnote"
            className="flex-1 font-t3-medium text-foreground-secondary"
            numberOfLines={1}
          >
            {collapsed ? `${heading} · ${item.inline.ask.question}` : heading}
          </Text>
        </Pressable>
        {positionLabel === null ? null : (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Previous card`}
              disabled={!docks.canPrevious}
              onPress={docks.previous}
              className="size-11 items-center justify-center disabled:opacity-40"
            >
              <SymbolView name="chevron.left" size={15} tintColorClassName="accent-icon-muted" />
            </Pressable>
            <Text
              accessibilityLiveRegion="polite"
              textRole="footnote"
              className="text-foreground-muted"
            >
              {positionLabel}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Next card`}
              disabled={!docks.canNext}
              onPress={docks.next}
              className="size-11 items-center justify-center disabled:opacity-40"
            >
              <SymbolView name="chevron.right" size={15} tintColorClassName="accent-icon-muted" />
            </Pressable>
          </>
        )}
      </View>
      <ScrollView
        key={widget.widgetId}
        className={collapsed ? "hidden" : "shrink"}
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
      >
        <KinChoiceCard
          docked
          choice={item.view}
          ask={
            kinHasAskBlocks(widget)
              ? kinAskWidgetView(widget, { personId: viewerPersonId, access })
              : null
          }
          environmentId={environmentId}
          viewerPersonId={viewerPersonId}
          ownerLevel={access === null ? undefined : kinOwnerLevel(access)}
          chatId={widget.chatId}
          direct={direct}
        />
      </ScrollView>
    </View>
  );
}
