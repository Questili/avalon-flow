import { useAtomValue } from "@effect/atom-react";
import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import {
  spaceAddPlan,
  spaceAddValues,
  type SpaceAddPlan,
} from "@t3tools/client-runtime/kin/kinSpaceAdd";
import { spaceEntryForm, spaceEntryOpens } from "@t3tools/client-runtime/kin/kinSpaceEntry";
import { kinSpaceRegisterId, type KinListId, type KinSpaceActions } from "@t3tools/contracts";
import { PlusIcon } from "lucide-react";
import { KIN_CHECK_CONNECTION } from "@t3tools/client-runtime/kin/kinAnswers";
import { useRef, useState } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../../components/ui/popover";
import { Textarea } from "../../components/ui/textarea";
import { randomUUID } from "../../lib/utils";
import { kinClient } from "../kinClient";
import { toastKinDone } from "../kinUndoToast";
import { KinEntryPick } from "../KinWorkEntryEdit";
import type { Kit } from "./kit";
import { CompactTip, dealPageOf, SpaceNewDeal } from "./SpaceDeal";
import { SpaceEntryNewDialog } from "./SpaceEntryNew";

type Item = KinSpaceActions["items"][number];

/** The items this reader may start; none means the block draws nothing. */
export const actionItems = (block: KinSpaceActions, kit: Kit) =>
  block.items.filter((item) => kit.view.can.add.includes(item.list));

/**
 * What a person may start from a space. The first item is the page's one filled button; each asks
 * for its fields in a small form beside it, then runs through the host's runner. Leading a page,
 * the block sits in the page's header, where every other screen keeps its main action.
 */
export function ActionsBlock(props: {
  readonly block: KinSpaceActions;
  readonly kit: Kit;
  readonly inHeader?: boolean;
}) {
  const { block, kit } = props;
  const canEntry = useAtomValue(kinClient.workCreate.permissionAtom(kit.target.environmentId));
  const canChange = useAtomValue(kinClient.spaceChange.permissionAtom(kit.target.environmentId));
  const canDeal = useAtomValue(kinClient.workDealCreate.permissionAtom(kit.target.environmentId));
  const items = actionItems(block, kit).filter((item) => {
    if (item.list === "deals") return canDeal;
    if (kinSpaceRegisterId(item.list) === null) return canChange;
    if (props.inHeader && kit.openKey) return false;
    return canEntry && (spaceEntryForm(item) !== null || canChange);
  });
  if (items.length === 0) return null;
  return (
    <section
      className={
        props.inHeader === true
          ? "flex shrink-0 items-center gap-2"
          : "flex flex-wrap items-center gap-2"
      }
      data-kin-block={block.id}
    >
      {items.map((item, index) => {
        const plan = spaceAddPlan(kit.view, item);
        const compact = props.inHeader === true && index > 0;
        return plan._tag === "entry" ? (
          <EntryItem
            key={item.id}
            kit={kit}
            item={item}
            list={plan.list}
            primary={index === 0}
            compact={compact}
          />
        ) : plan._tag === "deal" ? (
          <SpaceNewDeal
            key={item.id}
            kit={kit}
            label={item.label}
            primary={index === 0}
            compact={compact}
            opens={dealPageOf(kit.view.body)}
          />
        ) : (
          <ActionItem key={item.id} kit={kit} item={item} primary={index === 0} compact={compact} />
        );
      })}
    </section>
  );
}

function EntryItem(props: {
  readonly kit: Kit;
  readonly item: Item;
  readonly list: KinListId;
  readonly primary: boolean;
  readonly compact: boolean;
}) {
  const { kit, item } = props;
  const [open, setOpen] = useState(false);
  return (
    <>
      <CompactTip label={item.label} compact={props.compact}>
        <Button
          size="sm"
          variant={props.primary ? "default" : "outline"}
          aria-label={props.compact ? item.label : undefined}
          onClick={() => setOpen(true)}
        >
          <PlusIcon />
          <span className={props.compact ? "max-sm:hidden" : undefined}>{item.label}</span>
        </Button>
      </CompactTip>
      {open ? (
        <SpaceEntryNewDialog
          kit={kit}
          list={props.list}
          onClose={() => setOpen(false)}
          onAdded={(key) => {
            setOpen(false);
            const opens = spaceEntryOpens(kit.view.body, item.list);
            if (opens !== null) kit.open(opens, key);
          }}
        />
      ) : null}
    </>
  );
}

function ActionItem(props: {
  readonly kit: Kit;
  readonly item: Item;
  readonly primary: boolean;
  /** At phone width only its plus, so the header keeps the page's name. */
  readonly compact: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <CompactTip label={props.item.label} compact={props.compact}>
        <PopoverTrigger
          render={
            <Button
              size="sm"
              variant={props.primary ? "default" : "outline"}
              aria-label={props.compact ? props.item.label : undefined}
            />
          }
        >
          <PlusIcon />
          <span className={props.compact ? "max-sm:hidden" : undefined}>{props.item.label}</span>
        </PopoverTrigger>
      </CompactTip>
      <PopoverPopup align="end" width="md">
        <AskForm kit={props.kit} item={props.item} onDone={() => setOpen(false)} />
      </PopoverPopup>
    </Popover>
  );
}

function AskForm(props: { readonly kit: Kit; readonly item: Item; readonly onDone: () => void }) {
  const { kit, item } = props;
  const [busy, setBusy] = useState(false);
  const last = useRef<{ requestId: string; signature: string } | null>(null);
  const [answers, setAnswers] = useState<Readonly<Record<string, string>>>({});
  // Rechecked on every view: a field taken away while the form is open refuses the whole add.
  const plan = spaceAddPlan(kit.view, item);
  if (plan._tag === "refused")
    return <Refused kit={kit} item={item} why={plan.why} onDone={props.onDone} />;
  if (plan._tag !== "ask") return null;
  const values = spaceAddValues(item, plan.ask, answers);
  const answer = (name: string, value: string | null) =>
    setAnswers((held) => ({ ...held, [name]: value ?? "" }));
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (values === null || busy) return;
        setBusy(true);
        const signature = JSON.stringify([item.list, values]);
        if (last.current?.signature !== signature)
          last.current = { signature, requestId: randomUUID() };
        void kit.send
          .change({ _tag: "add", list: item.list, values, clientRequestId: last.current.requestId })
          .catch(() => null)
          .then((out) => {
            setBusy(false);
            if (!out) return toastKinDone("", kit.m(KIN_CHECK_CONNECTION));
            if (out.ok || out.retry === false) last.current = null;
            if (!out.ok) {
              toastKinDone("", out.problem);
              return;
            }
            props.onDone();
          });
      }}
    >
      <PopoverTitle>{item.label}</PopoverTitle>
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
          if (options)
            return (
              <div
                key={question.name}
                className="flex flex-col items-start gap-1.5 text-xs font-medium text-muted-foreground"
              >
                {question.label}
                <KinEntryPick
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
                  {...(question.kind === "number" ? { inputMode: "decimal" as const } : {})}
                  onChange={(event) => answer(question.name, event.target.value)}
                />
              )}
            </label>
          );
        })}
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost-muted" onClick={props.onDone}>
          {kit.m(KIN_SPACE_COPY.cancel)}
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
          {kit.m(KIN_SPACE_COPY.close)}
        </Button>
      </div>
    </div>
  );
}
