import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import {
  avalonCsvFile,
  avalonExportFile,
  type AvalonExportList,
  type AvalonSavedFile,
} from "@t3tools/client-runtime/avalon/engine/transfer";
import type { AvalonEngineCard } from "@t3tools/contracts/avalonEngine";
import type { AvalonEngineTransferExport } from "@t3tools/contracts/avalonEngineTransfer";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import { useGT, useMessages } from "gt-react";
import { DownloadIcon } from "lucide-react";
import { useState } from "react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Spinner } from "../../components/ui/spinner";
import { SpaceHeading, SpaceSurface } from "../space/surfaces";
import type { AvalonWorkTarget } from "../useAvalonWork";
import { useEngineExportCall, type EngineExportCall } from "./engineTransferCalls";

const LIST = "\u0000list";
const ALL = "\u0000all";

function download(file: AvalonSavedFile) {
  const url = URL.createObjectURL(
    new Blob([file.bytes as Uint8Array<ArrayBuffer>], { type: file.mimeType }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  scheduleAvalonBounded({ delayMs: 10_000, maxRuns: 1 }, () => URL.revokeObjectURL(url));
}

/** Takes out a list as it is on screen, one kind of record, or everything this person can open here. */
export function EngineExportPanel(props: {
  readonly target: AvalonWorkTarget;
  readonly space: AvalonEngineCard;
  readonly list?: AvalonExportList | undefined;
  readonly online: boolean;
  readonly call?: EngineExportCall | undefined;
  readonly onSave?: ((file: AvalonSavedFile) => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const live = useEngineExportCall(props.target);
  const call = props.call ?? live;
  const save = props.onSave ?? download;
  const { list, online, space } = props;
  const [what, setWhat] = useState(list === undefined ? ALL : LIST);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [made, setMade] = useState<AvalonEngineTransferExport | null>(null);

  const choices = [
    ...(list === undefined ? [] : [{ id: LIST, label: gt`${{ list: list.label }}, this list` }]),
    { id: ALL, label: gt`Everything in ${{ space: space.name }}` },
    ...(space.kinds.length < 2
      ? []
      : space.kinds.map((one) => ({ id: one.kind, label: gt`All ${{ kind: one.many }}` }))),
  ];
  const run = async () => {
    setBusy(true);
    setProblem(null);
    const answer = await call({
      orgId: props.target.orgId,
      space: space.space,
      ...(what === LIST && list !== undefined
        ? { list: list.ask }
        : what === ALL
          ? {}
          : { kind: what }),
    });
    setBusy(false);
    if (!answer.ok) return setProblem(answer.problem);
    setMade(answer.value);
    save(avalonExportFile(answer.value));
  };

  return (
    <div className="flex flex-col gap-5" data-engine-export>
      {online ? null : (
        <Alert variant="info">
          <AlertDescription>{gt`You're not connected to Avalon Flow. Exporting needs a connection.`}</AlertDescription>
        </Alert>
      )}
      {problem === null ? null : (
        <Alert variant="error" role="alert">
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      )}
      <SpaceSurface className="flex flex-col items-start gap-4 p-4">
        {choices.length < 2 ? null : (
          <div className="flex w-full flex-col gap-1.5">
            <label
              htmlFor="engine-export-what"
              className="text-xs font-medium text-muted-foreground"
            >
              {gt`What to export`}
            </label>
            <Select
              disabled={busy}
              value={what}
              onValueChange={(next) => {
                if (typeof next !== "string") return;
                setWhat(next);
                setMade(null);
                setProblem(null);
              }}
            >
              <SelectTrigger id="engine-export-what" size="sm" className="w-full sm:w-72">
                <SelectValue>{choices.find((one) => one.id === what)?.label}</SelectValue>
              </SelectTrigger>
              <SelectPopup alignItemWithTrigger={false}>
                {choices.map((one) => (
                  <SelectItem key={one.id} value={one.id}>
                    {one.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        )}
        <p className="text-sm text-muted-foreground">
          {what === LIST && list?.narrowed === true
            ? gt`Only the records your search and filters show, with the columns you see.`
            : what === ALL && space.kinds.length > 1
              ? m(AVALON_ENGINE_PAGE_COPY.exportZip)
              : m(AVALON_ENGINE_PAGE_COPY.exportSheet)}
        </p>
        <Button disabled={!online || busy} aria-busy={busy} onClick={() => void run()}>
          {busy ? <Spinner /> : <DownloadIcon />}
          {busy ? gt`Preparing…` : gt`Download`}
        </Button>
      </SpaceSurface>
      {made === null ? null : (
        <SpaceSurface className="flex flex-col gap-3 p-4" data-engine-export-done>
          <SpaceHeading title={gt`Downloaded`} />
          <ul className="flex flex-col divide-y divide-border/70">
            {made.files.map((file) => (
              <li
                key={file.fileName}
                className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-foreground">{file.label}</p>
                  <p className="text-xs text-muted-foreground">
                    {file.rows === 1 ? gt`1 record` : gt`${{ count: file.rows }} records`}
                  </p>
                </div>
                <Button
                  size="xs"
                  variant="outline"
                  aria-label={gt`Download ${{ name: file.label }} again`}
                  onClick={() => save(avalonCsvFile(file))}
                >
                  <DownloadIcon />
                  CSV
                </Button>
              </li>
            ))}
          </ul>
        </SpaceSurface>
      )}
    </div>
  );
}
