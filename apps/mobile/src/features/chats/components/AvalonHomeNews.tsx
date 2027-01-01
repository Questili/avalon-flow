import { AVALON_HOME, avalonNewsKind } from "@t3tools/client-runtime/avalon/avalonHome";
import { avalonNewsLine } from "@t3tools/client-runtime/avalon/engine/waits";
import type { useAvalonHome } from "@t3tools/client-runtime/avalon/react/useAvalonBell";
import type { AvalonBellItem } from "@t3tools/contracts/avalonBell";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { engineWholeNumbers } from "../engine/enginePage";
import { useAvalonRowTime } from "../state/useAvalonRowTime";
import type { AvalonWorkTarget } from "../state/useAvalonWork";
import { AvalonLoadFailed } from "./AvalonLoadFailed";
import { AvalonNoticeMark } from "./AvalonNoticeMark";
import { useAvalonOpenTarget } from "./AvalonMessageText";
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
  /** What a due day is read by: now, and the company's zone. */
  readonly look: Parameters<typeof avalonNewsLine>[1];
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
            <AvalonNewsRow
              key={item.seq}
              item={item}
              look={props.look}
              fresh={isFresh(item.seq)}
              onOpen={open}
            />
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
  readonly look: Parameters<typeof avalonNewsLine>[1];
  readonly fresh: boolean;
  readonly onOpen: (to: NonNullable<AvalonBellItem["to"]>) => void;
}) {
  const { item, fresh, onOpen } = props;
  const { to } = item;
  const time = useAvalonRowTime(item.at);
  const { title, late, rest } = avalonNewsLine(item, props.look);
  const line = [late, rest].filter(Boolean).join(" · ");
  const row = {
    label: title,
    description: engineWholeNumbers(line),
    ...(time === null ? {} : { detail: time }),
    leading: <AvalonNoticeMark kind={avalonNewsKind(item)} unread={fresh} />,
  };
  return to === undefined ? (
    <View accessible className="bg-grouped-card">
      <ListRowLayout {...row} description={line} />
    </View>
  ) : (
    <ListRow
      {...row}
      spokenDescription={item.space === undefined ? line : `${item.space}, ${line}`}
      onPress={() => onOpen(to)}
    />
  );
}
