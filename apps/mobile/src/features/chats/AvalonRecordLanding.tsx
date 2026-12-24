import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { makeAvalonRecordLanding } from "@t3tools/client-runtime/avalon/engine/landing";
import { useGT } from "gt-react-native";
import { useEffect } from "react";

import { EmptyState } from "../../components/ui/EmptyState";
import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../state/atom-registry";
import { NO_LINK, targetOf } from "./components/AvalonFormShell";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { AvalonWorkFrame, AvalonWorkLoading } from "./components/AvalonWorkPieces";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

const landing = makeAvalonRecordLanding(connectionAtomRuntime);

export type AvalonRecordLandingParams = {
  readonly environmentId: string;
  readonly orgId: string;
  /** A record's id, its number, or the key it had before Spaces. */
  readonly key: string;
};

/** A link that names a record but not its Space: finds the record, then becomes its page. */
export function AvalonRecordLandingScreen({ route }: StaticScreenProps<AvalonRecordLandingParams>) {
  const gt = useGT();
  const navigation = useNavigation();
  const target = targetOf(route.params);
  return (
    <AvalonWorkFrame title={gt`Record`} onBack={() => navigation.goBack()}>
      {target === null || route.params.key.trim() === "" ? (
        NO_LINK
      ) : (
        <Landing target={target} name={route.params.key} />
      )}
    </AvalonWorkFrame>
  );
}

function Landing({ target, name }: { readonly target: AvalonWorkTarget; readonly name: string }) {
  const gt = useGT();
  const navigation = useNavigation();
  const { environmentId, orgId } = target;
  const atom = landing({ environmentId, input: { orgId, key: name } });
  const result = useAtomValue(atom);
  const found = result._tag === "Success" ? result.value.found : null;
  const { space, id } = found ?? {};
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the navigation stack lives outside React; the page takes this one's place once the host says where the record is
  useEffect(() => {
    if (space === undefined || id === undefined) return;
    navigation.dispatch(
      StackActions.replace("AvalonEngineRecord", { environmentId, orgId, space, record: id }),
    );
  }, [navigation, environmentId, orgId, space, id]);
  if (result._tag === "Failure")
    return (
      <AvalonLoadFailed
        title={gt`Couldn't open this record`}
        cause={result.cause}
        onRetry={() => appAtomRegistry.refresh(atom)}
      />
    );
  if (result._tag !== "Success" || found !== null)
    return <AvalonWorkLoading label={gt`Opening the record`} />;
  return (
    <EmptyState
      variant="plain"
      title={gt`This record isn't here`}
      detail={gt`It may have been removed, or it isn't shared with you.`}
      actionLabel={gt`See all Spaces`}
      onAction={() => navigation.dispatch(StackActions.replace("AvalonAllSpaces", target))}
    />
  );
}
