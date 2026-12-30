import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_IMPORT_FILE,
  avalonImportFileName,
} from "@t3tools/client-runtime/avalon/engine/importFile";
import { AVALON_READ_COPY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_FILE_SEND } from "@t3tools/client-runtime/avalon/avalonFileSend";
import { AVALON_FILES } from "@t3tools/client-runtime/avalon/avalonFiles";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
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
import { AvalonLoadFailedRow } from "./components/AvalonLoadFailed";
import { AvalonGateView, AvalonWorkFrame } from "./components/AvalonWorkPieces";
import { useEngineMayImport } from "./engine/importCalls";
import {
  AVALON_SHARED_FILE,
  avalonSharedOffers,
  type AvalonSharedBatch,
} from "./state/avalonSharedFile";
import { useAvalonSharedFileExit } from "./state/avalonSharedFileCopy";
import { targetOf } from "./components/AvalonFormShell";
import { avalonClient } from "./state/avalonClient";
import { useAvalonGate } from "./state/useAvalonHost";
import { avalonDraftKey } from "./state/avalonDraftKey";
import { avalonSharedFileDraft } from "./state/avalonStageInBox";
import { avalonDeviceAttachmentSteps } from "./state/avalonDeviceAttachmentSteps";
import { AVALON_BILL_SCAN, avalonSharedScan } from "./state/avalonBillScan";
import { useAvalonBillScan } from "./state/useAvalonBillScan";
import { Notice } from "../../components/ui/Notice";
import { avalonFiles, useAvalonFilesChanges } from "./state/useAvalonFiles";

export type AvalonSharedFileParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly batch: AvalonSharedBatch;
};

export function AvalonSharedFileScreen({ route }: StaticScreenProps<AvalonSharedFileParams>) {
  const navigation = useNavigation();
  const m = useMessages();
  const target = targetOf(route.params);
  const close = () => navigation.goBack();
  if (target === null)
    return (
      <AvalonWorkFrame title={m(AVALON_SHARED_FILE.title)} form onClose={close}>
        <EmptyState
          variant="plain"
          title={m(AVALON_FILES.viewerGone.title)}
          detail={m(AVALON_FILES.viewerGone.detail)}
        />
      </AvalonWorkFrame>
    );
  return <AvalonSharedFileOffers {...target} batch={route.params.batch} />;
}

export function AvalonSharedFileOffers(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly batch: AvalonSharedBatch;
  readonly problem?: string | undefined;
}) {
  const navigation = useNavigation();
  const m = useMessages();
  const { environmentId, orgId, batch } = props;
  const { files } = batch;
  const exit = useAvalonSharedFileExit(batch);
  const target = { environmentId, orgId };
  const { canChange } = useAvalonFilesChanges(target, m);
  const postGate = useAvalonGate(
    avalonClient.send.permissionStateAtom(environmentId),
    environmentId,
  );
  // Saving starts where a file with no other home is filed: Unfiled, else the top.
  const top = useAtomValue(avalonFiles.list({ environmentId, input: { orgId } }));
  const unfiled = AsyncResult.isSuccess(top)
    ? top.value.items.find((item) => item.role === "unfiled")
    : undefined;
  const [sending, setSending] = useState(false);
  const [shared] = files;
  const rows = files.length === 1 && shared ? avalonImportFileName(shared) : null;
  const canImport = useEngineMayImport(environmentId);
  const scan = useAvalonBillScan(target);
  const offers = avalonSharedOffers(files, {
    save: canChange,
    post: postGate === null,
    scan: scan._tag === "ready",
  });
  const nowhere = offers.length === 0 && (!canImport || rows === null);
  // A photo or PDF would be offered Scan bills: say what is in the way instead of leaving it out.
  const bills = avalonSharedScan(files, scan);
  const why =
    bills?._tag === "refused" || bills?._tag === "offline" || bills?._tag === "none"
      ? m(AVALON_BILL_SCAN[bills._tag])
      : null;
  const base = { environmentId: String(environmentId), orgId: String(orgId) };
  const handOn = (screen: "AvalonFileMove" | "AvalonBillsAdd", params: object) => {
    exit.forward();
    navigation.dispatch(StackActions.replace(screen, { ...base, batch, ...params }));
  };
  const subject = files.map((file) => file.name).join(", ");
  const maxBytes = useAvalonFileSendMaxBytes(environmentId);

  return (
    <AvalonWorkFrame title={m(AVALON_SHARED_FILE.title)} form onClose={() => navigation.goBack()}>
      {props.problem === undefined ? null : <Notice message={props.problem} tone="danger" />}
      <Text textRole="body" className="px-1">
        {files.map((file) => file.name).join("\n")}
      </Text>
      {nowhere && !props.problem && postGate !== null ? (
        <AvalonGateView
          gate={postGate}
          label={m(AVALON_SHARED_FILE.title)}
          refused={{ title: m(AVALON_READ_COPY.refused), detail: m(AVALON_READ_COPY.refusedHelp) }}
        />
      ) : null}
      <ListSection {...(why === null ? {} : { footer: why })}>
        {offers.includes("files") ? (
          <ListRow
            icon="folder"
            label={m(AVALON_SHARED_FILE.save)}
            onPress={() =>
              handOn("AvalonFileMove", {
                mode: "save",
                id: "",
                name: subject,
                parent: unfiled?.id ?? "",
              })
            }
          />
        ) : null}
        {offers.includes("chat") ? (
          <ListRow
            icon="bubble.left"
            label={m(AVALON_FILE_SEND.title)}
            onPress={() => setSending(true)}
          />
        ) : null}
        {!shared || rows === null || !canImport ? null : (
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
            onPress={() => handOn("AvalonBillsAdd", {})}
          />
        ) : bills?._tag === "loading" ? (
          <ListRow
            icon="doc.text"
            label={m(AVALON_SHARED_FILE.scanBills)}
            detail={m(AVALON_READ_COPY.loading)}
            disabled
            onPress={() => {}}
          />
        ) : bills?._tag === "failed" ? (
          <AvalonLoadFailedRow
            title={m(AVALON_BILL_SCAN.failed)}
            cause={bills.cause}
            onRetry={bills.retry}
          />
        ) : null}
      </ListSection>
      {sending ? (
        <AvalonSendToChatSheet
          environmentId={environmentId}
          orgId={orgId}
          subject={subject}
          onClose={() => setSending(false)}
          send={async (chat, _confirmed, _cannotOpen, signal) => {
            const key = avalonDraftKey(environmentId, orgId, chat.chatId);
            const problem = await avalonSharedFileDraft(
              batch,
              key,
              maxBytes,
              m,
              avalonDeviceAttachmentSteps,
              { active: () => exit.active() && !signal.aborted },
            );
            return problem === null ? { _tag: "staged" } : { _tag: "refused", message: problem };
          }}
          onSent={(chatId) => {
            exit.saved();
            navigation.dispatch(StackActions.replace("AvalonChat", { ...base, chatId }));
          }}
        />
      ) : null}
    </AvalonWorkFrame>
  );
}
