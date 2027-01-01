import { avalonHostWhen } from "@t3tools/client-runtime/avalon/avalonHostCare";
import {
  AVALON_ENGINE_SYNC_COPY as COPY,
  avalonSourceLines,
} from "@t3tools/client-runtime/avalon/engine/syncCopy";
import { useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { Linking, Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { useNowMinuteMs } from "../../../lib/clock";
import type { AvalonBarAct } from "../components/avalonMenus";
import type { AvalonWorkTarget } from "../state/useAvalonWork";
import { useAvalonSources } from "./engineSyncHooks";

/** Where a Space's records come from, as a line on its page and as a way to that app in its menu. */
export function useEngineSource(
  target: AvalonWorkTarget,
  space: string,
  record: string | undefined,
  online: boolean,
): { readonly line: ReactNode; readonly open: AvalonBarAct | null } {
  const { sources, busy, problem, readNow } = useAvalonSources(target, space, record);
  const m = useMessages();
  const now = useNowMinuteMs();
  if (sources === null) return { line: null, open: null };
  const { link, record: at } = sources;
  if (record !== undefined && at === undefined) return { line: null, open: null };
  const own = sources.lines.filter((one) => at === undefined || one.syncId === at.syncId);
  const lines = avalonSourceLines(own, now, avalonHostWhen(now), m);
  const url = at === undefined ? link?.url : at.url;
  const open: AvalonBarAct | null =
    url === undefined
      ? null
      : {
          id: "open-app",
          title:
            at === undefined
              ? m(COPY.open(link?.name ?? ""))
              : m(COPY.openRecord(link?.name ?? own[0]?.label ?? "")),
          icon: "safari",
          onPress: () => void Linking.openURL(url),
        };
  const fixed = at === undefined ? undefined : own.find((one) => one.state !== "ended");
  if (lines.length === 0) return { line: null, open };
  return {
    open,
    line: (
      <View className="gap-1 px-4">
        {lines.map((line) => {
          const isLate = line.tone === "late";
          const isReading = line.reading || busy;
          const colour = isLate ? "text-warning-foreground" : "text-foreground-muted";
          return (
            <View key={`${line.syncId}:${line.text}`} className="flex-row items-center gap-1.5">
              {isLate ? (
                <SymbolView
                  name="exclamationmark.triangle"
                  size={14}
                  tintColorClassName="accent-warning-foreground"
                />
              ) : null}
              <Text textRole="footnote" className={`shrink ${colour}`}>
                {line.text}
              </Text>
              {record !== undefined || !line.canRead ? null : isReading ? (
                <View className="h-8 w-8 items-center justify-center">
                  <AppActivityIndicator size="small" />
                </View>
              ) : (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={m(COPY.readNow)}
                  disabled={!online}
                  hitSlop={8}
                  className="h-8 w-8 items-center justify-center rounded-full active:opacity-60"
                  onPress={() => void readNow(line.syncId)}
                >
                  <SymbolView
                    name="arrow.clockwise"
                    size={14}
                    tintColorClassName="accent-icon-muted"
                  />
                </Pressable>
              )}
            </View>
          );
        })}
        {fixed === undefined || fixed.fields.length === 0 ? null : (
          <Text textRole="footnote" className="text-foreground-muted">
            {m(COPY.changeThere(fixed.fields.map((field) => field.label).join(", "), fixed.label))}
          </Text>
        )}
        {problem === null ? null : (
          <Text textRole="footnote" className="text-danger-foreground">
            {problem}
          </Text>
        )}
      </View>
    ),
  };
}
