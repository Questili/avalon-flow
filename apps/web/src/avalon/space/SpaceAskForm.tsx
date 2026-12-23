import { useState, useRef } from "react";
import { useGT } from "gt-react";
import {
  spaceAddPlan,
  spaceAddValues,
  type SpaceAddPlan,
} from "@t3tools/client-runtime/avalon/avalonSpaceAdd";
import {
  spaceFileChanges,
  type SpaceFiles,
} from "@t3tools/client-runtime/avalon/avalonSpaceFields";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import { AVALON_CHECK_CONNECTION } from "@t3tools/client-runtime/avalon/avalonAnswers";
import type { AvalonSpaceActions, AvalonRecordKey } from "@t3tools/contracts";
import { Input } from "../../components/ui/input";
import { Button } from "../../components/ui/button";
import { PopoverTitle } from "../../components/ui/popover";
import { Textarea } from "../../components/ui/textarea";
import { randomUUID } from "../../lib/utils";
import { toastAvalonDone } from "../avalonUndoToast";
import { AvalonEntryPick } from "../AvalonWorkEntryEdit";
import { AvalonSettingsFormDialog } from "../settings/AvalonSettingsControls";
import { SpacePicker } from "./SpacePicker";
import type { Kit } from "./kit";

type Item = AvalonSpaceActions["items"][number];
export function AskForm(props: {
  readonly kit: Kit;
  readonly item: Item;
  readonly onAdded?: (key: AvalonRecordKey) => void;
  readonly onDone: () => void;
}) {
  const { kit, item } = props;
  const gt = useGT();
  const [picked, setPicked] = useState<SpaceFiles>({});
  const [busy, setBusy] = useState(false);
  const last = useRef<{ requestId: string; signature: string } | null>(null);
  const [answers, setAnswers] = useState<Readonly<Record<string, string>>>({});
  // Rechecked on every view: a field taken away while the form is open refuses the whole add.
  const plan = spaceAddPlan(kit.view, item);
  if (plan._tag === "refused")
    return <Refused kit={kit} item={item} why={plan.why} onDone={props.onDone} />;
  if (plan._tag !== "ask") return null;
  const files = Object.fromEntries(
    plan.ask.filter((q) => q.field.attachment).map((q) => [q.name, picked[q.name] ?? []]),
  );
  const values = spaceAddValues(item, plan.ask, answers, kit.currency, files);
  const attachments = spaceFileChanges(files);
  const answer = (name: string, value: string | null) =>
    setAnswers((held) => ({ ...held, [name]: value ?? "" }));
  const submit = () => {
    if (values === null || busy) return;
    setBusy(true);
    const signature = JSON.stringify([item.list, values, attachments]);
    if (last.current?.signature !== signature)
      last.current = { signature, requestId: randomUUID() };
    void kit.send
      .change({
        _tag: "add",
        list: item.list,
        values,
        ...attachments,
        clientRequestId: last.current.requestId,
      })
      .catch(() => null)
      .then((out) => {
        setBusy(false);
        if (!out) return toastAvalonDone("", kit.m(AVALON_CHECK_CONNECTION));
        if (out.ok || out.retry === false) last.current = null;
        if (!out.ok) {
          toastAvalonDone("", out.problem);
          return;
        }
        if (props.onAdded) props.onAdded(out.value.key);
        else props.onDone();
      });
  };
  const fields = (
    <>
      {plan.fixed.length > 0 ? (
        <dl className="flex flex-col gap-1 text-xs">
          {plan.fixed.map(({ field, value }) => (
            <div key={field.name} className="flex gap-2">
              <dt className="text-muted-foreground">{field.label}</dt>
              <dd className="min-w-0 truncate">{kit.text(field, value) ?? value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <div className="flex flex-col gap-3">
        {plan.ask.map((question, index) => {
          const value = answers[question.name] ?? "";
          const bad = value.trim() !== "" && !question.valid(value.trim());
          const { options } = question;
          if (question.kind === "link" || question.field.attachment)
            return (
              <div key={question.name} className="flex flex-col gap-1.5 text-sm">
                {question.label}
                <SpacePicker
                  kit={kit}
                  field={question.field}
                  held={picked[question.name] ?? []}
                  disabled={busy}
                  onChange={(next) => {
                    setPicked((prev) => ({ ...prev, [question.name]: next }));
                    if (!question.field.attachment) answer(question.name, next[0]?.id ?? null);
                  }}
                />
              </div>
            );
          if (options)
            return (
              <div
                key={question.name}
                className="flex flex-col items-start gap-1.5 text-xs font-medium text-muted-foreground"
              >
                {question.label}
                <AvalonEntryPick
                  label={question.label}
                  shown={options.find((option) => option.id === value)?.name ?? null}
                  current={value === "" ? null : value}
                  choices={options.map((option) => ({ value: option.id, label: option.name }))}
                  disabled={busy}
                  onPick={(next) => answer(question.name, next)}
                />
              </div>
            );
          const control = {
            name: question.name,
            value,
            autoFocus: index === 0,
            required: question.required,
            maxLength: question.max,
            disabled: busy,
            "aria-invalid": bad || undefined,
          };
          return (
            <label
              key={question.name}
              className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground"
            >
              {question.label}
              {question.multiline ? (
                <Textarea
                  {...control}
                  onChange={(event) => answer(question.name, event.target.value)}
                />
              ) : (
                <Input
                  {...control}
                  autoComplete="off"
                  type={question.kind === "date" ? "date" : "text"}
                  placeholder={question.kind === "money" ? kit.currency : undefined}
                  {...(question.kind === "number" ? { inputMode: "decimal" as const } : {})}
                  onChange={(event) => answer(question.name, event.target.value)}
                />
              )}
            </label>
          );
        })}
      </div>
    </>
  );
  if (props.onAdded)
    return (
      <AvalonSettingsFormDialog
        title={item.label}
        submitLabel={gt`Add`}
        busy={busy}
        notReady={values ? null : ""}
        typed={
          Object.values(answers).some(Boolean) ||
          Object.values(picked).some((one) => one.length > 0)
        }
        onSubmit={submit}
        onClose={props.onDone}
      >
        {fields}
      </AvalonSettingsFormDialog>
    );
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <PopoverTitle>{item.label}</PopoverTitle>
      {fields}
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost-muted" onClick={props.onDone}>
          {kit.m(AVALON_SPACE_COPY.cancel)}
        </Button>
        <Button type="submit" size="sm" disabled={busy || values === null}>
          {item.label}
        </Button>
      </div>
    </form>
  );
}

/** An action this space defines but can't run as defined: why, instead of a partial add. */
function Refused(props: {
  readonly kit: Kit;
  readonly item: Item;
  readonly why: Extract<SpaceAddPlan, { _tag: "refused" }>["why"];
  readonly onDone: () => void;
}) {
  const { kit } = props;
  return (
    <div className="flex flex-col gap-3">
      <PopoverTitle>{props.item.label}</PopoverTitle>
      <p className="text-sm text-muted-foreground">{kit.m(props.why)}</p>
      <div className="flex justify-end">
        <Button type="button" size="sm" variant="ghost-muted" onClick={props.onDone}>
          {kit.m(AVALON_SPACE_COPY.close)}
        </Button>
      </div>
    </div>
  );
}
