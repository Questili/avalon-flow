import { useAtomMount } from "@effect/atom-react";
import { useIsFocused, useRoute, type RouteProp } from "@react-navigation/native";
import { AvalonChatId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";

import { avalonClient } from "../state/avalonClient";
import { watchAvalonChat } from "./avalonPushPayload";
import { dismissAvalonNotifications } from "./avalonNotificationSync";

const subscribeAppState = (onChange: () => void) => {
  const subscription = AppState.addEventListener("change", onChange);
  return () => subscription.remove();
};
const appIsActive = () => AppState.currentState === "active";

const isEnvironmentId = Schema.is(EnvironmentId);
const isOrgId = Schema.is(AvalonOrgId);
const isChatId = Schema.is(AvalonChatId);

function Watch(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly chatId: AvalonChatId;
}) {
  const { environmentId, orgId, chatId } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the native notification handler runs outside React
  useLayoutEffect(
    () => watchAvalonChat(environmentId, orgId, chatId),
    [environmentId, orgId, chatId],
  );
  useAtomMount(avalonClient.pushWatch({ environmentId, input: { chatId } }));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- delivered notifications live in the OS, outside React
  useEffect(() => {
    void dismissAvalonNotifications(
      environmentId,
      (id, org) => id === chatId && org === orgId,
    ).catch((cause: unknown) =>
      console.warn("Clearing this chat's Avalon notifications failed", cause),
    );
  }, [environmentId, orgId, chatId]);
  return null;
}

/**
 * While this chat is focused and the app is in front, the host doesn't push it to this device,
 * and what it pushed before is cleared from the notification pane.
 */
export function AvalonChatPushWatch(props: {
  readonly environmentId: string;
  readonly chatId: string;
}) {
  const focused = useIsFocused();
  const { params } = useRoute<RouteProp<ReactNavigation.RootParamList, "AvalonChat">>();
  const orgId = params.orgId;
  const active = useSyncExternalStore(subscribeAppState, appIsActive);
  const { environmentId, chatId } = props;
  // Route params come from links, so they are checked before they reach the host.
  if (
    !focused ||
    !active ||
    !isEnvironmentId(environmentId) ||
    !isOrgId(orgId) ||
    !isChatId(chatId)
  )
    return null;
  return <Watch environmentId={environmentId} orgId={orgId} chatId={chatId} />;
}
