import type {
  KinEngineActResult,
  KinEngineColumn,
  KinEngineCommand,
  KinEngineDoable,
  KinEngineFormField,
  KinEngineListBlock,
  KinEngineRow,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { useRef, useState } from "react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { cn } from "../../lib/utils";
import { KinSettingsDialog, KinSettingsFormDialog } from "../settings/KinSettingsControls";
import { toastKinDone } from "../kinUndoToast";
import { SPACE_HAIRLINE, SPACE_ROW_STATES, SpaceSurface } from "../space/surfaces";
import type { DrawnKit } from "../space/listParts";
import { EngineField, linkOptions } from "./EngineForm";
import {
  askOf,
  BLANK,
  engineDraft,
  engineSent,
  type EngineDrafts,
  type EngineFieldProblem,
} from "./engineFields";
import type { EngineAnswer, EngineHost } from "./engineHost";

type Refused = Extract<KinEngineActResult, { readonly _tag: "refused" }>;
type Same = Extract<KinEngineActResult, { readonly _tag: "same" }>;
interface Asking {
  readonly can: KinEngineDoable;
  readonly row: KinEngineRow | null;
  readonly fields: ReadonlyArray<KinEngineFormField>;
}

const command = (
  asking: Pick<Asking, "can" | "row">,
  values: Extract<KinEngineCommand, { readonly do: "add" }>["with"],
  notSameAs: ReadonlyArray<string>,
): KinEngineCommand => {
  const { can, row } = asking;
  if (row === null || can.id === "add")
    return {
      do: "add",
      kind: can.kind,
      with: values,
      ...(notSameAs.length === 0 ? {} : { notSameAs }),
    };
  if (can.id === "edit") return { do: "edit", id: row.id, rev: row.rev, with: values };
  if (can.id === "reverse") return { do: "reverse", id: row.id };
  return {
    do: "move",
    id: row.id,
    rev: row.rev,
    by: can.id,
    ...(Object.keys(values).length === 0 ? {} : { with: values }),
  };
};

/**
 * Everything a person does on a page goes through here: at once when nothing has to be asked, in a
 * form when it does. A refusal says why and shows the records that would fix it.
 */
export function useEngineActs(input: {
  readonly host: EngineHost;
  readonly kit: DrawnKit;
  readonly lists: ReadonlyArray<KinEngineListBlock>;
  readonly columns: (kind: string) => ReadonlyArray<KinEngineColumn>;
}) {
  const { host } = input;
  const [asking, setAsking] = useState<Asking | null>(null);
  const [refused, setRefused] = useState<{ title: string; answer: Refused } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  /** Once it is saved, the keyboard goes back to the record it was on, wherever that is now. */
  const refocus = (id: string) =>
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body && document.activeElement !== null) return;
      document.querySelector<HTMLElement>(`[data-kin-row="${CSS.escape(id)}"]`)?.focus();
    });
  const send = async (commands: ReadonlyArray<KinEngineCommand>, row: KinEngineRow) => {
    setBusy(row.id);
    const answer = await host.act(commands);
    setBusy(null);
    if (answer._tag === "refused") setRefused({ title: row.title, answer });
    if (answer._tag === "failed") toastKinDone("", answer.say);
    refocus(row.id);
    return answer._tag === "done";
  };
  const run = (can: KinEngineDoable, row: KinEngineRow | null): Promise<boolean> => {
    const fields =
      can.id === "edit" && can.asks.length === 0 && row !== null
        ? input
            .columns(row.kind)
            .filter((one) => one.editable && !one.worked)
            .map((one) => askOf(one, row.cells[one.name]))
        : can.asks.map((one) =>
            row === null || one.start !== undefined || row.cells[one.name] === undefined || can.id === "add"
              ? one
              : { ...one, start: row.cells[one.name] ?? null },
          );
    if (row !== null && !can.confirm && fields.length === 0 && can.id !== "add")
      return send([command({ can, row }, {}, [])], row);
    setAsking({ can, row, fields });
    return Promise.resolve(true);
  };
  const edit = (row: KinEngineRow, values: Extract<KinEngineCommand, { do: "edit" }>["with"]) =>
    send([{ do: "edit", id: row.id, rev: row.rev, with: values }], row);
  const dialog = (
    <>
      {asking === null ? null : (
        <EngineFormDialog
          key={`${asking.can.id}:${asking.row?.id ?? ""}`}
          asking={asking}
          host={host}
          kit={input.kit}
          lists={input.lists}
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
  return { run, edit, busy, dialog };
}
export type EngineActs = ReturnType<typeof useEngineActs>;

function EngineFormDialog(props: {
  readonly asking: Asking;
  readonly host: EngineHost;
  readonly kit: DrawnKit;
  readonly lists: ReadonlyArray<KinEngineListBlock>;
  readonly onClose: () => void;
}) {
  const { asking, host, kit } = props;
  const { can, fields } = asking;
  const gt = useGT();
  const [typed, setTyped] = useState<EngineDrafts>({});
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<EngineAnswer | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const draftOf = (field: KinEngineFormField) => typed[field.name] ?? engineDraft(field.start);
  const problemOf = (field: KinEngineFormField): EngineFieldProblem | null => {
    const sent = engineSent(field, draftOf(field), host.currency);
    return "problem" in sent ? sent.problem : null;
  };
  const focus = (name: string) =>
    body.current
      ?.querySelector<HTMLElement>(`[data-engine-field="${CSS.escape(name)}"]`)
      ?.querySelector<HTMLElement>("input, textarea, button")
      ?.focus();
  const submit = async (notSameAs: ReadonlyArray<string> = []) => {
    setTried(true);
    const wrong = fields.find((field) => problemOf(field) !== null);
    if (wrong !== undefined) return focus(wrong.name);
    const values: Record<string, Extract<KinEngineCommand, { do: "add" }>["with"][string]> = {};
    for (const field of fields) {
      // An edit sends only what was changed, so two people's changes to different fields both keep.
      if (can.id === "edit" && typed[field.name] === undefined) continue;
      const sent = engineSent(field, draftOf(field), host.currency);
      if ("value" in sent && (sent.value !== null || can.id === "edit"))
        values[field.name] = sent.value;
    }
    setBusy(true);
    const next = await host.act([command(asking, values, notSameAs)]);
    setBusy(false);
    if (next._tag === "done") return props.onClose();
    setAnswer(next);
    if (next._tag === "refused" && next.field !== undefined) focus(next.field);
  };
  const open = (row: KinEngineRow) => {
    props.onClose();
    host.open(row);
  };
  const same = answer?._tag === "same" ? answer : null;
  return (
    <KinSettingsFormDialog
      title={can.label}
      description={
        can.confirm
          ? asking.row === null
            ? gt`This can't be undone.`
            : gt`${asking.row.title}. This can't be undone.`
          : asking.row?.title
      }
      submitLabel={same === null ? can.label : gt`Keep both`}
      busy={busy}
      notReady={host.online ? null : gt`Needs a connection.`}
      problem={answer?._tag === "failed" ? answer.say : null}
      typed={Object.keys(typed).length > 0}
      onSubmit={() => void submit(same?.like.map((row) => row.id))}
      onClose={props.onClose}
    >
      <div ref={body} className="flex flex-col gap-3 empty:hidden">
        {fields.map((field, at) => (
          <EngineField
            key={field.name}
            field={field}
            draft={draftOf(field) ?? BLANK}
            problem={
              answer?._tag === "refused" && answer.field === field.name && answer.fix.length === 0
                ? null
                : tried
                  ? problemOf(field)
                  : null
            }
            busy={busy}
            first={at === 0}
            kit={kit}
            options={
              field.type._tag === "person"
                ? host.people
                : field.type._tag === "link"
                  ? linkOptions(props.lists, field.type.kind)
                  : []
            }
            onChange={(draft) => {
              setTyped((held) => ({ ...held, [field.name]: draft }));
              if (answer !== null) setAnswer(null);
            }}
          />
        ))}
      </div>
      {answer?._tag === "refused" ? <Refusal answer={answer} onOpen={open} /> : null}
      {same === null ? null : <LooksTheSame answer={same} onOpen={open} />}
    </KinSettingsFormDialog>
  );
}

/** Why it wasn't done, and the records that would let it through. */
function Refusal(props: {
  readonly answer: Refused;
  readonly onOpen: (row: KinEngineRow) => void;
}) {
  const gt = useGT();
  return (
    <div className="flex flex-col gap-3" data-engine-refusal>
      <Alert variant="warning">
        <AlertDescription role="alert">{props.answer.say}</AlertDescription>
      </Alert>
      {props.answer.fix.length === 0 ? null : (
        <FixRows label={gt`Change one of these first`} rows={props.answer.fix} {...props} />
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
        <AlertDescription role="alert">
          {gt`This looks like one you already have. Open it if it's the same.`}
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
