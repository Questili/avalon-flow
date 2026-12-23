import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { KIN_BELL, kinBellParts } from "@t3tools/client-runtime/kin/kinBell";
import { useKinBell } from "@t3tools/client-runtime/kin/react/useKinBell";
import { EnvironmentId, KinOrgId, type KinBellItem } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { useAtomCommand } from "../../state/use-atom-command";
import { KinLoadFailed } from "./components/KinLoadFailed";
import { useKinOpenTarget } from "./components/KinMessagePage";
import { KinWorkFrame, KinWorkLoading } from "./components/KinWorkPieces";
import { kinBell } from "./state/kinClient";
import { useKinRowTime } from "./state/useKinRowTime";
import type { KinWorkTarget } from "./state/useKinWork";

const decode = Schema.decodeUnknownOption(
  Schema.Struct({ environmentId: EnvironmentId, orgId: KinOrgId }),
);

/** What Avalon Flow told this person. Opening it reads it. */
export function KinBellScreen({
  route,
}: StaticScreenProps<{ readonly environmentId: string; readonly orgId: string }>) {
  const navigation = useNavigation();
  const m = useMessages();
  const target = Option.getOrNull(decode(route.params));
  return (
    <KinWorkFrame title={m(KIN_BELL.title)} onBack={() => navigation.goBack()}>
      {target === null ? <KinBellSays text={m(KIN_BELL.failed)} /> : <KinBellRows {...target} />}
    </KinWorkFrame>
  );
}

function KinBellRows(target: KinWorkTarget) {
  const m = useMessages();
  const gt = useGT();
  const open = useKinOpenTarget(target.environmentId, target.orgId);
  const read = useAtomCommand(kinBell.read, { reportFailure: false });
  const { items, end, isFresh, more } = useKinBell(kinBell, target, (upTo) => {
    void read({ environmentId: target.environmentId, input: { orgId: target.orgId, upTo } });
  });
  if (items === null)
    return end === "failed" ? (
      <KinLoadFailed title={m(KIN_BELL.failed)} cause={null} onRetry={more} />
    ) : (
      <KinWorkLoading label={m(KIN_BELL.title)} />
    );
  if (items.length === 0 && end === "all") return <KinBellSays text={m(KIN_BELL.empty)} />;
  return (
    <>
      {kinBellParts(items).map((part) => (
        <ListSection key={part.id} {...(part.title === null ? {} : { title: m(part.title) })}>
          {part.items.map((item) => (
            <KinBellRow key={item.seq} item={item} fresh={isFresh(item.seq)} onOpen={open} />
          ))}
        </ListSection>
      ))}
      {end === "loading" ? <KinWorkLoading label={m(KIN_BELL.title)} /> : null}
      {end === "failed" ? (
        <KinLoadFailed title={m(KIN_BELL.failed)} cause={null} onRetry={more} />
      ) : null}
      {end === "more" ? (
        <ListSection>
          <ListActionRow label={gt`Show more`} onPress={more} />
        </ListSection>
      ) : null}
    </>
  );
}

const KinBellSays = (props: { readonly text: string }) => (
  <Text textRole="body" className="py-6 text-center text-foreground-muted">
    {props.text}
  </Text>
);

function KinBellRow(props: {
  readonly item: KinBellItem;
  readonly fresh: boolean;
  readonly onOpen: (to: NonNullable<KinBellItem["to"]>) => void;
}) {
  const { item, fresh, onOpen } = props;
  const gt = useGT();
  const { to } = item;
  const time = useKinRowTime(item.at);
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
