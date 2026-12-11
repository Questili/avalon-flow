import { KIN_MONEY_HOME } from "@t3tools/client-runtime/kin/kinMoneyHome";
import type { ReactNode } from "react";
import { Platform, View, type StyleProp, type ViewStyle } from "react-native";

import { cn } from "../../../lib/cn";
import { MOBILE_SHAPE } from "../../../lib/designTokens";

const GROUP_RADIUS =
  Platform.OS === "android" ? MOBILE_SHAPE.group.android : MOBILE_SHAPE.group.ios;

const CARD_STYLE = { borderRadius: GROUP_RADIUS } as const;

const WORK_ROW_PRESETS = [
  { key: "r1", title: "60%", detail: "40%" },
  { key: "r2", title: "48%", detail: "34%" },
  { key: "r3", title: "68%", detail: "44%" },
  { key: "r4", title: "54%", detail: "36%" },
  { key: "r5", title: "62%", detail: "38%" },
  { key: "r6", title: "50%", detail: "32%" },
] as const;

const MONEY_ROW_PRESETS = [
  { key: "m1", title: "46%", detail: "34%", amount: 64 },
  { key: "m2", title: "56%", detail: "38%", amount: 52 },
  { key: "m3", title: "42%", detail: "30%", amount: 72 },
  { key: "m4", title: "52%", detail: "36%", amount: 58 },
] as const;

const DETAIL_SECTION_PRESETS = [
  {
    key: "s1",
    rows: [
      { key: "s1r1", title: "42%", detail: "64%" },
      { key: "s1r2", title: "36%", detail: "52%" },
      { key: "s1r3", title: "48%", detail: "58%" },
    ],
  },
  {
    key: "s2",
    rows: [
      { key: "s2r1", title: "52%", detail: "38%" },
      { key: "s2r2", title: "44%", detail: "32%" },
    ],
  },
] as const;

/** Static placeholder block. No shimmer or loop, so nothing repaints and Reduce Motion is always honored. */
export function KinSkeletonBlock(props: {
  readonly className?: string;
  readonly style?: StyleProp<ViewStyle>;
}) {
  return (
    <View
      importantForAccessibility="no"
      accessibilityElementsHidden
      className={cn("rounded bg-subtle-strong", props.className)}
      style={props.style}
    />
  );
}

function KinSkeletonContainer(props: {
  readonly label: string;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={props.label}
      className={props.className}
    >
      <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {props.children}
      </View>
    </View>
  );
}

/** Static grouped row placeholders matching primary Kin list tabs (Work, Clients, Projects, Deals, Lists, Files). */
export function KinWorkRowSkeletons(props: { readonly label?: string; readonly rows?: number }) {
  const count = Math.max(1, Math.min(props.rows ?? 5, WORK_ROW_PRESETS.length));
  const rows = WORK_ROW_PRESETS.slice(0, count);
  return (
    <KinSkeletonContainer label={props.label ?? KIN_MONEY_HOME.loading}>
      <View className="overflow-hidden border-continuous bg-grouped-card" style={CARD_STYLE}>
        {rows.map((row, index) => (
          <View key={row.key}>
            {index === 0 ? null : <View className="ml-11 h-px bg-border-subtle" />}
            <View className="min-h-14 flex-row items-center gap-3 px-4 py-3">
              <KinSkeletonBlock className="size-4 rounded-full" />
              <View className="min-w-0 flex-1 gap-2">
                <KinSkeletonBlock className="h-3.5" style={{ width: row.title }} />
                <KinSkeletonBlock className="h-3" style={{ width: row.detail }} />
              </View>
            </View>
          </View>
        ))}
      </View>
    </KinSkeletonContainer>
  );
}

/** Static hero figure and grouped card rows matching KinHeroFigure and KinMoneyRow in Money views. */
export function KinMoneyHeroSkeleton(props: { readonly label?: string; readonly rows?: number }) {
  const count = Math.max(0, Math.min(props.rows ?? 3, MONEY_ROW_PRESETS.length));
  const rows = MONEY_ROW_PRESETS.slice(0, count);
  return (
    <KinSkeletonContainer label={props.label ?? KIN_MONEY_HOME.loading}>
      <View className="gap-5">
        <View className="gap-2 px-2">
          <KinSkeletonBlock className="h-8 w-44 rounded-md" />
          <KinSkeletonBlock className="h-3 w-36" />
          <KinSkeletonBlock className="h-3 w-24" />
        </View>
        {rows.length === 0 ? null : (
          <View className="overflow-hidden border-continuous bg-grouped-card" style={CARD_STYLE}>
            {rows.map((row, index) => (
              <View key={row.key}>
                {index === 0 ? null : <View className="ml-4 h-px bg-border-subtle" />}
                <View className="min-h-11 flex-row items-center justify-between gap-3 px-4 py-2.5">
                  <View className="min-w-0 flex-1 gap-1.5">
                    <KinSkeletonBlock className="h-3.5" style={{ width: row.title }} />
                    <KinSkeletonBlock className="h-3" style={{ width: row.detail }} />
                  </View>
                  <KinSkeletonBlock className="h-3.5 shrink-0" style={{ width: row.amount }} />
                </View>
              </View>
            ))}
          </View>
        )}
      </View>
    </KinSkeletonContainer>
  );
}

/** Static title block, metadata strip, and stacked section rows for primary Kin detail views. */
export function KinDetailSkeleton(props: { readonly label?: string; readonly sections?: number }) {
  const count = Math.max(1, Math.min(props.sections ?? 2, DETAIL_SECTION_PRESETS.length));
  const sections = DETAIL_SECTION_PRESETS.slice(0, count);
  return (
    <KinSkeletonContainer label={props.label ?? KIN_MONEY_HOME.loading}>
      <View className="gap-5">
        <View className="gap-2.5 px-2">
          <KinSkeletonBlock className="h-4 w-20 rounded-full" />
          <KinSkeletonBlock className="h-6 w-3/4 rounded-md" />
          <View className="flex-row items-center gap-3 pt-0.5">
            <KinSkeletonBlock className="h-3 w-20" />
            <KinSkeletonBlock className="h-3 w-24" />
          </View>
        </View>
        {sections.map((section) => (
          <View
            key={section.key}
            className="overflow-hidden border-continuous bg-grouped-card"
            style={CARD_STYLE}
          >
            {section.rows.map((row, index) => (
              <View key={row.key}>
                {index === 0 ? null : <View className="ml-4 h-px bg-border-subtle" />}
                <View className="min-h-11 justify-center gap-1.5 px-4 py-3">
                  <KinSkeletonBlock className="h-3.5" style={{ width: row.title }} />
                  <KinSkeletonBlock className="h-3" style={{ width: row.detail }} />
                </View>
              </View>
            ))}
          </View>
        ))}
      </View>
    </KinSkeletonContainer>
  );
}
