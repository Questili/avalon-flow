import type { AvalonEngineAnswer } from "@t3tools/client-runtime/avalon/engine/act";
import { AVALON_ENGINE_COPY } from "@t3tools/client-runtime/avalon/engine/copy";
import { AVALON_ENGINE_FILES } from "@t3tools/client-runtime/avalon/engine/files";
import {
  avalonFormCommand,
  avalonFormParts,
  avalonFormSave,
  avalonFormStart,
  avalonRefusal,
  avalonSameChoices,
  type AvalonEngineDraft,
  type AvalonRefusal,
} from "@t3tools/client-runtime/avalon/engine/forms";
import type { AvalonCellPart } from "@t3tools/client-runtime/avalon/engine/lookTypes";
import {
  avalonPickAdded,
  avalonPickAddForm,
  type AvalonPickAdd,
} from "@t3tools/client-runtime/avalon/engine/picks";
import type {
  AvalonEngineActResult,
  AvalonEngineCommand,
  AvalonEngineDoable,
  AvalonEngineFormField,
  AvalonEngineRow,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { ChevronRightIcon, PlusIcon } from "lucide-react";
import { useRef, useState } from "react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import { AvalonSettingsFormDialog } from "../settings/AvalonSettingsControls";
import { SPACE_HAIRLINE, SPACE_ROW_STATES, SpaceSurface } from "../space/surfaces";
import { engineFileStray, useEngineUploading } from "./EngineFiles";
import { EngineField } from "./EngineForm";
import type { EngineHost } from "./engineHost";
import { useAvalonEngineUnseen } from "./avalonEngineHooks";

/** What an amount is counted in stands right after the first amount, not at the form's end. */
const besideAmount = (fields: AvalonEngineDoable["asks"]): AvalonEngineDoable["asks"] => {
  const currency = fields.find((one) => one.name === "currency" && one.type._tag === "choice");
  const rest = fields.filter((one) => one !== currency);
  const at = rest.findIndex((one) => one.type._tag === "money");
  return currency === undefined || at < 0 ? fields : rest.toSpliced(at + 1, 0, currency);
};

type Same = Extract<AvalonEngineActResult, { readonly _tag: "same" }>;
interface Adding {
  readonly field: AvalonEngineFormField;
  readonly add: AvalonPickAdd;
  readonly can: AvalonEngineDoable;
}

/** What one act asks for. A field that links to another record can add one, in a form over this one. */
export function EngineFormDialog(props: {
  readonly can: AvalonEngineDoable;
  readonly row: AvalonEngineRow | undefined;
  readonly host: EngineHost;
  readonly space: string;
  /** The record whose page this was opened from. */
  readonly about: AvalonEngineRow | undefined;
  readonly currency: string | undefined;
  /** Said under the title, when the act and its record don't say enough. */
  readonly description?: string | undefined;
  /** It was opened to choose a record, so one that is already here is chosen, not opened. */
  readonly onChoose?: ((row: AvalonEngineRow) => void) | undefined;
  readonly onDone: (
    answer: AvalonEngineAnswer,
    commands: ReadonlyArray<AvalonEngineCommand>,
  ) => void;
  readonly onClose: () => void;
}) {
  const { can, row, host, onChoose } = props;
  const gt = useGT();
  const m = useMessages();
  const start = avalonFormStart(can, row);
  const [typed, setTyped] = useState<AvalonEngineDraft>({});
  const draft = { ...start, ...typed };
  const parts = avalonFormParts(can, start, props.about, draft);
  const isBlank = (field: AvalonEngineDoable["asks"][number]) => start[field.name] === "";
  // What still has to be said, else the first thing there is to type over.
  const begin =
    parts.first.find((field) => field.need && isBlank(field)) ??
    parts.first.find(
      (field, at) =>
        (at === 0 && isBlank(field)) || ["text", "number", "money"].includes(field.type._tag),
    );
  const [more, setMore] = useState(false);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<AvalonEngineAnswer | null>(null);
  const [sent, setSent] = useState<ReadonlyArray<AvalonEngineCommand>>([]);
  const [adding, setAdding] = useState<Adding | null>(null);
  const { uploading, onUploading } = useEngineUploading();
  const body = useRef<HTMLDivElement>(null);
  const made = avalonFormCommand(can, draft, row, { currency: props.currency, m });
  const unseen = useAvalonEngineUnseen(host.target, can, draft, row?.id);
  const problems = tried && !made.ok ? made.problems : {};
  const shown = besideAmount(more ? [...parts.first, ...parts.later] : parts.first);
  const fileFields = shown.filter((one) => one.type._tag === "file");
  const refusal =
    answer?._tag === "refused" ? avalonRefusal(answer, can, m, props.about?.id) : null;
  const same = answer?._tag === "same" ? answer : null;
  /** The field it is about says it, so nothing more has to. */
  const named = refusal !== null && refusal.fix.length === 0 ? refusal.field : null;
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
  const send = async (commands: ReadonlyArray<AvalonEngineCommand>) => {
    setBusy(true);
    setSent(commands);
    const next = await host.act(commands, made.ok ? made.uploads : []);
    setBusy(false);
    if (next._tag === "done") {
      props.onDone(next, commands);
      return props.onClose();
    }
    setAnswer(next);
    const field = next._tag === "refused" ? avalonRefusal(next, can, m).field : null;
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
    void send(same === null ? [made.command] : avalonSameChoices(same, sent, m).both);
  };
  const amountCurrency = (field: AvalonEngineDoable["asks"][number]) => {
    const start = field.start ?? null;
    if (start !== null && typeof start === "object" && start._tag === "money")
      return start.amounts[0]?.currency ?? props.currency;
    return typeof draft.currency === "string" && draft.currency !== ""
      ? draft.currency
      : props.currency;
  };
  const open = (to: AvalonEngineRow) => {
    props.onClose();
    host.open(to);
  };
  const put = (name: string, next: AvalonEngineDraft[string]) => {
    setTyped((held) => ({ ...held, [name]: next }));
    if (answer !== null) setAnswer(null);
  };
  const link = ({ field }: Adding, made: AvalonCellPart) => {
    const held = draft[field.name];
    const many = "many" in field.type && field.type.many && typeof held === "object";
    put(field.name, many ? [...held.filter((one) => one.id !== made.id), made] : [made]);
    setAdding(null);
  };
  return (
    <AvalonSettingsFormDialog
      title={can.label}
      description={
        !can.confirm
          ? (props.description ?? row?.title ?? (parts.settled ? props.about?.title : undefined))
          : row === undefined
            ? gt`This can't be undone.`
            : gt`${row.title}. This can't be undone.`
      }
      submitLabel={
        same === null ? avalonFormSave(can, m) : avalonSameChoices(same, sent, m).bothLabel
      }
      busy={busy}
      notReady={
        !host.online
          ? gt`Needs a connection.`
          : !host.may
            ? gt`You can't change this from this device.`
            : uploading
              ? m(AVALON_ENGINE_FILES.waits)
              : null
      }
      problem={answer?._tag === "unsent" ? answer.say : null}
      typed={Object.keys(typed).length > 0}
      onSubmit={submit}
      onClose={props.onClose}
      over={
        adding === null ? null : (
          <EngineFormDialog
            can={adding.can}
            row={undefined}
            host={host}
            space={props.space}
            about={undefined}
            currency={host.currency}
            onChoose={(one) => link(adding, { id: one.id, text: one.title })}
            onDone={(done, commands) => {
              const made =
                done._tag === "done" ? avalonPickAdded(adding.add, done, commands, m) : null;
              if (made !== null) link(adding, made);
            }}
            onClose={() => setAdding(null)}
          />
        )
      }
    >
      <div ref={body} className="flex flex-col gap-3 empty:hidden">
        {shown.map((field, at) => (
          <EngineField
            key={field.name}
            field={field}
            draft={draft[field.name]}
            problem={refusal?.field === field.name ? refusal.say : (problems[field.name] ?? null)}
            note={field.type._tag === "person" ? unseen(field.name, m) : null}
            currency={amountCurrency(field)}
            country={host.country}
            busy={busy}
            first={can.id === "add" && begin !== undefined ? field === begin : at === 0}
            stray={engineFileStray(fileFields.indexOf(field), fileFields.length)}
            onUploading={onUploading}
            people={host.people}
            target={host.target}
            space={props.space}
            saves={host.saves}
            onAdd={(add, words) => setAdding({ field, add, can: avalonPickAddForm(add, words) })}
            onChange={(next) => put(field.name, next)}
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
            {m(AVALON_ENGINE_COPY.moreDetails)}
          </Button>
        )}
      </div>
      {refusal === null || named !== null ? null : (
        // Opening one from here would throw away the form underneath.
        <Refusal answer={refusal} onOpen={onChoose === undefined ? open : undefined} />
      )}
      {same === null ? null : <LooksTheSame answer={same} onOpen={open} onChoose={onChoose} />}
    </AvalonSettingsFormDialog>
  );
}

/** Why it wasn't done, and the records that would let it through. */
export function Refusal(props: {
  readonly answer: AvalonRefusal;
  readonly onOpen: ((row: AvalonEngineRow) => void) | undefined;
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
  readonly onOpen: (row: AvalonEngineRow) => void;
  readonly onChoose: ((row: AvalonEngineRow) => void) | undefined;
}) {
  const gt = useGT();
  return (
    <div className="flex flex-col gap-3" data-engine-same>
      <Alert variant="info">
        <AlertDescription>
          {props.onChoose === undefined
            ? gt`This looks like one that's already here. If it's the same, open that one instead.`
            : gt`This looks like one that's already here. If it's the same, choose that one instead.`}
        </AlertDescription>
      </Alert>
      <FixRows
        label={gt`Already here`}
        rows={props.answer.like}
        onOpen={props.onChoose ?? props.onOpen}
      />
    </div>
  );
}

function FixRows(props: {
  readonly label: string;
  readonly rows: ReadonlyArray<AvalonEngineRow>;
  readonly onOpen: ((row: AvalonEngineRow) => void) | undefined;
}) {
  const { onOpen } = props;
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-xs font-medium text-muted-foreground">{props.label}</h3>
      <SpaceSurface className="overflow-hidden">
        <ul className={cn("flex flex-col divide-y", SPACE_HAIRLINE)}>
          {props.rows.map((row) => (
            <li key={row.id}>
              {onOpen === undefined ? (
                <p className="px-4 py-3 text-sm font-medium wrap-anywhere">{row.title}</p>
              ) : (
                <button
                  type="button"
                  className={cn(
                    "flex min-h-11 w-full items-center gap-3 px-4 py-2 text-start text-sm font-medium",
                    SPACE_ROW_STATES,
                  )}
                  onClick={() => onOpen(row)}
                >
                  <span className="line-clamp-2 min-w-0 flex-1">{row.title}</span>
                  <ChevronRightIcon
                    aria-hidden
                    className="size-4 shrink-0 text-muted-foreground/60 rtl:rotate-180"
                  />
                </button>
              )}
            </li>
          ))}
        </ul>
      </SpaceSurface>
    </section>
  );
}
