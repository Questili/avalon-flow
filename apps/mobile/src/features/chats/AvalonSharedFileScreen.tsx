import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_IMPORT_FILE,
  avalonImportFileName,
} from "@t3tools/client-runtime/avalon/engine/importFile";
import { AVALON_FILE_SEND } from "@t3tools/client-runtime/avalon/avalonFileSend";
import { AVALON_FILES } from "@t3tools/client-runtime/avalon/avalonFiles";
import { EnvironmentId, AvalonOrgId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { useMessages } from "gt-react-native";
import { useState } from "react";

import { AppText as Text } from "../../components/ui/AppText";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import {
  AvalonSendToChatSheet,
  useAvalonFileSendMaxBytes,
} from "./components/AvalonSendToChatSheet";
import { AvalonWorkFrame } from "./components/AvalonWorkPieces";
import { useEngineMayImport } from "./engine/importCalls";
import { AVALON_SHARED_FILE } from "./state/avalonSharedFile";
import { useAvalonSharedFileHold } from "./state/avalonSharedFileCopy";
import { avalonClient } from "./state/avalonClient";
import { avalonDraftKey } from "./state/avalonDraftKey";
import { avalonDeviceAttachmentSteps } from "./state/avalonDeviceAttachmentSteps";
import { avalonSharedFileLanding } from "./state/avalonSharedFile";
import { avalonStageLocalFile } from "./state/avalonStageInBox";
import { avalonFiles, useAvalonFilesChanges } from "./state/useAvalonFiles";

export type AvalonSharedFileParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly file: string;
  readonly fileName: string;
  readonly fileType: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);

/**
 * A file another app shared into Avalon: save it to Files, send it to a chat, or open it on the
 * import screen that reads its type. The system's copy goes once it is left without being handed on.
 */
export function AvalonSharedFileScreen({ route }: StaticScreenProps<AvalonSharedFileParams>) {
  const navigation = useNavigation();
  const m = useMessages();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  const { file, fileName, fileType } = route.params;
  const handedOn = useAvalonSharedFileHold(file);
  const close = () => navigation.goBack();
  if (environmentId === null || orgId === null)
    return (
      <AvalonWorkFrame title={m(AVALON_SHARED_FILE.title)} form onClose={close}>
        <EmptyState
          variant="plain"
          title={m(AVALON_FILES.viewerGone.title)}
          detail={m(AVALON_FILES.viewerGone.detail)}
        />
      </AvalonWorkFrame>
    );
  const handOn = (screen: "AvalonFileMove" | "AvalonBillsAdd", params: object) => {
    handedOn();
    navigation.dispatch(StackActions.replace(screen, params));
  };
  return (
    <AvalonSharedFileOffers
      environmentId={environmentId}
      orgId={orgId}
      shared={{ uri: file, name: fileName, mimeType: fileType }}
      onClose={close}
      onHandOn={handOn}
    />
  );
}

function AvalonSharedFileOffers(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly shared: { readonly uri: string; readonly name: string; readonly mimeType: string };
  readonly onClose: () => void;
  readonly onHandOn: (screen: "AvalonFileMove" | "AvalonBillsAdd", params: object) => void;
}) {
  const navigation = useNavigation();
  const m = useMessages();
  const { environmentId, orgId, shared } = props;
  const target = { environmentId, orgId };
  const canPost = useAtomValue(avalonClient.send.permissionAtom(environmentId));
  const { canChange } = useAvalonFilesChanges(target, m);
  // Saving starts where a file with no other home is filed: Unfiled, else the top.
  const top = useAtomValue(avalonFiles.list({ environmentId, input: { orgId } }));
  const unfiled = AsyncResult.isSuccess(top)
    ? top.value.items.find((item) => item.role === "unfiled")
    : undefined;
  const [sending, setSending] = useState(false);
  const rows = avalonImportFileName(shared);
  const canImport = useEngineMayImport(environmentId);
  const offers = avalonSharedFileLanding(shared)?.offers ?? [];
  const base = { environmentId: String(environmentId), orgId: String(orgId) };
  const sharedParams = { file: shared.uri, fileName: shared.name, fileType: shared.mimeType };
  const failed = m(AVALON_FILES.uploadFailed);
  const maxBytes = useAvalonFileSendMaxBytes(environmentId);

  return (
    <AvalonWorkFrame title={m(AVALON_SHARED_FILE.title)} form onClose={props.onClose}>
      <Text textRole="body" numberOfLines={2} ellipsizeMode="middle" className="px-1">
        {shared.name}
      </Text>
      <ListSection>
        {offers.includes("files") && canChange ? (
          <ListRow
            icon="folder"
            label={m(AVALON_SHARED_FILE.save)}
            onPress={() =>
              props.onHandOn("AvalonFileMove", {
                ...base,
                mode: "save",
                id: "",
                name: shared.name,
                parent: unfiled?.id ?? "",
                file: shared.uri,
                fileType: shared.mimeType,
              })
            }
          />
        ) : null}
        {offers.includes("chat") && canPost ? (
          <ListRow
            icon="bubble.left"
            label={m(AVALON_FILE_SEND.title)}
            onPress={() => setSending(true)}
          />
        ) : null}
        {rows === null || !canImport ? null : (
          <ListRow
            icon="tray.and.arrow.down"
            label={m(AVALON_IMPORT_FILE.action)}
            onPress={() =>
              // This screen stays under the import and holds the system's copy for it.
              navigation.navigate("AvalonEngineImportTo", {
                ...base,
                name: rows,
                file: { from: "phone", uri: shared.uri },
              })
            }
          />
        )}
        {offers.includes("AvalonBillsAdd") ? (
          <ListRow
            icon="doc.text"
            label={m(AVALON_SHARED_FILE.scanBills)}
            onPress={() => props.onHandOn("AvalonBillsAdd", { ...base, ...sharedParams })}
          />
        ) : null}
      </ListSection>
      {sending ? (
        <AvalonSendToChatSheet
          environmentId={environmentId}
          orgId={orgId}
          subject={shared.name}
          onClose={() => setSending(false)}
          // A full box is said on the sheet, which stays: nothing left, so the system's copy stays.
          send={(chat) =>
            avalonStageLocalFile(
              {
                file: { ...shared, sizeBytes: null },
                maxBytes,
                failed,
                resolve: m,
                draftKey: avalonDraftKey(environmentId, orgId, chat.chatId),
                full: m(AVALON_FILE_SEND.full),
              },
              avalonDeviceAttachmentSteps,
            )
          }
          // The landing gives way to the chat; leaving it lets the system's copy go.
          onSent={(chatId) =>
            navigation.dispatch(StackActions.replace("AvalonChat", { ...base, chatId }))
          }
        />
      ) : null}
    </AvalonWorkFrame>
  );
}
