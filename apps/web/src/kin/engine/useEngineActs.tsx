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
  kinUndo,
  type KinEngineDraft,
  type KinRefusal,
} from "@t3tools/client-runtime/kin/engine/forms";
import type {
  KinAttachment,
  KinEngineActResult,
  KinEngineColumn,
  KinEngineCommand,
  KinEngineDoable,
  KinEnginePageView,
  KinEngineRow,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { ChevronRightIcon, PlusIcon } from "lucide-react";
import { useRef, useState } from "react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import { KinSettingsDialog, KinSettingsFormDialog } from "../settings/KinSettingsControls";
import { toastKinDone, toastKinUndo } from "../kinUndoToast";
import { SPACE_HAIRLINE, SPACE_ROW_STATES, SpaceSurface } from "../space/surfaces";
import { UNDO_FOR } from "../space/kit";
import { EngineField } from "./EngineForm";
import { engineFileStray, useEngineUploading } from "./EngineFiles";
import type { EngineHost } from "./engineHost";

/** What an amount is counted in stands right after the first amount, not at the form's end. */
const besideAmount = (fields: KinEngineDoable["asks"]): KinEngineDoable["asks"] => {
  const currency = fields.find((one) => one.name === "currency" && one.type._tag === "choice");
  const rest = fields.filter((one) => one !== currency);
  const at = rest.findIndex((one) => one.type._tag === "money");
  return currency === undefined || at < 0 ? fields : rest.toSpliced(at + 1, 0, currency);
};

type Same = Extract<KinEngineActResult, { readonly _tag: "same" }>;
interface Asking {
  readonly can: KinEngineDoable;
  readonly row: KinEngineRow | undefined;
}

/**
 * Everything a person does on a page goes through here: at once when nothing has to be asked, in a
 * form when it does. A refusal says why and shows the records that would fix it.
 */
export function useEngineActs(input: {
  readonly host: EngineHost;
  readonly space: string;
  readonly columns: (kind: string) => ReadonlyArray<KinEngineColumn>;
  readonly page: KinEnginePageView;
  /** The record this page is about, whose currency a new record's amounts are read in. */
  readonly about: KinEngineRow | undefined;
}) {
  const { host } = input;
  const gt = useGT();
  const m = useMessages();
  const [asking, setAsking] = useState<Asking | null>(null);
  const [refused, setRefused] = useState<{
    readonly title: string;
    readonly answer: KinRefusal;
  } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  /** Once it is saved, the keyboard goes back to the record it was on, wherever that is now. */
  const refocus = (id: string) =>
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body && document.activeElement !== null) return;
      document.querySelector<HTMLElement>(`[data-kin-row="${CSS.escape(id)}"]`)?.focus();
    });
  const { page } = input;
  /** Says what became of the record, with the way back where there is one. */
  const saved = (
    answer: KinEngineAnswer,
    commands: ReadonlyArray<KinEngineCommand>,
    row: KinEngineRow | undefined,
    ran?: KinEngineDoable,
  ) => {
    const [command, another] = commands;
    if (answer._tag !== "done" || row === undefined) return;
    if (command === undefined || another !== undefined) return;
    if (command.do !== "move" && command.do !== "edit") return;
    const can = [
      ...(ran === undefined ? [] : [ran]),
      ...(page.about?.can ?? []),
      ...page.blocks.flatMap((one) => (one._tag === "list" ? one.can : [])),
    ];
    const move =
      command.do === "move"
        ? can.find((one) => one.kind === row.kind && one.id === command.by)
        : undefined;
    // A record's own page keeps what it holds on its edit form, not in its row.
    const form =
      page.about?.row.id === row.id ? page.about.can.find((one) => one.id === "edit") : undefined;
    const undo = kinUndo({
      command,
      row,
      rev: answer.wrote.find((one) => one.id === row.id)?.rev,
      move,
      can,
      fields:
        form?.asks.map((one) => ({ ...one, start: one.start ?? null })) ??
        input.columns(row.kind).filter((one) => one.editable),
    });
    const stage = page.space.kinds
      .find((one) => one.kind === row.kind)
      ?.stages.find((one) => one.id === move?.to)?.label;
    toastKinUndo({
      title: stage === undefined ? gt`Saved` : `${stage}: ${row.title}`,
      timeout: UNDO_FOR,
      undone: gt`Put back`,
      undo:
        undo === null
          ? null
          : async () => {
              const back = await host.act(undo);
              return back._tag === "refused" || back._tag === "unsent" ? back.say : null;
            },
    });
  };
  const send = async (
    commands: ReadonlyArray<KinEngineCommand>,
    row: KinEngineRow,
    ran?: KinEngineDoable,
    uploads?: ReadonlyArray<KinAttachment>,
  ) => {
    setBusy(row.id);
    const answer = await host.act(commands, uploads);
    setBusy(null);
    saved(answer, commands, row, ran);
    if (answer._tag === "refused")
      setRefused({ title: row.title, answer: kinRefusal(answer, undefined, m) });
    if (answer._tag === "unsent") toastKinDone("", answer.say);
    refocus(row.id);
    return answer._tag === "done";
  };
  const run = (can: KinEngineDoable, row: KinEngineRow | undefined): Promise<boolean> => {
    if (can.id === "edit" && can.asks.length === 0 && row !== undefined) {
      const asks = input
        .columns(row.kind)
        .filter((one) => one.editable && !one.worked)
        .map((one) => ({ name: one.name, label: one.label, type: one.type, need: false }));
      setAsking({ can: { ...can, asks }, row });
      return Promise.resolve(true);
    }
    if (row !== undefined && !can.confirm && can.asks.length === 0 && can.id !== "add") {
      const made = kinFormCommand(can, {}, row);
      if (made.ok && made.command !== null) return send([made.command], row, can);
    }
    setAsking({ can, row });
    return Promise.resolve(true);
  };
  const dialog = (
    <>
      {asking === null ? null : (
        <EngineFormDialog
          key={`${asking.can.id}:${asking.row?.id ?? ""}`}
          asking={asking}
          host={host}
          space={input.space}
          about={input.about}
          currency={kinRowCurrency(asking.row ?? input.about) ?? host.currency}
          onDone={(answer, commands) => saved(answer, commands, asking.row, asking.can)}
          onClose={() => setAsking(null)}
        />
      )}
      {refused === null ? null : (
        <KinSettingsDialog title={refused.title} onClose={() => setRefused(null)}>
          <Refusal
            answer={refused.answer}
            onOpen={(row) => {
              setRefused(null);
              host.open(row);
            }}
          />
        </KinSettingsDialog>
      )}
    </>
  );
  return { run, send, busy, dialog };
}
export type EngineActs = ReturnType<typeof useEngineActs>;

function EngineFormDialog(props: {
  readonly asking: Asking;
  readonly host: EngineHost;
  readonly space: string;
  /** The record whose page this was opened from. */
  readonly about: KinEngineRow | undefined;
  readonly currency: string | undefined;
  readonly onDone: (answer: KinEngineAnswer, commands: ReadonlyArray<KinEngineCommand>) => void;
  readonly onClose: () => void;
}) {
  const { asking, host } = props;
  const { can, row } = asking;
  const gt = useGT();
  const m = useMessages();
  const start = kinFormStart(can, row);
  const parts = kinFormParts(can, start, props.about);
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
  const made = kinFormCommand(can, draft, row, { currency: props.currency, m });
  const problems = tried && !made.ok ? made.problems : {};
  const shown = besideAmount(more ? [...parts.first, ...parts.later] : parts.first);
  const fileFields = shown.filter((one) => one.type._tag === "file");
  const refusal = answer?._tag === "refused" ? kinRefusal(answer, can, m) : null;
  const same = answer?._tag === "same" ? answer : null;
  /** Opens "More details" first when that is where the field waits. */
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
    const next = await host.act(commands, made.ok ? made.uploads : []);
    setBusy(false);
    if (next._tag === "done") {
      props.onDone(next, commands);
      return props.onClose();
    }
    setAnswer(next);
    const field = next._tag === "refused" ? kinRefusal(next, can, m).field : null;
    // The control was off while it was sent; it takes the keyboard once it is back.
    if (field !== null) requestAnimationFrame(() => focus(field));
  };
  const submit = () => {
    setTried(true);
    if (!made.ok) {
      const wrong = can.asks.find((field) => made.problems[field.name] !== undefined);
      if (wrong !== undefined) focus(wrong.name);
      return;
    }
    if (made.command === null) return props.onClose();
    void send(same === null ? [made.command] : kinSameChoices(same, sent, m).both);
  };
  const amountCurrency = (field: KinEngineDoable["asks"][number]) => {
    const start = field.start ?? null;
    if (start !== null && typeof start === "object" && start._tag === "money")
      return start.amounts[0]?.currency ?? props.currency;
    return typeof draft.currency === "string" && draft.currency !== ""
      ? draft.currency
      : props.currency;
  };
  const open = (to: KinEngineRow) => {
    props.onClose();
    host.open(to);
  };
  return (
    <KinSettingsFormDialog
      title={can.label}
      description={
        !can.confirm
          ? (row?.title ?? (parts.settled ? props.about?.title : undefined))
          : row === undefined
            ? gt`This can't be undone.`
            : gt`${row.title}. This can't be undone.`
      }
      submitLabel={same === null ? kinFormSave(can, m) : kinSameChoices(same, sent, m).bothLabel}
      busy={busy}
      notReady={
        !host.online ? gt`Needs a connection.` : uploading ? m(KIN_ENGINE_FILES.waits) : null
      }
      problem={answer?._tag === "unsent" ? answer.say : null}
      typed={Object.keys(typed).length > 0}
      onSubmit={submit}
      onClose={props.onClose}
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
            first={can.id === "add" && blank !== undefined ? field === blank : at === 0}
            stray={engineFileStray(fileFields.indexOf(field), fileFields.length)}
            onUploading={onUploading}
            people={host.people}
            target={host.target}
            space={props.space}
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
      {refusal === null ? null : <Refusal answer={refusal} onOpen={open} />}
      {same === null ? null : <LooksTheSame answer={same} onOpen={open} />}
    </KinSettingsFormDialog>
  );
}

/** Why it wasn't done, and the records that would let it through. */
function Refusal(props: {
  readonly answer: KinRefusal;
  readonly onOpen: (row: KinEngineRow) => void;
}) {
  const gt = useGT();
  return (
    <div className="flex flex-col gap-3" data-engine-refusal>
      <Alert variant="warning">
        <AlertDescription>{props.answer.say}</AlertDescription>
      </Alert>
      {props.answer.fix.length === 0 ? null : (
        <FixRows
          label={gt`Change one of these first`}
          rows={props.answer.fix.map((one) => one.row)}
          onOpen={props.onOpen}
        />
      )}
    </div>
  );
}

function LooksTheSame(props: {
  readonly answer: Same;
  readonly onOpen: (row: KinEngineRow) => void;
}) {
  const gt = useGT();
  return (
    <div className="flex flex-col gap-3" data-engine-same>
      <Alert variant="info">
        <AlertDescription>
          {gt`This looks like one that's already here. If it's the same, open that one instead.`}
        </AlertDescription>
      </Alert>
      <FixRows label={gt`Already here`} rows={props.answer.like} onOpen={props.onOpen} />
    </div>
  );
}

function FixRows(props: {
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
