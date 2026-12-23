import { KIN_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/kin/engine/pageCopy";
import { kinEngineToday } from "@t3tools/client-runtime/kin/engine/cells";
import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import {
  KIN_MANY_ALL,
  KIN_MANY_COPY,
  KIN_MANY_NONE,
  kinHeldLine,
  kinManyCount,
  kinManyNames,
  kinManySays,
  kinManyUndoSaid,
  useKinHeld,
  useKinMany,
  useKinManyForm,
  type KinMany,
  type KinManyChosen,
  type KinManySaved,
  type KinManyWay,
} from "@t3tools/client-runtime/kin/engine/many";
import { kinPickNear } from "@t3tools/client-runtime/kin/engine/picks";
import type { KinEngineManyCheck, KinEngineManyPick } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useId, useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Select,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { toastKinUndo } from "../kinUndoToast";
import { randomUUID } from "../../lib/utils";
import { KinSettingsFormDialog } from "../settings/KinSettingsControls";
import { KinSettingsRow, KinSettingsSection } from "../settings/KinSettingsLayout";
import { useKinHostAt } from "../useKinHost";
import { useKinWorkDirectory, type KinWorkTarget } from "../useKinWork";
import { EngineField } from "./EngineForm";
import type { EngineHost } from "./engineHost";
import { manyCalls, useMayChangeMany } from "./engineManyCalls";
import { PeoplePicker } from "./EnginePicker";

const UNDO_FOR = 15_000;

/** Says what was saved, with the one Undo that takes all of it back. */
export function useSaid(after: () => void) {
  const m = useMessages();
  return (title: string, saved: KinManySaved) => {
    const { undo } = saved;
    after();
    toastKinUndo({
      title,
      timeout: UNDO_FOR,
      undone: m(KIN_MANY_COPY.putBack),
      undo:
        undo === null
          ? null
          : async () => {
              const said = kinManyUndoSaid(await undo(), m);
              after();
              return said;
            },
    });
  };
}

/** Takes the place of a list's tools while its reader chooses records. */
export function EngineManyBar(props: {
  readonly chosen: KinManyChosen;
  /** Everything the list holds as it is narrowed now, on screen or not. */
  readonly total: number;
  readonly disabled: boolean;
  readonly onChoose: (chosen: KinManyChosen) => void;
  readonly onChange: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { chosen, total } = props;
  const count = kinManyCount(chosen, total);
  return (
    <>
      <span role="status" className="text-sm font-medium tabular-nums text-foreground">
        {m(KIN_MANY_COPY.chosen(count))}
      </span>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => props.onChoose(count === total ? KIN_MANY_NONE : KIN_MANY_ALL)}
      >
        {m(count === total ? KIN_MANY_COPY.selectNone : KIN_MANY_COPY.selectAll(total))}
      </Button>
      <Button size="sm" variant="outline" onClick={props.onClose}>
        {gt`Cancel`}
      </Button>
      <Button size="sm" disabled={props.disabled || count === 0} onClick={props.onChange}>
        {m(KIN_MANY_COPY.change)}
      </Button>
    </>
  );
}

/** What a change would do, before it is saved: how many change, and which can't and why. */
function ManySays(props: {
  readonly many: Pick<KinMany, "check" | "checking">;
  readonly does: Parameters<typeof kinManySays>[1];
}) {
  const m = useMessages();
  const { check, checking } = props.many;
  if (check === null)
    return checking ? (
      <p role="status" className="text-sm text-muted-foreground">
        {m(KIN_MANY_COPY.checking)}
      </p>
    ) : null;
  const [lead, ...rest] = kinManySays(check, props.does, m);
  return (
    <div role="status" className="flex flex-col gap-2 text-sm" data-engine-many-says>
      <p className="font-medium text-foreground">{lead}</p>
      {rest.map((line) => (
        <p key={line} className="text-pretty text-muted-foreground">
          {line}
        </p>
      ))}
      {check.stays.length === 0 ? null : <Stays check={check} />}
    </div>
  );
}

function Stays(props: { readonly check: KinEngineManyCheck }) {
  const m = useMessages();
  return (
    <ul className="flex max-h-56 flex-col gap-2 overflow-y-auto">
      {props.check.stays.map((stay) => (
        <li key={stay.say} className="flex flex-col gap-0.5">
          <span className="text-pretty text-foreground">
            {m(KIN_MANY_COPY.cant(stay.count))} {stay.say}
          </span>
          <span className="text-xs wrap-anywhere text-muted-foreground">
            {kinManyNames(stay, m)}
          </span>
        </li>
      ))}
    </ul>
  );
}

const saveWord = (does: KinManyWay["does"] | undefined) =>
  does === "remove" ? KIN_MANY_COPY.remove : KIN_MANY_COPY.save;

/** One change to all the chosen records: which one, its value, and what it would do. */
export function EngineManyDialog(props: {
  readonly host: EngineHost;
  readonly space: string;
  readonly pick: KinEngineManyPick;
  readonly onSaved: () => void;
  readonly onClose: () => void;
}) {
  const { host, pick } = props;
  const { environmentId, orgId } = host.target;
  const m = useMessages();
  const id = useId();
  const say = useSaid(() => host.saved?.());
  const form = useKinManyForm({
    orgId,
    pick,
    online: host.online,
    calls: manyCalls(environmentId),
    newId: randomUUID,
    context: { currency: host.currency, m },
    onSaved: (saved) => {
      const said = form.way?.does === "remove" ? KIN_MANY_COPY.removed : KIN_MANY_COPY.saved;
      props.onSaved();
      say(m(said(saved.changes)), saved);
    },
  });
  const { check, options, way, ways } = form;
  const what = options?.ok === true ? options.value : null;
  const groups = [
    { label: KIN_MANY_COPY.actions, ways: ways.filter((one) => one.does !== "set") },
    { label: KIN_MANY_COPY.fields, ways: ways.filter((one) => one.does === "set") },
  ].filter((group) => group.ways.length > 0);
  return (
    <KinSettingsFormDialog
      title={m(
        what === null
          ? KIN_MANY_COPY.loadingTitle
          : KIN_MANY_COPY.title(
              what.count,
              (what.count === 1 ? what.one : what.many).toLocaleLowerCase(),
            ),
      )}
      submitLabel={m(saveWord(way?.does)(check?.changes ?? what?.count ?? 0))}
      busy={form.saving}
      notReady={
        !host.online
          ? m(KIN_ENGINE_PAGE_COPY.needsAConnection)
          : what !== null && ways.length === 0
            ? m(KIN_MANY_COPY.nothing)
            : check === null || check.changes === 0
              ? ""
              : null
      }
      problem={options?.ok === false ? options.problem : form.problem}
      typed={form.way !== null && Object.keys(form.draft).length > 0}
      onSubmit={() => void form.save()}
      onClose={props.onClose}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className="text-sm font-medium">
          {m(KIN_MANY_COPY.what)}
        </label>
        <Select
          value={way?.id ?? null}
          items={ways.map((one) => ({ value: one.id, label: one.label }))}
          disabled={form.saving || ways.length === 0}
          onValueChange={(next) => {
            if (typeof next === "string") form.pickWay(next);
          }}
        >
          <SelectTrigger id={id} autoFocus>
            <SelectValue placeholder={m(KIN_MANY_COPY.choose)} />
          </SelectTrigger>
          <SelectPopup>
            {groups.map((group) => (
              <SelectGroup key={group.ways[0]!.does}>
                <SelectGroupLabel>{m(group.label)}</SelectGroupLabel>
                {group.ways.map((one) => (
                  <SelectItem key={one.id} value={one.id}>
                    {one.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            ))}
          </SelectPopup>
        </Select>
      </div>
      {way?.asks.map((field, at) => (
        <EngineField
          key={`${way.id}:${field.name}`}
          field={field}
          draft={form.draft[field.name]}
          problem={form.problems[field.name] ?? null}
          currency={host.currency}
          country={host.country}
          today={kinEngineToday(host)}
          busy={form.saving}
          first={at === 0}
          stray="leaves"
          onUploading={() => undefined}
          people={host.people}
          target={host.target}
          space={props.space}
          saves={host.saves}
          near={kinPickNear(way.asks, form.draft, field.name)}
          onAdd={undefined}
          onChange={(next) => form.put(field.name, next)}
        />
      ))}
      {way === null ? null : <ManySays many={form} does={way.does} />}
    </KinSettingsFormDialog>
  );
}

/** What someone still looks after, in every Space the reader can open, and handing it all over. */
export function EngineHeldRow(props: {
  readonly target: KinWorkTarget;
  readonly person: string;
  /** Null for the reader's own. */
  readonly name: string | null;
  /** It is the only thing in its section, which then goes with it. */
  readonly alone?: boolean;
}) {
  const { name, person, target } = props;
  const m = useMessages();
  const online = kinHostLink(useKinHostAt(target.environmentId)) === "connected";
  const [giving, setGiving] = useState(false);
  const may = useMayChangeMany(target.environmentId);
  const { held, reread } = useKinHeld(manyCalls(target.environmentId), target.orgId, person);
  const say = useSaid(reread);
  if (held === null) return null;
  const line = kinHeldLine(held, name, m);
  const row = (
    <KinSettingsRow
      title={line}
      wrap
      detail={held.what}
      control={
        <Button
          size="sm"
          variant="outline"
          disabled={!may || !online}
          onClick={() => setGiving(true)}
        >
          {m(KIN_MANY_COPY.handOver)}
        </Button>
      }
    />
  );
  return (
    <>
      {props.alone === true ? <KinSettingsSection>{row}</KinSettingsSection> : row}
      {giving ? (
        <GiveDialog
          target={target}
          person={person}
          online={online}
          title={line}
          onSaved={say}
          onClose={() => setGiving(false)}
        />
      ) : null}
    </>
  );
}

function GiveDialog(props: {
  readonly target: KinWorkTarget;
  readonly person: string;
  readonly title: string;
  readonly online: boolean;
  readonly onSaved: (title: string, saved: KinManySaved) => void;
  readonly onClose: () => void;
}) {
  const { person, target } = props;
  const m = useMessages();
  const id = useId();
  const { names } = useKinWorkDirectory(target, true);
  const people = [...names.people].map(([key, name]) => ({ id: key, name }));
  const [to, setTo] = useState<{ readonly id: string; readonly name: string } | null>(null);
  const many = useKinMany({
    orgId: target.orgId,
    pick: { _tag: "person", person },
    change: to === null ? null : { _tag: "give", to: to.id },
    online: props.online,
    calls: manyCalls(target.environmentId),
    newId: randomUUID,
    onSaved: (saved) => {
      props.onClose();
      props.onSaved(m(KIN_MANY_COPY.given(saved.changes, to?.name ?? "")), saved);
    },
  });
  const { check } = many;
  return (
    <KinSettingsFormDialog
      title={props.title}
      submitLabel={
        check === null ? m(KIN_MANY_COPY.handOver) : m(KIN_MANY_COPY.give(check.changes))
      }
      busy={many.saving}
      notReady={
        !props.online
          ? m(KIN_ENGINE_PAGE_COPY.needsAConnection)
          : check === null || check.changes === 0
            ? ""
            : null
      }
      problem={many.problem}
      typed={false}
      onSubmit={() => void many.save()}
      onClose={props.onClose}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className="text-sm font-medium">
          {m(KIN_MANY_COPY.whoTakes)}
        </label>
        <PeoplePicker
          control={{ id, name: "to", disabled: many.saving, autoFocus: true }}
          many={false}
          people={people.filter((one) => one.id !== person)}
          held={to === null ? [] : [to]}
          onChange={([next]) => setTo(next ?? null)}
        />
      </div>
      {to === null ? null : <ManySays many={many} does={{ give: to.name }} />}
    </KinSettingsFormDialog>
  );
}
