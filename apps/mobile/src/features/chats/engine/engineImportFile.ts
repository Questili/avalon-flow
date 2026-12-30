import { avalonImportTooBig } from "@t3tools/client-runtime/avalon/avalonImport";
import type { AvalonEngineTransferSource } from "@t3tools/contracts/avalonEngineTransfer";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { getMessages, msg } from "gt-react-native";
import { Platform } from "react-native";

import { removePickerCacheFiles } from "../../../lib/composerImages";
import { beginForegroundHandoff } from "../../../lib/foreground-handoff";
import { avalonHostBack } from "../state/useAvalonHost";

/** The kinds of file the host reads rows from. One without an ending is left for it to judge. */
const READS = /(?:\.(?:csv|tsv|txt|pdf|xlsx?)|^[^.]+)$/iu;
const NAME_MAX = 200;

export type EnginePickedFile =
  | { readonly _tag: "none" }
  | { readonly _tag: "problem"; readonly say: string }
  | { readonly _tag: "file"; readonly source: AvalonEngineTransferSource; readonly name: string };

/** One file from the phone's own file picker, held in memory only; the picker's copy is removed. */
export async function pickEngineImportFile(
  environmentId: EnvironmentId,
): Promise<EnginePickedFile> {
  const m = await getMessages();
  let uri: string | undefined;
  try {
    const { getDocumentAsync } = await import("expo-document-picker");
    const endHandoff = beginForegroundHandoff();
    const result = await getDocumentAsync({ copyToCacheDirectory: true, multiple: false }).finally(
      endHandoff,
    );
    const asset = result.canceled ? undefined : result.assets[0];
    if (asset === undefined) return { _tag: "none" };
    uri = asset.uri;
    const name = asset.name.trim() || "file.csv";
    if (!READS.test(name))
      return { _tag: "problem", say: m(msg`Choose an Excel, CSV or PDF file.`) };
    const { File } = await import("expo-file-system");
    const file = new File(asset.uri);
    const tooBig = avalonImportTooBig(asset.size ?? file.size ?? 0);
    if (tooBig !== null) return { _tag: "problem", say: tooBig };
    const data = await file.base64();
    // Android's picker is another app, and its system cuts our connection while that is in front.
    if (Platform.OS === "android") await avalonHostBack(environmentId);
    return { _tag: "file", name, source: { _tag: "file", name: name.slice(0, NAME_MAX), data } };
  } catch (cause) {
    console.warn("[avalon-import] could not read the picked file", cause);
    return { _tag: "problem", say: m(msg`Couldn't open that file. Choose it again.`) };
  } finally {
    if (uri !== undefined) await removePickerCacheFiles([uri]);
  }
}
