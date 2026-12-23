import { AVALON_HOME } from "@t3tools/client-runtime/avalon/avalonHome";
import type { useAvalonHome } from "@t3tools/client-runtime/avalon/react/useAvalonBell";
import type { AvalonBellItem } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { useAvalonRowTime } from "../state/useAvalonRowTime";
import type { AvalonWorkTarget } from "../state/useAvalonWork";
import { AvalonLoadFailed } from "./AvalonLoadFailed";
import { useAvalonOpenTarget } from "./AvalonMessagePage";
import { AvalonWorkLoading } from "./AvalonWorkPieces";

/** The name of one of Home's parts, drawn when it has more than one. */
export const AvalonHomeHeading = (props: { readonly title: string }) => (
  <Text
    accessibilityRole="header"
    textRole="caption"
    className="px-1 font-t3-semibold text-foreground-muted"
  >
    {props.title}
  </Text>
);

/** What this person was told, newest first, under what needs them. */
export function AvalonHomeNews(props: {
  readonly target: AvalonWorkTarget;
  readonly home: Pick<ReturnType<typeof useAvalonHome>, "news" | "end" | "isFresh" | "more">;
  readonly titled: boolean;
}) {
  const { news, end, isFresh, more } = props.home;
  const m = useMessages();
  const gt = useGT();
  const open = useAvalonOpenTarget(props.target.environmentId, props.target.orgId);
  return (
    <View className={props.titled ? "gap-3 pt-2" : "gap-3"}>
      {props.titled ? <AvalonHomeHeading title={m(AVALON_HOME.news)} /> : null}
      {news.length === 0 ? null : (
        <ListSection>
          {news.map((item) => (
            <AvalonNewsRow key={item.seq} item={item} fresh={isFresh(item.seq)} onOpen={open} />
          ))}
        </ListSection>
      )}
      {end === "loading" ? <AvalonWorkLoading label={m(AVALON_HOME.news)} /> : null}
      {end === "failed" ? (
        <AvalonLoadFailed title={m(AVALON_HOME.failed)} cause={null} onRetry={more} />
      ) : null}
      {end === "more" ? (
        <ListSection>
          <ListActionRow label={gt`Show more`} onPress={more} />
        </ListSection>
      ) : null}
    </View>
  );
}

function AvalonNewsRow(props: {
  readonly item: AvalonBellItem;
  readonly fresh: boolean;
  readonly onOpen: (to: NonNullable<AvalonBellItem["to"]>) => void;
}) {
  const { item, fresh, onOpen } = props;
  const gt = useGT();
  const { to } = item;
  const time = useAvalonRowTime(item.at);
  const row = {
    label: item.title,
    description: item.line,
    ...(time === null ? {} : { detail: time }),
    leading: (
      <View
        accessible={fresh}
        accessibilityLabel={fresh ? gt`Unread` : undefined}
        className={fresh ? "size-2 rounded-full bg-primary" : "size-2"}
      />
    ),
  };
  return to === undefined ? (
    <View accessible className="bg-grouped-card">
      <ListRowLayout {...row} />
    </View>
  ) : (
    <ListRow
      {...row}
      {...(item.space === undefined ? {} : { spokenDescription: `${item.space}, ${item.line}` })}
      onPress={() => onOpen(to)}
    />
  );
}
