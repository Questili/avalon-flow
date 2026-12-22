import { useAtomValue } from "@effect/atom-react";
import { KIN_ENGINE_COPY } from "@t3tools/client-runtime/kin/engine/copy";
import type { KinEngineAnswer } from "@t3tools/client-runtime/kin/engine/act";
import { KIN_ENGINE_FILES } from "@t3tools/client-runtime/kin/engine/files";
import {
  kinFormCommand,
  kinFormParts,
  kinFormSave,
  kinFormStart,
  kinRefusal,
  kinRowCurrency,
  kinSameChoices,
  type KinEngineDraft,
} from "@t3tools/client-runtime/kin/engine/forms";
import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import type { KinEngineActResult, KinEngineCommand, KinEngineRow } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { ChevronRightIcon, PlusIcon } from "lucide-react";
import { useRef, useState } from "react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import { toastKinDone } from "../kinUndoToast";
import { KinSettingsFormDialog } from "../settings/KinSettingsControls";
import { SPACE_HAIRLINE, SPACE_ROW_STATES, SpaceSurface } from "../space/surfaces";
import { useNowMinuteMs } from "../useKinClock";
import { useKinHostAt } from "../useKinHost";
import { useKinHomeCurrency } from "../useKinMoney";
import { useKinWorkDirectory } from "../useKinWork";
import { LiveListRead, useKinEngineAct, type EngineHost } from "./engineHost";
import { engineFileStray, useEngineUploading } from "./EngineFiles";
import { EngineField } from "./EngineForm";
import {
  closeKinEngineQuickAdd,
  kinEngineQuickAddAtom,
  type KinEngineQuickAddRequest,
} from "./useEngineSearch";

type Same = Extract<KinEngineActResult, { readonly _tag: "same" }>;

/** Mounts the quick-add dialog when opened from the command palette anywhere in Avalon Flow. */
export function EngineQuickAddHost() {
  const request = useAtomValue(kinEngineQuickAddAtom);
  if (request === null) return null;
  return (
    <EngineQuickAddDialog
      key={`${request.option.space}:${request.option.kind}:${request.about?.id ?? ""}`}
      request={request}
    />
  );
}

function EngineQuickAddDialog(props: { readonly request: KinEngineQuickAddRequest }) {
  const { target, option, about } = props.request;
  const { doable: can, space } = option;
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const { names } = useKinWorkDirectory(target, true);
  const { may, act } = useKinEngineAct(target);
  const homeCurrency = useKinHomeCurrency(target);
  const online = kinHostLink(useKinHostAt(target.environmentId)) === "connected";
  const now = useNowMinuteMs();
  const host: EngineHost = {
    target,
    me: names.me ?? "",
    people: [...names.people].map(([id, name]) => ({ id, name })),
    zone: names.zone ?? undefined,
    now,
    currency: homeCurrency,
    online,
    may,
    ListRead: LiveListRead,
    act,
    saves: 0,
    open: (row) => {
      closeKinEngineQuickAdd();
      if (row !== null) {
        void navigate({
          to: "/kin/$environmentId/$orgId/engine/$space",
          params: { environmentId: target.environmentId, orgId: target.orgId, space },
          search: { record: row.id },
        });
      }
    },
  };
  const currency = kinRowCurrency(about) ?? homeCurrency;
  const start = kinFormStart(can, undefined);
  const parts = kinFormParts(can, start, about);
  const blank = parts.first.find((field) => start[field.name] === "");
  const [more, setMore] = useState(false);
  const [typed, setTyped] = useState<KinEngineDraft>({});
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<KinEngineAnswer | null>(null);
  const [sent, setSent] = useState<ReadonlyArray<KinEngineCommand>>([]);
  const { uploading, onUploading } = useEngineUploading();
  const body = useRef<HTMLDivElement>(null);
  const draft = { ...start, ...typed };
  const made = kinFormCommand(can, draft, undefined, { currency, m });
  const problems = tried && !made.ok ? made.problems : {};
  const shown = more ? [...parts.first, ...parts.later] : parts.first;
  const fileFields = shown.filter((one) => one.type._tag === "file");
  const refusal = answer?._tag === "refused" ? kinRefusal(answer, can, m) : null;
  const same: Same | null = answer?._tag === "same" ? answer : null;

  const focus = (name: string) => {
    if (parts.later.some((field) => field.name === name)) setMore(true);
    requestAnimationFrame(() =>
      body.current
        ?.querySelector<HTMLElement>(`[data-engine-field="${CSS.escape(name)}"]`)
        ?.querySelector<HTMLElement>("input, textarea, button")
        ?.focus(),
    );
  };
  const send = async (commands: ReadonlyArray<KinEngineCommand>) => {
    setBusy(true);
    setSent(commands);
    const next = await act(commands, made.ok ? made.uploads : []);
    setBusy(false);
    if (next._tag === "done") {
      toastKinDone(option.one, gt`Added.`);
      closeKinEngineQuickAdd();
      return;
    }
    setAnswer(next);
    const field = next._tag === "refused" ? kinRefusal(next, can, m).field : null;
    if (field !== null) requestAnimationFrame(() => focus(field));
  };
  const submit = () => {
    setTried(true);
    if (!made.ok) {
      const wrong = can.asks.find((field) => made.problems[field.name] !== undefined);
      if (wrong !== undefined) focus(wrong.name);
      return;
    }
    if (made.command === null) return closeKinEngineQuickAdd();
    void send(same === null ? [made.command] : kinSameChoices(same, sent, m).both);
  };
  const amountCurrency = (field: (typeof can.asks)[number]) => {
    const fieldStart = field.start ?? null;
    if (fieldStart !== null && typeof fieldStart === "object" && fieldStart._tag === "money")
      return fieldStart.amounts[0]?.currency ?? currency;
    return typeof draft.currency === "string" && draft.currency !== "" ? draft.currency : currency;
  };
  const openRow = (row: KinEngineRow) => host.open(row);

  return (
    <KinSettingsFormDialog
      title={can.label}
      description={
        option.prefilled.length > 0
          ? `${option.spaceName} · ${option.prefilled.join(", ")}`
          : option.spaceName
      }
      submitLabel={same === null ? kinFormSave(can, m) : kinSameChoices(same, sent, m).bothLabel}
      busy={busy}
      notReady={
        !online
          ? gt`Needs a connection.`
          : !may
            ? gt`You can't add this from this device.`
            : uploading
              ? m(KIN_ENGINE_FILES.waits)
              : null
      }
      problem={answer?._tag === "unsent" ? answer.say : null}
      typed={Object.keys(typed).length > 0}
      onSubmit={submit}
      onClose={closeKinEngineQuickAdd}
    >
      <div ref={body} className="flex flex-col gap-3 empty:hidden">
        {shown.map((field, at) => (
          <EngineField
            key={field.name}
            field={field}
            draft={draft[field.name]}
            problem={problems[field.name] ?? null}
            currency={amountCurrency(field)}
            busy={busy}
            first={blank !== undefined ? field === blank : at === 0}
            stray={engineFileStray(fileFields.indexOf(field), fileFields.length)}
            onUploading={onUploading}
            people={host.people}
            target={target}
            space={space}
            onChange={(next) => {
              setTyped((held) => ({ ...held, [field.name]: next }));
              if (answer !== null) setAnswer(null);
            }}
          />
        ))}
        {more || parts.later.length === 0 ? null : (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="self-start"
            disabled={busy}
            onClick={() => {
              const [next] = parts.later;
              if (next !== undefined) focus(next.name);
            }}
          >
            <PlusIcon />
            {m(KIN_ENGINE_COPY.moreDetails)}
          </Button>
        )}
      </div>
      {refusal === null ? null : (
        <div className="flex flex-col gap-3" data-engine-refusal>
          <Alert variant="warning">
            <AlertDescription>{refusal.say}</AlertDescription>
          </Alert>
          {refusal.fix.length === 0 ? null : (
            <RowsSection
              label={gt`Change one of these first`}
              rows={refusal.fix.map((one) => one.row)}
              onOpen={openRow}
            />
          )}
        </div>
      )}
      {same === null ? null : (
        <div className="flex flex-col gap-3" data-engine-same>
          <Alert variant="info">
            <AlertDescription>
              {gt`This looks like one that's already here. If it's the same, open that one instead.`}
            </AlertDescription>
          </Alert>
          <RowsSection label={gt`Already here`} rows={same.like} onOpen={openRow} />
        </div>
      )}
    </KinSettingsFormDialog>
  );
}

function RowsSection(props: {
  readonly label: string;
  readonly rows: ReadonlyArray<KinEngineRow>;
  readonly onOpen: (row: KinEngineRow) => void;
}) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-xs font-medium text-muted-foreground">{props.label}</h3>
      <SpaceSurface className="overflow-hidden">
        <ul className={cn("flex flex-col divide-y", SPACE_HAIRLINE)}>
          {props.rows.map((row) => (
            <li key={row.id}>
              <button
                type="button"
                className={cn(
                  "flex min-h-11 w-full items-center gap-3 px-4 py-2 text-start text-sm font-medium",
                  SPACE_ROW_STATES,
                )}
                onClick={() => props.onOpen(row)}
              >
                <span className="line-clamp-2 min-w-0 flex-1">{row.title}</span>
                <ChevronRightIcon
                  aria-hidden
                  className="size-4 shrink-0 text-muted-foreground/60 rtl:rotate-180"
                />
              </button>
            </li>
          ))}
        </ul>
      </SpaceSurface>
    </section>
  );
}
