import {
  AVALON_IMPORT_FILE,
  avalonImportPlaces,
} from "@t3tools/client-runtime/avalon/engine/importFile";
import { useAvalonImportFit } from "@t3tools/client-runtime/avalon/engine/importing";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import type { AvalonEngineCard } from "@t3tools/contracts/avalonEngine";
import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { ArrowLeftIcon, ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetPopup,
  SheetTitle,
} from "../../components/ui/sheet";
import { Spinner } from "../../components/ui/spinner";
import { AVALON_ENGINE_PATH } from "../avalonPlaceSearch";
import { useAvalonFormDiscard } from "../AvalonFormDiscard";
import { AvalonLoadFailed } from "../AvalonWorkParts";
import { useAvalonHostAt } from "../useAvalonHost";
import { EngineImportPanel } from "./EngineImport";
import { importCalls } from "./engineTransferCalls";
import {
  closeAvalonImportFile,
  avalonImportFileAtom,
  type AvalonImportFileRequest,
} from "./importFile";
import { avalonEngineHooks } from "./avalonEngineHooks";

/** Mounts the import of a spreadsheet opened from Files or a chat. */
export function EngineImportFileHost() {
  const request = useAtomValue(avalonImportFileAtom);
  return request === null ? null : <EngineImportFileSheet request={request} />;
}

/** Where a spreadsheet's rows go, then the import every Space has. */
function EngineImportFileSheet(props: { readonly request: AvalonImportFileRequest }) {
  const { file, target } = props.request;
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const online = avalonHostLink(useAvalonHostAt(target.environmentId)) === "connected";
  const spaces = avalonEngineHooks.useAvalonEngineSpaces(target);
  const [into, setInto] = useState<{
    readonly space: AvalonEngineCard;
    readonly kind: string;
  } | null>(null);
  const best = useAvalonImportFit({
    orgId: target.orgId,
    given: file,
    online,
    calls: importCalls(target.environmentId),
  });
  const places = spaces._tag === "ready" ? avalonImportPlaces(spaces.value.spaces) : null;
  const chosen = into?.space.kinds.find((one) => one.kind === into.kind)?.many;
  const [typed, setTyped] = useState(false);
  const discard = useAvalonFormDiscard(typed, () => setTyped(false), { staysOnPage: true });
  const open = (space: string) =>
    discard.askThen(() => {
      closeAvalonImportFile();
      void navigate({
        to: AVALON_ENGINE_PATH,
        params: { environmentId: target.environmentId, orgId: target.orgId, space },
      });
    });
  return (
    <Sheet
      open
      onOpenChange={(next) => {
        if (!next) discard.askThen(closeAvalonImportFile);
      }}
    >
      <SheetPopup side="right" className="sm:max-w-2xl">
        {discard.ask}
        <SheetHeader>
          <SheetTitle className="me-8 wrap-anywhere">
            {chosen === undefined
              ? m(AVALON_IMPORT_FILE.action)
              : gt`Import into ${{ name: chosen }}`}
          </SheetTitle>
          <SheetDescription className="wrap-anywhere">
            {into === null ? `${file.name} · ${m(AVALON_IMPORT_FILE.into)}` : file.name}
          </SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-6 pb-8">
          {into !== null ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => discard.askThen(() => setInto(null))}
                >
                  <ArrowLeftIcon className="rtl:rotate-180" />
                  {gt`Choose another place`}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => open(into.space.space)}>
                  {m(AVALON_IMPORT_FILE.open(into.space.name))}
                </Button>
              </div>
              <EngineImportPanel
                key={`${into.space.space}:${into.kind}`}
                target={target}
                space={into.space}
                kind={into.kind}
                given={file}
                online={online}
                onTyped={setTyped}
              />
            </>
          ) : spaces._tag === "failed" ? (
            <AvalonLoadFailed
              what={m(AVALON_IMPORT_FILE.loadFailed)}
              cause={spaces.cause}
              onRetry={spaces.refresh}
            />
          ) : places === null ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
              <Spinner />
              {m(AVALON_IMPORT_FILE.loading)}
            </div>
          ) : places.length === 0 ? (
            <p className="text-sm text-muted-foreground">{m(AVALON_IMPORT_FILE.none)}</p>
          ) : (
            <EngineImportPlaces
              places={places}
              best={best}
              onPick={(space, kind) => setInto({ space, kind })}
            />
          )}
        </div>
      </SheetPopup>
    </Sheet>
  );
}

type Places = ReturnType<typeof avalonImportPlaces>;

/** Every kind a file's rows could go to, the likeliest first. */
export function EngineImportPlaces(props: {
  readonly places: Places;
  /** Null while the host still looks at the file. */
  readonly best: ReadonlyArray<{ readonly space: string; readonly kind: string }> | null;
  readonly onPick: (space: AvalonEngineCard, kind: string) => void;
}) {
  const m = useMessages();
  const { best, onPick, places } = props;
  const likely = (best ?? []).flatMap((one) =>
    places.flatMap(({ kinds, space }) =>
      space.space === one.space
        ? kinds.flatMap((kind) => (kind.kind === one.kind ? [{ space, kind }] : []))
        : [],
    ),
  );
  return (
    <>
      <section className="flex flex-col gap-1" data-engine-import-best>
        <h3 className="px-2.5 text-xs font-medium text-muted-foreground">
          {m(AVALON_IMPORT_FILE.best)}
        </h3>
        {likely.length > 0 ? (
          <ul className="flex flex-col">
            {likely.map(({ kind, space }) => (
              <Place
                key={`${space.space}:${kind.kind}`}
                label={kind.many}
                detail={space.name}
                onPick={() => onPick(space, kind.kind)}
              />
            ))}
          </ul>
        ) : (
          <p
            className="flex min-h-9 items-center gap-2 px-2.5 text-sm text-muted-foreground pointer-coarse:min-h-11"
            role="status"
          >
            {best === null ? <Spinner /> : null}
            {m(best === null ? AVALON_IMPORT_FILE.looking : AVALON_IMPORT_FILE.unsure)}
          </p>
        )}
      </section>
      {places.map(({ kinds, space }) => (
        <section key={space.space} className="flex flex-col gap-1">
          <h3 className="px-2.5 text-xs font-medium text-muted-foreground">{space.name}</h3>
          <ul className="flex flex-col">
            {kinds.map((one) => (
              <Place key={one.kind} label={one.many} onPick={() => onPick(space, one.kind)} />
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

function Place(props: {
  readonly label: string;
  readonly detail?: string;
  readonly onPick: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={props.onPick}
        className="flex min-h-9 w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-start text-sm text-foreground outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset pointer-coarse:min-h-11"
      >
        <span className="min-w-0 flex-1 truncate">
          {props.label}
          {props.detail === undefined || props.detail === props.label ? null : (
            <span className="text-muted-foreground"> · {props.detail}</span>
          )}
        </span>
        <ChevronRightIcon className="size-4 text-muted-foreground rtl:rotate-180" />
      </button>
    </li>
  );
}
