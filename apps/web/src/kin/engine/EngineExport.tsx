import { createKinRpcCommand } from "@t3tools/client-runtime/kin/kinAccess";
import { kinFailure } from "@t3tools/client-runtime/kin/kinAnswers";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  KinEngineCard,
  KinEngineTransferExport,
  KinEngineTransferExportInput,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckIcon, DownloadIcon, FileSpreadsheetIcon } from "lucide-react";
import { useRef, useState } from "react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import {
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetPopup,
  SheetTitle,
} from "../../components/ui/sheet";
import { Spinner } from "../../components/ui/spinner";
import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { connectionAtomRuntime } from "../../connection/runtime";
import { useAtomCommand } from "../../state/use-atom-command";
import { SpaceHeading, SpaceNote, SpaceSurface } from "../space/surfaces";
import type { KinWorkTarget } from "../useKinWork";

const exportRpc = createKinRpcCommand(connectionAtomRuntime, {
  label: "kin:engine:transfer:export",
  tag: "kin.engine.transfer.export",
});

export type EngineExportRunner = (
  input: KinEngineTransferExportInput,
) => Promise<
  | { readonly ok: true; readonly value: KinEngineTransferExport }
  | { readonly ok: false; readonly problem: string }
>;

export type EngineExportListScope = NonNullable<KinEngineTransferExportInput["list"]> & {
  readonly label: string;
};

/** Downloads a CSV string (with UTF-8 BOM for spreadsheets) or base64 zip in the browser. */
export function triggerDownload(
  fileName: string,
  content: { readonly csv: string } | { readonly zipBase64: string },
) {
  const blob =
    "csv" in content
      ? new Blob([`\uFEFF${content.csv}`], { type: "text/csv;charset=utf-8" })
      : new Blob([Uint8Array.from(atob(content.zipBase64), (c) => c.charCodeAt(0))], {
          type: "application/zip",
        });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function useEngineExportRunner(target: KinWorkTarget): EngineExportRunner {
  const runExport = useAtomCommand(exportRpc, {
    label: "kin:engine:transfer:export",
    reportFailure: false,
  });
  return async (input) => {
    const result = await runExport({ environmentId: target.environmentId, input });
    if (result._tag === "Success") return { ok: true, value: result.value };
    return {
      ok: false,
      problem: kinFailure(squashAtomCommandFailure(result), "Couldn't export this.").text,
    };
  };
}

type ScopeMode = "list" | "space" | "kind";

/** Export any visible list, one kind, or a whole Space to CSV with spreadsheet formulas escaped. */
export function EngineExportPanel(props: {
  readonly target: KinWorkTarget;
  readonly space: KinEngineCard;
  readonly list?: EngineExportListScope | undefined;
  readonly online: boolean;
  readonly runner?: EngineExportRunner | undefined;
  readonly onDownload?:
    | ((
        fileName: string,
        content: { readonly csv: string } | { readonly zipBase64: string },
      ) => void)
    | undefined;
}) {
  const gt = useGT();
  const liveRunner = useEngineExportRunner(props.target);
  const runExport = props.runner ?? liveRunner;
  const download = props.onDownload ?? triggerDownload;

  const hasList = props.list !== undefined;
  const [mode, setMode] = useState<ScopeMode>(hasList ? "list" : "space");
  const [pickedKind, setPickedKind] = useState<string>(props.space.kinds[0]?.kind ?? "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [exported, setExported] = useState<KinEngineTransferExport | null>(null);

  const modes: ReadonlyArray<{ readonly id: ScopeMode; readonly label: string }> = [
    ...(hasList ? [{ id: "list" as const, label: gt`This list` }] : []),
    { id: "space", label: gt`Whole Space` },
    ...(props.space.kinds.length > 1 ? [{ id: "kind" as const, label: gt`One kind` }] : []),
  ];

  const handleExport = async () => {
    if (busy || !props.online) return;
    setBusy(true);
    setProblem(null);
    const input: KinEngineTransferExportInput = {
      orgId: props.target.orgId,
      space: props.space.space,
      ...(mode === "list" && props.list !== undefined
        ? {
            list: {
              screen: props.list.screen,
              block: props.list.block,
              ...(props.list.record === undefined ? {} : { record: props.list.record }),
              ...(props.list.search === undefined ? {} : { search: props.list.search }),
              ...(props.list.filters === undefined ? {} : { filters: props.list.filters }),
              ...(props.list.sort === undefined ? {} : { sort: props.list.sort }),
            },
          }
        : mode === "kind" && pickedKind !== ""
          ? { kind: pickedKind }
          : {}),
    };
    const outcome = await runExport(input);
    setBusy(false);
    if (!outcome.ok) {
      setProblem(outcome.problem);
      return;
    }
    setExported(outcome.value);
    if (outcome.value.zipBase64 !== undefined) {
      download(outcome.value.fileName, { zipBase64: outcome.value.zipBase64 });
    } else if (outcome.value.files[0] !== undefined) {
      download(outcome.value.files[0].fileName, { csv: outcome.value.files[0].csv });
    }
  };

  const totalRows = exported?.files.reduce((sum, file) => sum + file.rows, 0) ?? 0;

  return (
    <div className="flex flex-col gap-5" data-engine-export>
      {props.online ? null : (
        <Alert variant="info">
          <AlertDescription>{gt`You're offline. Exporting needs a connection.`}</AlertDescription>
        </Alert>
      )}
      {problem === null ? null : (
        <Alert variant="error" role="alert">
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      )}

      <SpaceSurface className="flex flex-col gap-4 p-4">
        <div className="flex flex-col gap-1">
          <SpaceHeading title={gt`What to export`} />
          <p className="text-sm text-muted-foreground">
            {gt`Includes only the records and fields you can see here. Spreadsheet formulas are escaped automatically.`}
          </p>
        </div>

        {modes.length > 1 ? (
          <ToggleGroup
            variant="segmented"
            aria-label={gt`Export scope`}
            value={[mode]}
            onValueChange={(values) => {
              const next = modes.find((one) => one.id === values[0])?.id;
              if (next !== undefined) {
                setMode(next);
                setExported(null);
                setProblem(null);
              }
            }}
          >
            {modes.map((one) => (
              <Toggle key={one.id} value={one.id}>
                {one.label}
              </Toggle>
            ))}
          </ToggleGroup>
        ) : null}

        {mode === "list" && props.list !== undefined ? (
          <p className="text-sm text-foreground">
            {gt`Current list: ${{ label: props.list.label }}`}
          </p>
        ) : null}

        {mode === "kind" ? (
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="engine-export-kind"
              className="text-xs font-medium text-muted-foreground"
            >
              {gt`Record kind`}
            </label>
            <Select
              value={pickedKind}
              onValueChange={(next) => {
                if (typeof next === "string") setPickedKind(next);
              }}
            >
              <SelectTrigger id="engine-export-kind" size="sm" className="w-full sm:w-64">
                <SelectValue>
                  {props.space.kinds.find((one) => one.kind === pickedKind)?.many ?? ""}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup alignItemWithTrigger={false}>
                {props.space.kinds.map((one) => (
                  <SelectItem key={one.kind} value={one.kind}>
                    {one.many}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        ) : null}

        {mode === "space" && props.space.kinds.length > 1 ? (
          <p className="text-xs text-muted-foreground">
            {gt`Downloads one ZIP containing a CSV file for each kind you can open (${{ count: props.space.kinds.length }} kinds).`}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            disabled={!props.online || busy || (mode === "kind" && pickedKind === "")}
            aria-busy={busy}
            onClick={() => void handleExport()}
          >
            {busy ? <Spinner /> : <DownloadIcon />}
            {busy
              ? gt`Preparing export…`
              : mode === "space" && props.space.kinds.length > 1
                ? gt`Download CSV files`
                : gt`Download CSV`}
          </Button>
        </div>
      </SpaceSurface>

      {exported === null ? null : (
        <SpaceSurface className="flex flex-col gap-3 p-4" data-engine-export-done>
          <SpaceHeading
            title={gt`Export ready`}
            aside={
              <Badge variant="success">
                <CheckIcon />
                {totalRows === 1 ? gt`1 row` : gt`${{ count: totalRows }} rows`}
              </Badge>
            }
          />
          {totalRows === 0 ? (
            <SpaceNote>{gt`No records matched. Downloaded headers only.`}</SpaceNote>
          ) : null}
          <ul className="flex flex-col divide-y divide-border/70">
            {exported.files.map((file) => (
              <li
                key={file.fileName}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <FileSpreadsheetIcon className="size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">{file.label}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {file.fileName} ·{" "}
                      {file.rows === 1 ? gt`1 row` : gt`${{ count: file.rows }} rows`}
                    </p>
                  </div>
                </div>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => download(file.fileName, { csv: file.csv })}
                >
                  <DownloadIcon />
                  {gt`CSV`}
                </Button>
              </li>
            ))}
          </ul>
          {exported.zipBase64 === undefined ? null : (
            <Button
              size="sm"
              variant="outline"
              className="self-start"
              onClick={() => download(exported.fileName, { zipBase64: exported.zipBase64! })}
            >
              <DownloadIcon />
              {gt`Download all as ZIP`}
            </Button>
          )}
        </SpaceSurface>
      )}
    </div>
  );
}

/** Button + slide-over sheet to export a Space or list to CSV. */
export function EngineExportSheet(props: {
  readonly target: KinWorkTarget;
  readonly space: KinEngineCard;
  readonly list?: EngineExportListScope | undefined;
  readonly online: boolean;
  readonly label?: string | undefined;
  readonly runner?: EngineExportRunner | undefined;
  readonly onDownload?:
    | ((
        fileName: string,
        content: { readonly csv: string } | { readonly zipBase64: string },
      ) => void)
    | undefined;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button
        ref={trigger}
        size="sm"
        variant="outline"
        disabled={!props.online}
        onClick={() => setOpen(true)}
        data-engine-export-trigger
      >
        <DownloadIcon />
        {props.label ?? gt`Export CSV`}
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetPopup side="right" finalFocus={trigger}>
          <SheetHeader>
            <SheetTitle className="me-8 wrap-anywhere">
              {gt`Export ${{ name: props.space.name }}`}
            </SheetTitle>
            <SheetDescription>{gt`Download what you can see as CSV.`}</SheetDescription>
          </SheetHeader>
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-6 pb-8">
            <EngineExportPanel
              target={props.target}
              space={props.space}
              list={props.list}
              online={props.online}
              runner={props.runner}
              onDownload={props.onDownload}
            />
          </div>
        </SheetPopup>
      </Sheet>
    </>
  );
}
