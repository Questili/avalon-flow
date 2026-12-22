import { StackActions, useNavigation } from "@react-navigation/native";
import {
  AVALON_FILES,
  avalonFileRow,
  avalonFilesCrumbs,
  avalonFilesSorted,
} from "@t3tools/client-runtime/avalon/avalonFiles";
import {
  AVALON_CLIENT_PAGE,
  avalonClientNewestFile,
} from "@t3tools/client-runtime/avalon/avalonWorkClients";
import type { AvalonFileItem, AvalonRecordKey } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useMessages } from "gt-react-native";
import { View } from "react-native";

import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { useNowMinuteMs } from "../../../lib/clock";
import { appAtomRegistry } from "../../../state/atom-registry";
import { avalonFiles, useAvalonFilesUnder } from "../state/useAvalonFiles";
import type { AvalonWorkDirectory, AvalonWorkTarget } from "../state/useAvalonWork";
import { AvalonLoadFailed } from "./AvalonLoadFailed";
import { AvalonFoldSection } from "./AvalonWorkPieces";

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
export function AvalonFileList(
  props: AvalonWorkTarget & {
    readonly filedUnder: AvalonRecordKey;
    readonly names: AvalonWorkDirectory["names"];
    /** How many rows show before "See all in Files". */
    readonly shown: number;
    readonly fold?: boolean;
  },
) {
  const m = useMessages();
  const navigation = useNavigation();
  const now = new Date(useNowMinuteMs());
  const result = useAvalonFilesUnder(props, props.filedUnder);
  const held = Option.getOrNull(AsyncResult.value(result));
  const base = { environmentId: String(props.environmentId), orgId: String(props.orgId) };
  const above = held === null ? [] : avalonFilesCrumbs(held, m).map((step) => step.name);
  const open = (item: AvalonFileItem) =>
    navigation.dispatch(
      item.kind === "folder"
        ? StackActions.push("AvalonFiles", { ...base, folder: item.id, name: item.name, above })
        : item.doc === undefined
          ? StackActions.push("AvalonFile", { ...base, file: item.id, name: item.name })
          : StackActions.push("AvalonDoc", { ...base, doc: item.doc.key }),
    );
  if (held === null) {
    if (!AsyncResult.isFailure(result)) return null;
    return (
      <ListSection title={m(AVALON_FILES.title)}>
        <View className="bg-grouped-card p-3">
          <AvalonLoadFailed
            title={m(AVALON_FILES.filedUnderFailed)}
            cause={result.cause}
            onRetry={() =>
              appAtomRegistry.refresh(
                avalonFiles.list({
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
  if (props.fold && held.items.length === 0) return null;
  const items = avalonFilesSorted(held.items, props.fold ? "newest" : "nameAsc");
  const folder = held.folder;
  const shown = folder === undefined ? items : items.slice(0, props.shown);
  const openFolder =
    folder === undefined
      ? undefined
      : () =>
          navigation.dispatch(
            StackActions.push("AvalonFiles", {
              ...base,
              folder: folder.id,
              name: folder.name,
              above: above.slice(0, -1),
            }),
          );
  const contents = (
    <>
      {shown.map((item) => {
        const row = avalonFileRow(item, props.names, now, m);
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
        <ListActionRow label={m(AVALON_FILES.allInFiles)} onPress={openFolder} />
      )}
    </>
  );
  if (props.fold)
    return (
      <AvalonFoldSection
        title={m(AVALON_FILES.title)}
        summary={AVALON_CLIENT_PAGE.filesSummary(
          items.length,
          avalonClientNewestFile(
            items.map((item) => ({ title: item.name, updatedAt: item.changedAt })),
            now,
          ),
        )}
      >
        {contents}
      </AvalonFoldSection>
    );
  return (
    <ListSection
      title={
        items.length === 0 ? m(AVALON_FILES.title) : `${m(AVALON_FILES.title)} · ${items.length}`
      }
      {...(items.length === 0 ? { footer: m(AVALON_FILES.filedUnderEmpty) } : {})}
    >
      {contents}
    </ListSection>
  );
}
