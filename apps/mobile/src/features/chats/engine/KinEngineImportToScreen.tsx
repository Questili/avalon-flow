import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { KIN_IMPORT_FILE, kinImportPlaces } from "@t3tools/client-runtime/kin/engine/importFile";
import { useMessages } from "gt-react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { EmptyState } from "../../../components/ui/EmptyState";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { targetOf } from "../components/KinFormShell";
import { KinWorkFrame } from "../components/KinWorkPieces";
import type { KinWorkTarget } from "../state/useKinWork";
import { EngineWaiting } from "./EngineWaiting";
import type { KinImportFrom } from "./importFile";
import { useKinEngineSpaces } from "./useKinEngine";

type Params = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly name: string;
  readonly file: KinImportFrom;
};

/** Where a spreadsheet's rows go: every kind of record this person may add, Space by Space. */
export function KinEngineImportToScreen({ route }: StaticScreenProps<Params>) {
  const navigation = useNavigation();
  const m = useMessages();
  const target = targetOf(route.params);
  return target === null ? (
    <KinWorkFrame title={m(KIN_IMPORT_FILE.action)} onBack={() => navigation.goBack()}>
      <EmptyState variant="plain" title={m(KIN_IMPORT_FILE.none)} detail="" />
    </KinWorkFrame>
  ) : (
    <Places target={target} params={route.params} />
  );
}

function Places({ params, target }: { readonly target: KinWorkTarget; readonly params: Params }) {
  const navigation = useNavigation();
  const m = useMessages();
  const spaces = useKinEngineSpaces(target);
  if (spaces._tag !== "ready")
    return (
      <EngineWaiting state={spaces} title={m(KIN_IMPORT_FILE.action)} onRetry={spaces.refresh} />
    );
  const places = kinImportPlaces(spaces.value.spaces);
  return (
    <KinWorkFrame title={m(KIN_IMPORT_FILE.action)} onBack={() => navigation.goBack()}>
      <Text textRole="footnote" className="px-2 text-foreground-muted">
        {params.name} · {m(places.length === 0 ? KIN_IMPORT_FILE.none : KIN_IMPORT_FILE.into)}
      </Text>
      {places.map(({ kinds, space }) => (
        <ListSection key={space.space} title={space.name}>
          {kinds.map((one) => (
            <ListRow
              key={one.kind}
              label={one.many}
              onPress={() =>
                navigation.navigate("KinEngineImport", {
                  environmentId: params.environmentId,
                  orgId: params.orgId,
                  space: space.space,
                  kind: one.kind,
                  name: params.name,
                  file: params.file,
                })
              }
            />
          ))}
        </ListSection>
      ))}
    </KinWorkFrame>
  );
}
