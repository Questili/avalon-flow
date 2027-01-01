import {
  AVALON_ENGINE_SYNC_COPY as COPY,
  AVALON_SYNC_TIMES,
  avalonSyncEvery,
  avalonSyncWhy,
} from "@t3tools/client-runtime/avalon/engine/syncCopy";
import type { AvalonSyncActs } from "@t3tools/client-runtime/avalon/engine/syncHooks";
import { useAvalonSyncPlan } from "@t3tools/client-runtime/avalon/engine/syncPlan";
import type { AvalonEngineCard } from "@t3tools/contracts/avalonEngine";
import type {
  AvalonEngineSync,
  AvalonEngineSyncs,
  AvalonEngineSyncTool,
} from "@t3tools/contracts/avalonEngineSync";
import { useGT, useMessages } from "gt-react";
import { ArrowLeftIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useEffectEvent, useId } from "react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Spinner } from "../../components/ui/spinner";
import { useAvalonFormDiscard } from "../AvalonFormDiscard";
import { SpaceHeading, SpaceNote, SpaceSurface } from "../space/surfaces";

/** Which list of which app fills these records: the owner sees that list, then matches its fields. */
export function EngineAppPlan(props: {
  readonly space: AvalonEngineCard;
  readonly sync: AvalonEngineSync | null;
  readonly read: AvalonEngineSyncs;
  readonly online: boolean;
  readonly acts: AvalonSyncActs;
  readonly onDone: () => void;
  readonly onTyped?: ((typed: boolean) => void) | undefined;
}) {
  const { space, sync, read, acts } = props;
  const gt = useGT();
  const m = useMessages();
  const finish = () => {
    props.onTyped?.(false);
    props.onDone();
  };
  const plan = useAvalonSyncPlan({ space: space.space, sync, read, acts, onDone: finish });
  const unsaved = plan.typed && !acts.busy;
  const reportTyped = useEffectEvent((next: boolean) => props.onTyped?.(next));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- informs the enclosing sheet whether closing would lose what was matched
  useEffect(() => {
    reportTyped(unsaved);
    return () => reportTyped(false);
  }, [unsaved]);
  const discard = useAvalonFormDiscard(plan.typed, finish, { saving: acts.busy });
  const blocked = acts.busy || !props.online || !acts.may;
  const { service, tool, shown, columns } = plan;
  const label = service?.label ?? sync?.label ?? "";
  const keys = columns.map((one) => ({ value: one.key, label: one.key, note: one.samples[0] }));
  return (
    <div className="flex flex-col gap-5" data-engine-app-plan>
      <Button size="sm" variant="ghost" className="self-start" onClick={discard.close}>
        <ArrowLeftIcon className="rtl:rotate-180" />
        {gt`Back`}
      </Button>
      <SpaceSurface className="flex flex-col gap-4 p-4">
        {plan.kinds.length > 1 && sync === null ? (
          <Pick
            label={m(COPY.fills)}
            value={plan.kind}
            options={plan.kinds.map((one) => ({ value: one.kind, label: one.label }))}
            onPick={plan.setKind}
          />
        ) : null}
        <Pick
          label={m(COPY.app)}
          value={service?.connectionId ?? ""}
          options={read.services.map((one) => ({ value: one.connectionId, label: one.label }))}
          onPick={plan.setConnection}
        />
        {service === undefined ? null : service.tools.length === 0 ? (
          <Problem say={m(COPY.noLists(service.label))} />
        ) : service.tools.length === 1 && tool !== undefined ? null : (
          <Pick
            label={m(COPY.list)}
            value={tool?.tool ?? ""}
            options={service.tools.map((one) => ({
              value: one.tool,
              label: one.title ?? one.tool,
              note: one.says,
            }))}
            onPick={plan.setTool}
          />
        )}
        {tool?.says === undefined ? null : (
          <p className="text-xs text-muted-foreground wrap-anywhere">{tool.says}</p>
        )}
        {tool?.asks.map((one) => (
          <Asked
            key={one.name}
            ask={one}
            value={plan.asked[one.name] ?? ""}
            onValue={(value) => plan.ask(one.name, value)}
          />
        ))}
        {service?.why === undefined ? null : (
          <Problem say={m(avalonSyncWhy(service.why, service.label))} />
        )}
        {plan.problem === null ? null : <Problem say={m(avalonSyncWhy(plan.problem.why, label))} />}
        <Button
          size="sm"
          variant={plan.isCurrent ? "outline" : "default"}
          className="self-start"
          disabled={blocked || !plan.canLook}
          aria-busy={acts.busy}
          onClick={() => void plan.look()}
        >
          {acts.busy ? <Spinner /> : null}
          {m(COPY.showRows)}
        </Button>
      </SpaceSurface>

      {shown === null ? null : shown.count === 0 ? (
        <SpaceNote>{m(COPY.noRows)}</SpaceNote>
      ) : (
        <>
          <SpaceSurface className="flex flex-col gap-4 p-4">
            <SpaceHeading
              title={m(COPY.eachField)}
              aside={m(COPY.found(shown.count, shown.more))}
            />
            <ul className="flex flex-col divide-y divide-border/70">
              {plan.targets.map((field) => {
                const from = plan.fields[field.name] ?? "";
                const name =
                  field.need && !field.hasStart ? m(COPY.needed(field.label)) : field.label;
                return (
                  <li
                    key={field.name}
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                    data-engine-app-field={field.name}
                  >
                    <span className="flex min-w-0 flex-1 basis-40 flex-col">
                      <span className="text-sm font-medium text-foreground wrap-anywhere">
                        {name}
                      </span>
                      {from === "" ? null : (
                        <span className="truncate text-xs text-muted-foreground" dir="auto">
                          {plan.sampleOf(from)}
                        </span>
                      )}
                    </span>
                    <div className="w-full sm:w-56">
                      <PickColumn
                        name={name}
                        value={from}
                        none={m(COPY.leftOut)}
                        options={keys}
                        onPick={(next) => plan.fill(field.name, next)}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          </SpaceSurface>
          <SpaceSurface className="flex flex-col gap-4 p-4">
            <Pick
              label={m(COPY.ownId)}
              hint={m(COPY.ownIdHint)}
              value={plan.id}
              options={keys}
              onPick={plan.setId}
            />
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-muted-foreground">{m(COPY.address)}</span>
              <PickColumn
                name={m(COPY.address)}
                value={plan.url}
                none={m(COPY.none)}
                options={keys}
                onPick={plan.setUrl}
              />
            </div>
            <Pick
              label={m(COPY.howOften)}
              value={String(plan.every)}
              options={[...new Set([...AVALON_SYNC_TIMES, plan.every])].map((one) => ({
                value: String(one),
                label: m(avalonSyncEvery(one)),
              }))}
              onPick={(next) => plan.setEvery(Number(next))}
            />
          </SpaceSurface>
          <div className="flex flex-col gap-2 text-sm text-muted-foreground">
            {plan.away === 0 ? null : (
              <p className="text-foreground" data-engine-app-away={plan.away}>
                {m(COPY.putAway(plan.away))}
              </p>
            )}
            <p className={service?.closed === true ? "text-foreground" : ""}>
              {m(COPY.everyoneSees(space.name, label))}
            </p>
            {plan.isCurrent ? null : <p>{m(COPY.tryAgain)}</p>}
          </div>
          <Button
            size="sm"
            className="self-start"
            disabled={blocked || !plan.ready}
            onClick={() => void plan.save()}
          >
            {m(sync === null || sync.state === "ended" ? COPY.start : COPY.save)}
          </Button>
        </>
      )}
      {acts.problem === null ? null : <Problem say={acts.problem} />}
      {discard.ask}
    </div>
  );
}

interface Option {
  readonly value: string;
  readonly label: string;
  readonly note?: string | undefined;
}

function Pick(props: {
  readonly label: string;
  readonly hint?: string;
  readonly value: string;
  readonly options: ReadonlyArray<Option>;
  readonly onPick: (value: string) => void;
}) {
  const m = useMessages();
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {props.label}
      </label>
      <Select
        value={props.value}
        onValueChange={(next) => {
          if (typeof next === "string" && next !== "") props.onPick(next);
        }}
      >
        <SelectTrigger id={id} size="sm">
          <SelectValue>
            {props.options.find((one) => one.value === props.value)?.label ?? m(COPY.pickOne)}
          </SelectValue>
        </SelectTrigger>
        <Options options={props.options} />
      </Select>
      {props.hint === undefined ? null : (
        <p className="text-xs text-muted-foreground">{props.hint}</p>
      )}
    </div>
  );
}

const NONE = "\u0000";
/** A field of the app's rows, or none of them. */
function PickColumn(props: {
  readonly name: string;
  readonly value: string;
  readonly none: string;
  readonly options: ReadonlyArray<Option>;
  readonly onPick: (value: string) => void;
}) {
  return (
    <Select
      value={props.value === "" ? NONE : props.value}
      onValueChange={(next) => {
        if (typeof next === "string") props.onPick(next === NONE ? "" : next);
      }}
    >
      <SelectTrigger size="sm" aria-label={props.name}>
        <SelectValue>{props.value === "" ? props.none : props.value}</SelectValue>
      </SelectTrigger>
      <Options options={[{ value: NONE, label: props.none }, ...props.options]} />
    </Select>
  );
}

function Options(props: { readonly options: ReadonlyArray<Option> }) {
  return (
    <SelectPopup alignItemWithTrigger={false}>
      {props.options.map((one) => (
        <SelectItem key={one.value} value={one.value}>
          <span className="flex min-w-0 flex-col">
            {one.label}
            {one.note === undefined ? null : (
              <span className="max-w-72 truncate text-xs text-muted-foreground" dir="auto">
                {one.note}
              </span>
            )}
          </span>
        </SelectItem>
      ))}
    </SelectPopup>
  );
}

/** One thing the list has to be asked with, such as which kind of row. */
function Asked(props: {
  readonly ask: AvalonEngineSyncTool["asks"][number];
  readonly value: string;
  readonly onValue: (value: string) => void;
}) {
  const { ask, value, onValue } = props;
  const gt = useGT();
  const m = useMessages();
  const id = useId();
  const name = ask.need ? m(COPY.needed(ask.name)) : ask.name;
  const choices =
    ask.kind === "yesno"
      ? [
          { value: "yes", label: gt`Yes` },
          { value: "no", label: gt`No` },
        ]
      : ask.choices?.map((one) => ({ value: one, label: one }));
  if (choices !== undefined)
    return (
      <Pick
        label={name}
        {...(ask.says === undefined ? {} : { hint: ask.says })}
        value={value}
        options={choices}
        onPick={onValue}
      />
    );
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {name}
      </label>
      <Input
        id={id}
        size="sm"
        maxLength={400}
        inputMode={ask.kind === "number" ? "decimal" : "text"}
        value={value}
        onChange={(event) => onValue(event.target.value)}
      />
      {ask.says === undefined ? null : (
        <p className="text-xs text-muted-foreground wrap-anywhere">{ask.says}</p>
      )}
    </div>
  );
}

function Problem(props: { readonly say: string }) {
  return (
    <Alert variant="warning">
      <TriangleAlertIcon />
      <AlertDescription className="wrap-anywhere">{props.say}</AlertDescription>
    </Alert>
  );
}
