import { StackActions, useNavigation } from "@react-navigation/native";
import {
  KIN_FILES,
  kinFileRow,
  kinFilesCrumbs,
  kinFilesSorted,
} from "@t3tools/client-runtime/kin/kinFiles";
import { KIN_CLIENT_PAGE, kinClientNewestFile } from "@t3tools/client-runtime/kin/kinWorkClients";
import type { KinFileItem, KinRecordKey } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useMessages } from "gt-react-native";
import { View } from "react-native";

import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { useNowMinuteMs } from "../../../lib/clock";
import { appAtomRegistry } from "../../../state/atom-registry";
import { kinFiles, useKinFilesUnder } from "../state/useKinFiles";
import type { KinWorkDirectory, KinWorkTarget } from "../state/useKinWork";
import { KinLoadFailed } from "./KinLoadFailed";
import { KinFoldSection } from "./KinWorkPieces";

const ICON = {
  folder: "folder",
  doc: "doc.text",
  pdf: "doc.text",
  image: "photo",
  file: "doc",
} as const;

/**
 * A client's or project's own files, on its page: what is filed in its folder in Files, each
 * opening over the page, and the folder itself. Only what this reader may open is listed.
 */
export function KinFileList(
  props: KinWorkTarget & {
    readonly filedUnder: KinRecordKey;
    readonly names: KinWorkDirectory["names"];
    /** How many rows show before "See all in Files". */
    readonly shown?: number;
    /** One counted row that opens the folder, as a client's page shows its other parts. */
    readonly row?: boolean;
  },
) {
  const m = useMessages();
  const navigation = useNavigation();
  const now = new Date(useNowMinuteMs());
  const result = useKinFilesUnder(props, props.filedUnder);
  const held = Option.getOrNull(AsyncResult.value(result));
  const base = { environmentId: String(props.environmentId), orgId: String(props.orgId) };
  const above = held === null ? [] : kinFilesCrumbs(held, m).map((step) => step.name);
  const open = (item: KinFileItem) =>
    navigation.dispatch(
      item.kind === "folder"
        ? StackActions.push("KinFiles", { ...base, folder: item.id, name: item.name, above })
        : item.doc === undefined
          ? StackActions.push("KinFile", { ...base, file: item.id, name: item.name })
          : StackActions.push("KinDoc", { ...base, doc: item.doc.key }),
    );
  if (held === null) {
    if (!AsyncResult.isFailure(result)) return null;
    return (
      <ListSection title={m(KIN_FILES.title)}>
        <View className="bg-grouped-card p-3">
          <KinLoadFailed
            title={m(KIN_FILES.filedUnderFailed)}
            cause={result.cause}
            onRetry={() =>
              appAtomRegistry.refresh(
                kinFiles.list({
                  environmentId: props.environmentId,
                  input: { orgId: props.orgId, filedUnder: props.filedUnder },
                }),
              )
            }
          />
        </View>
      </ListSection>
    );
  }
  const items = kinFilesSorted(held.items);
  const folder = held.folder;
  const openFolder =
    folder === undefined
      ? undefined
      : () =>
          navigation.dispatch(
            StackActions.push("KinFiles", {
              ...base,
              folder: folder.id,
              name: folder.name,
              above: above.slice(0, -1),
            }),
          );
  if (props.row === true)
    return (
      <KinFoldSection
        title={m(KIN_FILES.title)}
        summary={
          items.length === 0
            ? m(KIN_FILES.filedUnderEmpty)
            : KIN_CLIENT_PAGE.filesSummary(
                items.length,
                kinClientNewestFile(
                  items.map((item) => ({ title: item.name, updatedAt: item.changedAt })),
                  now,
                ),
              )
        }
        {...(openFolder === undefined ? {} : { onOpen: openFolder })}
      />
    );
  const shown = props.shown === undefined ? items : items.slice(0, props.shown);
  return (
    <ListSection
      title={items.length === 0 ? m(KIN_FILES.title) : `${m(KIN_FILES.title)} · ${items.length}`}
      {...(items.length === 0 ? { footer: m(KIN_FILES.filedUnderEmpty) } : {})}
    >
      {shown.map((item) => {
        const row = kinFileRow(item, props.names, now, m);
        return (
          <ListRow
            key={item.id}
            icon={ICON[row.icon]}
            label={row.name}
            description={[row.kind, row.changed].filter((one) => one !== "").join(" · ")}
            onPress={() => open(item)}
          />
        );
      })}
      {openFolder === undefined || items.length <= shown.length ? null : (
        <ListActionRow label={m(KIN_FILES.allInFiles)} onPress={openFolder} />
      )}
    </ListSection>
  );
}
