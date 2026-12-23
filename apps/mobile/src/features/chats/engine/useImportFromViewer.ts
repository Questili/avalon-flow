import { useNavigation, useNavigationState } from "@react-navigation/native";
import { KIN_IMPORT_FILE, kinImportFileName } from "@t3tools/client-runtime/kin/engine/importFile";
import { EnvironmentId } from "@t3tools/contracts";
import { useMessages } from "gt-react-native";

import type { AppBarMenuItem } from "../../../components/ui/AppBar";
import { useEngineMayImport } from "./importCalls";

/** What the open file's menu adds for a file sent in a chat: importing its rows. */
export function useImportFromViewer(
  params: Parameters<typeof kinImportFileName>[0] & {
    readonly attachmentId: string;
    readonly environmentId?: string;
    readonly draftKey?: string;
  },
): ReadonlyArray<AppBarMenuItem> {
  const m = useMessages();
  const navigation = useNavigation();
  const orgId = useNavigationState((state) => {
    const chat = state?.routes[state.index - 1];
    return chat?.name === "KinChat" ? (chat.params as { readonly orgId: string }).orgId : null;
  });
  const environmentId = params.environmentId ?? "";
  const mayImport = useEngineMayImport(EnvironmentId.make(environmentId || "none"));
  const name = kinImportFileName(params);
  if (orgId === null || params.draftKey !== undefined || !mayImport || name === null) return [];
  return [
    {
      id: "kin-import",
      title: m(KIN_IMPORT_FILE.action),
      icon: "tray.and.arrow.down",
      onPress: () =>
        navigation.navigate("KinEngineImportTo", {
          environmentId,
          orgId,
          name,
          file: { from: "chat", id: params.attachmentId, type: params.mimeType },
        }),
    },
  ];
}
