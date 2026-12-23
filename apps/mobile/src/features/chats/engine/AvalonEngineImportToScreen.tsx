import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_IMPORT_FILE,
  avalonImportPlaces,
} from "@t3tools/client-runtime/avalon/engine/importFile";
import { useAvalonImportFit } from "@t3tools/client-runtime/avalon/engine/importing";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { useMessages } from "gt-react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { EmptyState } from "../../../components/ui/EmptyState";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { targetOf } from "../components/AvalonFormShell";
import { AvalonWorkFrame } from "../components/AvalonWorkPieces";
import type { AvalonWorkTarget } from "../state/useAvalonWork";
import { EngineWaiting } from "./EngineWaiting";
import { useAvalonHostAt } from "../state/useAvalonHost";
import { importCalls } from "./importCalls";
import { avalonImportGiven, type AvalonImportFrom } from "./importFile";
import { useAvalonEngineSpaces } from "./useAvalonEngine";

type Params = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly name: string;
  readonly file: AvalonImportFrom;
};

/** Where a spreadsheet's rows go: every kind of record this person may add, Space by Space. */
export function AvalonEngineImportToScreen({ route }: StaticScreenProps<Params>) {
  const navigation = useNavigation();
  const m = useMessages();
  const target = targetOf(route.params);
  return target === null ? (
    <AvalonWorkFrame title={m(AVALON_IMPORT_FILE.action)} onBack={() => navigation.goBack()}>
      <EmptyState variant="plain" title={m(AVALON_IMPORT_FILE.none)} detail="" />
    </AvalonWorkFrame>
  ) : (
    <Places target={target} params={route.params} />
  );
}

function Places({
  params,
  target,
}: {
  readonly target: AvalonWorkTarget;
  readonly params: Params;
}) {
  const navigation = useNavigation();
  const m = useMessages();
  const spaces = useAvalonEngineSpaces(target);
  const best = useAvalonImportFit({
    orgId: target.orgId,
    given: avalonImportGiven(target, params.name, params.file),
    online: avalonHostLink(useAvalonHostAt(target.environmentId)) === "connected",
    calls: importCalls(target.environmentId),
  });
  if (spaces._tag !== "ready")
    return (
      <EngineWaiting state={spaces} title={m(AVALON_IMPORT_FILE.action)} onRetry={spaces.refresh} />
    );
  const places = avalonImportPlaces(spaces.value.spaces);
  const likely = (best ?? []).flatMap((one) =>
    places.flatMap(({ kinds, space }) =>
      space.space === one.space
        ? kinds.flatMap((kind) => (kind.kind === one.kind ? [{ space, kind }] : []))
        : [],
    ),
  );
  const open = (space: string, kind: string) =>
    navigation.navigate("AvalonEngineImport", {
      environmentId: params.environmentId,
      orgId: params.orgId,
      space,
      kind,
      name: params.name,
      file: params.file,
    });
  return (
    <AvalonWorkFrame title={m(AVALON_IMPORT_FILE.action)} onBack={() => navigation.goBack()}>
      <Text textRole="footnote" className="px-2 text-foreground-muted">
        {params.name} · {m(places.length === 0 ? AVALON_IMPORT_FILE.none : AVALON_IMPORT_FILE.into)}
      </Text>
      {places.length === 0 ? null : (
        <ListSection title={m(AVALON_IMPORT_FILE.best)}>
          {likely.length > 0 ? (
            likely.map(({ kind, space }) => (
              <ListRow
                key={`${space.space}:${kind.kind}`}
                label={kind.many}
                {...(space.name === kind.many ? {} : { detail: space.name })}
                onPress={() => open(space.space, kind.kind)}
              />
            ))
          ) : (
            <ListRowLayout
              label={m(best === null ? AVALON_IMPORT_FILE.looking : AVALON_IMPORT_FILE.unsure)}
              disabled
            />
          )}
        </ListSection>
      )}
      {places.map(({ kinds, space }) => (
        <ListSection key={space.space} title={space.name}>
          {kinds.map((one) => (
            <ListRow key={one.kind} label={one.many} onPress={() => open(space.space, one.kind)} />
          ))}
        </ListSection>
      ))}
    </AvalonWorkFrame>
  );
}
