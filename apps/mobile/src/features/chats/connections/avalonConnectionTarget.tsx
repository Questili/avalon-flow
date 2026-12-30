import { useNavigation } from "@react-navigation/native";
import { AVALON_CONNECTIONS_COPY } from "@t3tools/client-runtime/avalon/avalonConnections";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AvalonConnectionId } from "@t3tools/contracts/avalonConnections";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppBar } from "../../../components/ui/AppBar";
import { EmptyState } from "../../../components/ui/EmptyState";
import { ScreenContent } from "../../../components/ui/ScreenContent";

export type AvalonConnectionsParams = { readonly environmentId: string; readonly orgId: string };
export type AvalonConnectionParams = AvalonConnectionsParams & { readonly connectionId: string };

export type AvalonConnectionsTarget = {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);
const decodeId = Schema.decodeUnknownOption(AvalonConnectionId);

export function decodeConnectionsTarget(
  params: AvalonConnectionsParams,
): AvalonConnectionsTarget | null {
  const environmentId = Option.getOrNull(decodeEnvironmentId(params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(params.orgId));
  return environmentId === null || orgId === null ? null : { environmentId, orgId };
}

export function decodeConnectionId(params: AvalonConnectionParams): AvalonConnectionId | null {
  return Option.getOrNull(decodeId(params.connectionId));
}

/** A Connections screen opened with params that name nothing. */
export function AvalonConnectionsMissing(props: {
  readonly title: string;
  readonly sheet?: boolean;
}) {
  const m = useMessages();
  const navigation = useNavigation();
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={props.title}
        {...(props.sheet === true
          ? { onClose: () => navigation.goBack() }
          : { onBack: () => navigation.goBack() })}
      />
      <ScreenContent surface="screen">
        <View className="p-4">
          <EmptyState
            variant="plain"
            title="This link doesn't open anything"
            detail={m(AVALON_CONNECTIONS_COPY.onlyOwner)}
          />
        </View>
      </ScreenContent>
    </View>
  );
}
