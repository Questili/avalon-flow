import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { avalonDocCanDelete } from "@t3tools/client-runtime/avalon/avalonDocs";
import { AVALON_FILES } from "@t3tools/client-runtime/avalon/avalonFiles";
import type { AvalonDocDetail } from "@t3tools/contracts/avalonDocs";
import type { AvalonFileItem } from "@t3tools/contracts/avalonFiles";
import { useMessages } from "gt-react-native";
import { useRef, useState } from "react";

import {
  avalonFiles,
  avalonFilesReportDone,
  useAvalonDocItem,
  useAvalonFilesChanges,
} from "./useAvalonFiles";
import { avalonHostConnected } from "./useAvalonHost";
import type { AvalonWorkTarget } from "./useAvalonWork";

/**
 * A doc copied or moved to Trash from its own page, as its row in Files does both. What was done
 * shows with its Undo in `AvalonFilesDoneToast`.
 */
export function useAvalonDocFile(
  target: AvalonWorkTarget,
  doc: AvalonDocDetail,
  onChanged: () => void,
) {
  const { environmentId, orgId } = target;
  const m = useMessages();
  const navigation = useNavigation();
  const changes = useAvalonFilesChanges(target, m);
  const canTrash = useAtomValue(avalonFiles.trash.permissionAtom(environmentId));
  const find = useAvalonDocItem(target);
  const working = useRef(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  /** One thing at a time: a second tap while Files looks the doc up does nothing. */
  const withItem = async (run: (item: AvalonFileItem) => Promise<void> | void) => {
    if (working.current) return;
    setProblem(null);
    if (!avalonHostConnected(environmentId)) return setProblem(m(AVALON_FILES.changeFailed));
    working.current = true;
    setBusy(true);
    const item = await find(doc);
    if (item === null) setProblem(m(AVALON_FILES.changeFailed));
    else await run(item);
    working.current = false;
    setBusy(false);
  };
  return {
    busy,
    problem,
    dismiss: () => setProblem(null),
    canCopy:
      changes.canLabel &&
      !doc.archived &&
      doc.character !== true &&
      doc.version.version === doc.latest.version,
    canTrash: avalonDocCanDelete(doc, canTrash),
    copy: () =>
      void withItem((item) =>
        navigation.navigate("AvalonFileMove", {
          environmentId: String(environmentId),
          orgId: String(orgId),
          mode: "copy",
          id: item.id,
          name: item.name,
          parent: item.parentId ?? "",
        }),
      ),
    trash: () =>
      void withItem(async (item) => {
        const refused = avalonFilesReportDone(target, await changes.trash([item.id]));
        setProblem(refused);
        if (refused === null) onChanged();
      }),
  };
}
