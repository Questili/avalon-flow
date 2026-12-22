import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  AVALON_PERSON_TASKS,
  avalonTaskLine,
} from "@t3tools/client-runtime/avalon/avalonTasksList";
import type { AvalonPersonId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import type { ReactNode } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { useNowMinuteMs } from "../../../lib/clock";
import { avalonClient } from "../state/avalonClient";
import { useAvalonWorkDirectory, type AvalonWorkTarget } from "../state/useAvalonWork";
import { useAvalonTaskRowChat } from "./AvalonTaskDiscuss";
import { AvalonUnreadButton } from "./AvalonUnreadPill";
import { useAvalonTextGrows } from "./avalonTextGrows";

/**
 * A person's page lists what they hold or are on: the five most urgent open tasks the reader sees, in
 * Tasks' own order, then the way to all of them in Tasks. `children` follow, such as Give all.
 */
export function AvalonPersonTasks(
  props: AvalonWorkTarget & {
    readonly personId: AvalonPersonId;
    readonly footer?: string;
    readonly children?: ReactNode;
  },
) {
  const navigation = useNavigation();
  const { environmentId, orgId } = props;
  const rowChat = useAvalonTaskRowChat(environmentId, orgId);
  const grows = useAvalonTextGrows();
  const result = useAtomValue(
    avalonClient.personTasks({ environmentId, input: { orgId, person: props.personId } }),
  );
  const { names } = useAvalonWorkDirectory(props, true);
  const now = new Date(useNowMinuteMs());
  const base = { environmentId: String(environmentId), orgId: String(orgId) };
  const held = AsyncResult.isSuccess(result) ? result.value : null;
  return (
    <ListSection
      title={
        held === null || held.total === 0
          ? AVALON_PERSON_TASKS.title
          : `${AVALON_PERSON_TASKS.title} · ${held.count}`
      }
      {...(props.footer === undefined ? {} : { footer: props.footer })}
    >
      {AsyncResult.isFailure(result) ? (
        <ListRowLayout label={AVALON_PERSON_TASKS.failed} />
      ) : held === null ? (
        <View className="items-center py-4">
          <AppActivityIndicator />
        </View>
      ) : held.total === 0 ? (
        <ListRowLayout label={AVALON_PERSON_TASKS.none} />
      ) : (
        <>
          {held.records.map((record) => {
            const line = avalonTaskLine(record, names, now);
            const said = [line.lead?.text ?? null, line.rest === "" ? null : line.rest]
              .filter((part) => part !== null)
              .join(" · ");
            const chat = rowChat(record.key, record.discussion);
            const row = (
              <ListRow
                key={record.key}
                label={record.title}
                {...(chat?.preview != null
                  ? { description: chat.preview }
                  : said === ""
                    ? {}
                    : { description: said })}
                onPress={() => navigation.navigate("AvalonWorkItem", { ...base, task: record.key })}
              />
            );
            if (chat === null || (grows && chat.unread === 0)) return row;
            const pill = (
              <AvalonUnreadButton count={chat.unread} label={chat.label} onPress={chat.onOpen} />
            );
            // At the largest sizes the title keeps the row's width; the count goes under it.
            return grows ? (
              <View key={record.key} className="bg-grouped-card">
                {row}
                <View className="flex-row px-4 pb-3">{pill}</View>
              </View>
            ) : (
              <View key={record.key} className="flex-row items-center bg-grouped-card">
                <View className="min-w-0 flex-1">{row}</View>
                <View className="pr-4">{pill}</View>
              </View>
            );
          })}
          {held.total > held.records.length ? (
            <ListRow
              icon="checkmark.circle"
              label={AVALON_PERSON_TASKS.seeAll}
              onPress={() =>
                navigation.navigate("AvalonWork", {
                  ...base,
                  show: "tasks",
                  person: props.personId,
                })
              }
            />
          ) : null}
        </>
      )}
      {props.children}
    </ListSection>
  );
}
