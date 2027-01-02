import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import { useAtomValue } from "@effect/atom-react";
import {
  avalonExportFile,
  makeAvalonEngineTransferClient,
  type AvalonExportList,
} from "@t3tools/client-runtime/avalon/engine/transfer";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonListSend } from "@t3tools/client-runtime/avalon/avalonLists";
import { runAvalonCommand } from "@t3tools/client-runtime/avalon/avalonRunCommand";
import type { AvalonEngineCard } from "@t3tools/contracts/avalonEngine";
import type { AvalonEngineTransferExport } from "@t3tools/contracts/avalonEngineTransfer";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { getMessages, useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { Sheet } from "../../../components/ui/Sheet";
import { SheetScrollView } from "../../../components/ui/SheetScrollView";
import {
  nativeViewerErrorMessage,
  writeGeneratedAttachmentFile,
  type AttachmentPreviewFile,
} from "../../../lib/attachmentDownload";
import { avalonHookApp } from "../state/avalonHookApp";
import type { AvalonWorkTarget } from "../state/useAvalonWork";

const client = makeAvalonEngineTransferClient(avalonHookApp.runtime);
const SHEET_CONTENT = { paddingHorizontal: 16, paddingTop: 16, gap: 20 } as const;

/** This device may take records out of a Space. */
export const useEngineMayExport = (environmentId: EnvironmentId): boolean =>
  useAtomValue(client.exportCsv.permissionAtom(environmentId));

type State =
  | { readonly _tag: "loading" }
  | { readonly _tag: "failed"; readonly message: string }
  | {
      readonly _tag: "ready";
      readonly made: AvalonEngineTransferExport;
      readonly file: AttachmentPreviewFile;
    };

const said = async (cause: unknown) => nativeViewerErrorMessage(cause, await getMessages());
const share = (file: AttachmentPreviewFile) =>
  file.share(new AbortController().signal).then(() => null, said);

interface Props {
  readonly target: AvalonWorkTarget;
  readonly space: Pick<AvalonEngineCard, "space" | "name">;
  /** One list as it is on screen; without it, everything this person can open here. */
  readonly list: AvalonExportList | null;
  readonly onClose: () => void;
}

/** Makes a spreadsheet of a list or a whole Space and hands it to the phone's share sheet. */
export function EngineExportSheet(props: Props) {
  const [attempt, setAttempt] = useState(0);
  return <Body key={attempt} {...props} onRetry={() => setAttempt((count) => count + 1)} />;
}

function Body({ target, space, list, onClose, onRetry }: Props & { readonly onRetry: () => void }) {
  const gt = useGT();
  const m = useMessages();
  const [state, setState] = useState<State>({ _tag: "loading" });
  const [sharing, setSharing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const ask = useEffectEvent(() =>
    avalonListSend({
      online: () => avalonHookApp.avalonHostConnected(target.environmentId),
      send: () =>
        runAvalonCommand(avalonHookApp.registry, client.exportCsv, {
          environmentId: target.environmentId,
          input: {
            orgId: target.orgId,
            space: space.space,
            ...(list === null ? {} : { list: list.ask }),
          },
        }),
    }),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches the export from the host once and writes it to a file the share sheet can take
  useEffect(() => {
    let active = true;
    let written: AttachmentPreviewFile | null = null;
    const make = async () => {
      const answer = await ask();
      if (!active) return;
      if (!answer.ok) return setState({ _tag: "failed", message: answer.problem });
      const { bytes, mimeType, name } = avalonExportFile(answer.value);
      written = await writeGeneratedAttachmentFile({ bytes, attachment: { name, mimeType } });
      if (!active) return written.dispose();
      setState({ _tag: "ready", made: answer.value, file: written });
    };
    make().catch(async (cause: unknown) => {
      const message = await said(cause);
      if (active) setState({ _tag: "failed", message });
    });
    return () => {
      active = false;
      written?.dispose();
    };
  }, []);

  return (
    <Sheet title={gt`Export ${{ name: list?.label ?? space.name }}`} onClose={onClose}>
      <SheetScrollView contentContainerStyle={SHEET_CONTENT}>
        {state._tag === "loading" ? (
          <View className="flex-row items-center gap-3 py-4">
            <AppActivityIndicator />
            <Text textRole="body" className="min-w-0 shrink text-foreground-muted">
              {gt`Preparing…`}
            </Text>
          </View>
        ) : state._tag === "failed" ? (
          <View className="gap-4">
            <Notice tone="danger" message={state.message} />
            <Button fullWidth tone="secondary" label={m(AVALON_RETRY)} onPress={onRetry} />
          </View>
        ) : (
          <View className="gap-4">
            {problem === null ? null : <Notice tone="danger" message={problem} />}
            <ListSection>
              {state.made.files.map((file) => (
                <ListRowLayout
                  key={file.fileName}
                  icon="doc.text"
                  label={file.label}
                  description={file.rows === 1 ? gt`1 record` : gt`${{ count: file.rows }} records`}
                />
              ))}
              <ListActionRow
                icon="square.and.arrow.up"
                label={gt`Share or save`}
                loading={sharing}
                disabled={sharing}
                onPress={() => {
                  setSharing(true);
                  void share(state.file).then((wrong) => {
                    setProblem(wrong);
                    setSharing(false);
                  });
                }}
              />
            </ListSection>
            <Text textRole="footnote" className="px-2 text-foreground-muted">
              {list?.narrowed === true
                ? gt`Only the records your search and filters show.`
                : m(AVALON_ENGINE_PAGE_COPY.exportOnlyOpen)}
            </Text>
          </View>
        )}
      </SheetScrollView>
    </Sheet>
  );
}
