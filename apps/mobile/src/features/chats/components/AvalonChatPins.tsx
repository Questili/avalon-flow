import { useAtomValue } from "@effect/atom-react";
import type { AvalonPlaces } from "@t3tools/client-runtime/avalon/avalonPlaces";
import {
  AVALON_PINS_COPY,
  avalonChatMayWritePins,
  avalonPinFailureText,
  avalonPinStrip,
  type AvalonPinItem,
  type AvalonPinStrip,
  type AvalonPinView,
} from "@t3tools/client-runtime/avalon/avalonPins";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  AvalonChatId,
  AvalonChatMember,
  AvalonChatPinId,
  AvalonOrgId,
} from "@t3tools/contracts";
import { useNavigation } from "@react-navigation/native";
import { AsyncResult, Atom } from "effect/reactivity";
import { useState } from "react";
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { Button } from "../../../components/ui/Button";
import { Sheet } from "../../../components/ui/Sheet";
import { cn } from "../../../lib/cn";
import { avalonPlacesAtom } from "../state/avalonChatOnly";
import {
  subscribeAvalonPinsForeground,
  useAvalonPinActions,
  useAvalonPins,
  useAvalonPinZones,
} from "../state/useAvalonPins";
import { useUnadjustedBottomInset } from "../../../components/ui/useBarInset";

const LARGE_TEXT_SCALE = 1.5;
const noPlacesAtom = Atom.make<AvalonPlaces>({ destinations: [], answered: false });

export interface AvalonChatPinsController {
  readonly visible: boolean;
  readonly strip: AvalonPinStrip;
  readonly open: boolean;
  readonly setOpen: (open: boolean) => void;
  readonly unpinning: AvalonChatPinId | null;
  readonly problem: { readonly pinId: AvalonChatPinId; readonly text: string } | null;
  readonly openSource: (opens: NonNullable<AvalonPinView["opens"]>) => void;
  readonly unpin: (pinId: AvalonChatPinId) => Promise<void>;
}

/** Live pinned cards state for a mobile chat screen, keeping the bar overlap math in sync. */
export function useAvalonChatPins(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly chatId: AvalonChatId;
  readonly personId: string | null;
  readonly members: ReadonlyArray<AvalonChatMember>;
  readonly enabled?: boolean;
}): AvalonChatPinsController {
  const { environmentId, orgId, chatId, personId, members, enabled = true } = props;
  const navigation = useNavigation();
  const zones = useAvalonPinZones({ environmentId, orgId }, personId, enabled);
  const { supported, pins, views } = useAvalonPins({ environmentId, orgId, chatId }, zones, {
    enabled,
    subscribeForeground: subscribeAvalonPinsForeground,
  });
  const actions = useAvalonPinActions({ environmentId, orgId });
  const places = useAtomValue(enabled ? avalonPlacesAtom({ environmentId, orgId }) : noPlacesAtom);
  const [open, setOpen] = useState(false);
  const [unpinning, setUnpinning] = useState<AvalonChatPinId | null>(null);
  const [problem, setProblem] = useState<{
    readonly pinId: AvalonChatPinId;
    readonly text: string;
  } | null>(null);

  const writable = avalonChatMayWritePins(members, personId);
  const strip = avalonPinStrip(pins, views, {
    canUnpin: actions.canUnpin,
    writable,
    hasMoney: places.destinations.includes("money"),
  });
  const visible = enabled && supported && strip.count > 0 && strip.first !== null;

  const openSource = (opens: NonNullable<AvalonPinView["opens"]>) => {
    setOpen(false);
    const target = { environmentId: String(environmentId), orgId: String(orgId) };
    if (opens.kind === "project") {
      navigation.navigate("AvalonProject", { ...target, project: opens.key });
      return;
    }
    if (opens.kind === "goal") {
      navigation.navigate("AvalonWork", { ...target, show: "money" });
      return;
    }
    navigation.navigate("AvalonWorkItem", { ...target, task: opens.key });
  };

  const unpin = async (pinId: AvalonChatPinId) => {
    if (unpinning !== null) return;
    setUnpinning(pinId);
    setProblem(null);
    const outcome = await actions.unpin({ chatId, pinId });
    setUnpinning(null);
    if (AsyncResult.isFailure(outcome)) {
      setProblem({
        pinId,
        text: avalonPinFailureText(squashAtomCommandFailure(outcome), "unpin"),
      });
      return;
    }
    if (outcome.value.pins.length === 0) setOpen(false);
  };

  return {
    visible,
    strip,
    open,
    setOpen: (next) => {
      setOpen(next);
      if (!next) setProblem(null);
    },
    unpinning,
    problem,
    openSource,
    unpin,
  };
}

/**
 * One-line pinned strip under the chat bar.
 * Always stays one line; at largest Dynamic Type sizes collapses to "N pinned".
 */
export function AvalonChatPinsStrip(props: { readonly pins: AvalonChatPinsController }) {
  const { pins } = props;
  const { fontScale } = useWindowDimensions();
  const first = pins.strip.first;
  if (!pins.visible || first === null) return null;
  const { strip } = pins;
  const large = fontScale >= LARGE_TEXT_SCALE;

  const content = (
    <View className="min-h-11 flex-row items-center gap-2 border-b border-border-subtle px-4">
      <SymbolView
        name="pin"
        size={13}
        tintColorClassName={
          !large && first.view.tone === "late" ? "accent-danger" : "accent-icon-muted"
        }
      />
      {large ? (
        <Text
          textRole="footnote"
          numberOfLines={1}
          ellipsizeMode="tail"
          className="min-w-0 flex-1 font-t3-medium text-foreground"
        >
          {strip.largeLabel}
        </Text>
      ) : (
        <>
          <Text
            textRole="footnote"
            numberOfLines={1}
            ellipsizeMode="tail"
            className={cn(
              "min-w-0 shrink font-t3-medium",
              first.view.tone === "muted" ? "text-foreground-muted" : "text-foreground",
            )}
          >
            {first.view.title}
          </Text>
          {first.view.line === null ? null : (
            <Text
              textRole="footnote"
              numberOfLines={1}
              ellipsizeMode="tail"
              className={cn(
                "shrink-0 tabular-nums",
                first.view.tone === "late" ? "text-danger-foreground" : "text-foreground-muted",
              )}
            >
              {first.view.line}
            </Text>
          )}
          {strip.more === null ? null : (
            <Text
              textRole="footnote"
              numberOfLines={1}
              className="ml-auto shrink-0 font-t3-medium tabular-nums text-foreground-muted"
            >
              {strip.more}
            </Text>
          )}
        </>
      )}
    </View>
  );

  const label = large
    ? strip.largeLabel
    : [first.view.title, first.view.line, strip.more].filter((part) => part !== null).join(", ");

  return (
    <>
      {strip.hasActions ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={() => pins.setOpen(true)}
          className="active:opacity-70"
        >
          {content}
        </Pressable>
      ) : (
        <View accessible accessibilityLabel={label}>
          {content}
        </View>
      )}
      {pins.open ? <AvalonChatPinsSheet pins={pins} /> : null}
    </>
  );
}

function AvalonChatPinsSheet(props: { readonly pins: AvalonChatPinsController }) {
  const bottomInset = useUnadjustedBottomInset();
  const { pins } = props;
  return (
    <Sheet
      title={AVALON_PINS_COPY.sheetTitle}
      dismissDisabled={pins.unpinning !== null}
      onClose={() => pins.setOpen(false)}
    >
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="px-5"
        contentContainerStyle={{ paddingBottom: 40 + bottomInset }}
      >
        {pins.strip.items.map((item) => (
          <AvalonPinSheetRow
            key={item.pin.pinId}
            item={item}
            unpinning={pins.unpinning}
            problem={pins.problem?.pinId === item.pin.pinId ? pins.problem.text : null}
            onOpen={pins.openSource}
            onUnpin={pins.unpin}
          />
        ))}
      </ScrollView>
    </Sheet>
  );
}

function AvalonPinSheetRow(props: {
  readonly item: AvalonPinItem;
  readonly unpinning: AvalonChatPinId | null;
  readonly problem: string | null;
  readonly onOpen: (opens: NonNullable<AvalonPinView["opens"]>) => void;
  readonly onUnpin: (pinId: AvalonChatPinId) => Promise<void>;
}) {
  const { item } = props;
  const opens = item.view.opens;
  // At the largest text sizes the button would leave the title no room, so it goes under it.
  const stacked = useWindowDimensions().fontScale >= LARGE_TEXT_SCALE;
  const body = (
    <View className="flex-row items-center gap-2 py-3.5">
      <View className="min-w-0 flex-1 gap-1">
        <Text
          textRole="body"
          numberOfLines={2}
          ellipsizeMode="tail"
          className={cn(
            "font-t3-medium",
            item.view.tone === "muted" ? "text-foreground-muted" : "text-foreground",
          )}
        >
          {item.view.title}
        </Text>
        {item.view.line === null ? null : (
          <Text
            textRole="footnote"
            className={cn(
              "tabular-nums",
              item.view.tone === "late" ? "text-danger-foreground" : "text-foreground-muted",
            )}
          >
            {item.view.line}
          </Text>
        )}
      </View>
      {opens === null ? null : (
        <SymbolView name="chevron.right" size={12} tintColorClassName="accent-icon-subtle" />
      )}
    </View>
  );

  return (
    <View className="border-b border-border pb-2">
      <View className={stacked ? "items-start" : "flex-row items-center gap-3"}>
        {opens === null ? (
          <View accessible className={stacked ? "self-stretch" : "min-w-0 flex-1"}>
            {body}
          </View>
        ) : (
          <Pressable
            accessibilityRole="link"
            onPress={() => props.onOpen(opens)}
            className={cn(stacked ? "self-stretch" : "min-w-0 flex-1", "active:opacity-70")}
          >
            {body}
          </Pressable>
        )}
        {item.canUnpin ? (
          <Button
            tone="secondary"
            size="compact"
            label={AVALON_PINS_COPY.unpinFromChat}
            loading={props.unpinning === item.pin.pinId}
            disabled={props.unpinning !== null}
            onPress={() => void props.onUnpin(item.pin.pinId)}
          />
        ) : null}
      </View>
      {props.problem === null ? null : (
        <Text accessibilityRole="alert" textRole="footnote" className="pb-1 text-danger-foreground">
          {props.problem}
        </Text>
      )}
    </View>
  );
}
