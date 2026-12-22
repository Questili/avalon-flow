import { AVALON_CLIENT_PAGE } from "@t3tools/client-runtime/avalon/avalonWorkClients";
import {
  AVALON_DEALS,
  avalonDealMoves,
  avalonDealsSection,
  avalonDealStepHint,
  avalonDealValueRead,
} from "@t3tools/client-runtime/avalon/avalonDeals";
import {
  AVALON_WORK_NEW_COPY,
  avalonWorkDueChoices,
  type AvalonWorkRef,
} from "@t3tools/client-runtime/avalon/avalonWork";
import {
  type AvalonDealMove,
  type AvalonDealRow,
  type AvalonDealStage,
  type AvalonPersonId,
  type AvalonRecordKey,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { ChevronDownIcon, MoreHorizontalIcon, PlusIcon, TrophyIcon, XIcon } from "lucide-react";
import { useId, useState } from "react";

import { AvalonDealRowButton } from "./AvalonDealRow";
import { Alert, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Textarea } from "../components/ui/textarea";
import { Label } from "../components/ui/label";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../components/ui/menu";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { randomUUID } from "../lib/utils";
import { AvalonPlaceCombobox } from "./AvalonPlaceCombobox";
import { Field, FormShell, oneParagraph } from "./AvalonWorkForms";
import { AvalonWorkSection } from "./AvalonWorkParts";
import { useNowMinuteMs } from "./useAvalonClock";
import { useAvalonDeals, useAvalonDealSend, useAvalonDealStages } from "./useAvalonDeals";
import { useAvalonHomeCurrency } from "./useAvalonMoney";
import { useAvalonOwnerLevel } from "./useAvalonOwnerLevel";
import { useAvalonSectionNamed } from "./useAvalonShell";
import type { AvalonWorkChoices, AvalonWorkDirectory, AvalonWorkTarget } from "./useAvalonWork";

export function AvalonDealStepDay(props: {
  readonly day: string;
  readonly zone: string | null;
  readonly disabled: boolean;
  readonly onPick: (day: string) => void;
}) {
  const gt = useGT();
  const now = new Date(useNowMinuteMs());
  return (
    <div className="flex flex-wrap items-center gap-1">
      <Input
        type="date"
        aria-label={gt`Next step's day`}
        className="w-40"
        disabled={props.disabled}
        value={props.day}
        onChange={(event) => props.onPick(event.target.value)}
      />
      <Menu>
        <MenuTrigger
          disabled={props.disabled}
          render={<Button type="button" size="sm" variant="ghost" />}
        >
          {gt`Quick dates`}
          <ChevronDownIcon />
        </MenuTrigger>
        <MenuPopup align="end">
          {avalonWorkDueChoices(now, props.zone).map((choice) => (
            <MenuItem
              key={choice.day}
              disabled={choice.day === props.day}
              onClick={() => props.onPick(choice.day)}
            >
              {choice.label}
            </MenuItem>
          ))}
          <MenuItem disabled={props.day === ""} onClick={() => props.onPick("")}>
            {AVALON_WORK_NEW_COPY.noDue}
          </MenuItem>
        </MenuPopup>
      </Menu>
    </div>
  );
}

/** Asks why a deal was lost, in a line, before it is marked lost. */
export function AvalonDealLostDialog(props: {
  readonly title: string;
  readonly busy: boolean;
  readonly problem: string | null;
  readonly onLost: (reason: string) => void;
  readonly onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const id = useId();
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !props.busy) props.onClose();
      }}
    >
      <DialogPopup className="max-w-md">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            if (reason.trim() !== "") props.onLost(reason.trim());
          }}
        >
          <DialogHeader>
            <DialogTitle>{AVALON_DEALS.lostAsk}</DialogTitle>
            <DialogDescription>{props.title}</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-1.5">
              {/* The title asks the question; the field keeps it as its name, not a second line. */}
              <Input
                id={id}
                aria-label={AVALON_DEALS.lostAsk}
                autoFocus
                maxLength={280}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
              <p className="text-xs text-muted-foreground">{AVALON_DEALS.lostHint}</p>
              {props.problem === null ? null : (
                <Alert variant="error">
                  <AlertDescription>{props.problem}</AlertDescription>
                </Alert>
              )}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={props.busy} onClick={props.onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="destructive"
              disabled={reason.trim() === "" || props.busy}
              aria-busy={props.busy}
            >
              {AVALON_DEALS.lostConfirm}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

/** "Move to…": the stages, Won, and Lost (which asks why); Reopen for a closed deal. */
export function AvalonDealMoveMenu(props: {
  readonly deal: AvalonDealRow;
  readonly stages: ReadonlyArray<AvalonDealStage>;
  readonly disabled: boolean;
  readonly size?: "xs" | "icon-xs";
  readonly onMove: (to: AvalonDealMove) => void;
  readonly onLost: () => void;
}) {
  const choices = avalonDealMoves(props.deal, props.stages);
  return (
    <Menu>
      <MenuTrigger
        disabled={props.disabled}
        render={
          <Button
            size={props.size ?? "xs"}
            variant={props.size === "icon-xs" ? "ghost-muted" : "outline"}
            aria-label={`${AVALON_DEALS.moveTo} ${props.deal.title}`}
          />
        }
      >
        {props.size === "icon-xs" ? (
          <MoreHorizontalIcon />
        ) : (
          <>
            {AVALON_DEALS.stage}
            <ChevronDownIcon />
          </>
        )}
      </MenuTrigger>
      <MenuPopup align="end">
        {choices.map((choice, index) => (
          <span key={choice.id} className="contents">
            {choice.id === "won" && index > 0 ? <MenuSeparator /> : null}
            <MenuItem
              disabled={choice.current}
              onClick={() => (choice.to === null ? props.onLost() : props.onMove(choice.to))}
            >
              {choice.id === "won" ? <TrophyIcon aria-hidden /> : null}
              {choice.id === "lost" ? <XIcon aria-hidden /> : null}
              {choice.label}
              {choice.current ? (
                <span className="ms-auto text-xs text-muted-foreground">✓</span>
              ) : null}
            </MenuItem>
          </span>
        ))}
      </MenuPopup>
    </Menu>
  );
}

/** A client's page: its deals, open first, with New deal. */
export function AvalonClientDeals(
  props: AvalonWorkTarget & {
    readonly party: AvalonWorkRef;
    readonly closed: boolean;
    readonly directory: AvalonWorkDirectory;
    readonly onOpen: (key: AvalonRecordKey) => void;
    readonly onNew: (() => void) | null;
    /** One counted row that unfolds in place, as a client's page shows its deals. */
    readonly fold?: boolean;
  },
) {
  const { state } = useAvalonDeals(props, { orgId: props.orgId, party: props.party.key });
  const now = new Date(useNowMinuteMs());
  if (state._tag !== "ready") return null;
  const section = avalonDealsSection(
    state.value.deals,
    props.directory.names,
    now,
    props.party.key,
  );
  const first = section.rows[0];
  const canAdd = state.value.canCreate && !props.closed && props.onNew !== null;
  if (first === undefined && !canAdd) return null;
  return (
    <AvalonWorkSection
      title={AVALON_DEALS.section}
      {...(props.fold === true
        ? {
            fold: {
              summary:
                first === undefined
                  ? AVALON_DEALS.sectionNone
                  : AVALON_CLIENT_PAGE.dealsSummary(first, state.value.deals.length),
            },
          }
        : {})}
      action={
        canAdd ? (
          <Button size="xs" variant="ghost" onClick={props.onNew}>
            <PlusIcon />
            {AVALON_DEALS.newDeal}
          </Button>
        ) : undefined
      }
    >
      {section.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{AVALON_DEALS.sectionNone}</p>
      ) : (
        <ul className="-mx-2 flex flex-col">
          {section.rows.map((row) => (
            <li key={row.key}>
              <AvalonDealRowButton
                row={row}
                pill={row.pill}
                selected={false}
                onOpen={() => props.onOpen(row.key)}
              />
            </li>
          ))}
          {section.more === 0 ? null : (
            <li className="px-2 py-1 text-xs text-muted-foreground">{section.more} more</li>
          )}
        </ul>
      )}
    </AvalonWorkSection>
  );
}

const ME = "me";

/**
 * New deal: what, for whom, how much, when, which stage, who looks after it, and its first next
 * step, or an explicit "None yet".
 */
export function AvalonDealNewDialog(
  props: AvalonWorkTarget & {
    /** Fixed from a client's page; picked from the Deals tab. */
    readonly party: AvalonWorkRef | null;
    readonly choices: AvalonWorkChoices;
    readonly directory: AvalonWorkDirectory;
    readonly onAdded: (key: AvalonRecordKey) => void;
    readonly onClose: () => void;
  },
) {
  const ownerLevel = useAvalonOwnerLevel(props.environmentId);
  const named = useAvalonSectionNamed(props.environmentId);
  const home = useAvalonHomeCurrency(props);
  const send = useAvalonDealSend(props);
  const [requestId] = useState(randomUUID);
  const [party, setParty] = useState<AvalonWorkRef | null>(props.party);
  const [title, setTitle] = useState("");
  const [value, setValue] = useState("");
  const [notes, setNotes] = useState("");
  const [expected, setExpected] = useState("");
  const stagesRead = useAvalonDealStages(props).state;
  const stages = stagesRead._tag === "ready" ? stagesRead.value.stages : [];
  const [picked, setPicked] = useState<string | null>(null);
  const stage = picked ?? stages[0]?.id ?? "";
  const [owner, setOwner] = useState<string>(ME);
  const [source, setSource] = useState("");
  const [step, setStep] = useState("");
  const [stepDay, setStepDay] = useState("");
  const [noneYet, setNoneYet] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const ids = {
    title: useId(),
    value: useId(),
    notes: useId(),
    expected: useId(),
    stage: useId(),
    owner: useId(),
    source: useId(),
    step: useId(),
    none: useId(),
  };
  const read = avalonDealValueRead(value, home, useMessages());
  const { money } = read;
  const moneyBad = read.bad;
  const stepHint = avalonDealStepHint(step, noneYet);
  const canSave = party !== null && title.trim() !== "" && !moneyBad && stepHint === undefined;
  const people = [...props.directory.names.people.entries()].filter(
    ([id]) => id !== props.directory.names.me,
  );
  const save = async (leave: () => void) => {
    if (!canSave || party === null) return;
    setBusy(true);
    setProblem(null);
    const outcome = await send.create({
      party: party.key,
      title: title.trim(),
      ...(stage === "" ? {} : { stage }),
      ...(money === null ? {} : { value: money }),
      ...(expected === "" ? {} : { expectedOn: expected }),
      ...(source.trim() === "" ? {} : { source: source.trim() }),
      ...(notes.trim() === "" ? {} : { notes: notes.trim() }),
      ...(owner === ME ? {} : { owner: { _tag: "person", personId: owner as AvalonPersonId } }),
      ...(noneYet || step.trim() === ""
        ? {}
        : {
            next: {
              title: step.trim(),
              ...(stepDay === "" ? {} : { dueAt: stepDay, dueAllDay: true }),
            },
          }),
      clientRequestId: requestId,
    });
    setBusy(false);
    if (!outcome.ok) return setProblem(outcome.problem);
    leave();
    props.onAdded(outcome.value.deal.key);
  };
  return (
    <FormShell
      title={AVALON_DEALS.newDeal}
      submit={AVALON_DEALS.add}
      saving={busy}
      canSave={canSave}
      problem={problem === null ? null : { kind: "invalid", text: problem }}
      waitsOn={stepHint === undefined ? undefined : ids.step}
      onOpenExisting={() => {}}
      onSave={(leave) => void save(leave)}
      onClose={props.onClose}
      typed={
        (party === null ? null : party.key) !== (props.party === null ? null : props.party.key) ||
        [title, value, notes, expected, source, step, stepDay].some(
          (typed) => typed.trim() !== "",
        ) ||
        picked !== null ||
        owner !== ME ||
        noneYet
      }
    >
      {props.party !== null ? (
        <p className="text-sm text-muted-foreground">For {props.party.title}</p>
      ) : (
        <AvalonPlaceCombobox
          target={props}
          noun="client"
          label={named(AVALON_DEALS.clientField)}
          value={party}
          choices={props.choices.clients}
          onChange={setParty}
        />
      )}
      <Field id={ids.title} label={AVALON_DEALS.what}>
        <Textarea
          id={ids.title}
          autoFocus
          rows={1}
          maxLength={280}
          placeholder={AVALON_DEALS.whatPlaceholder}
          value={title}
          onKeyDown={oneParagraph}
          onChange={(event) => setTitle(event.target.value)}
        />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id={ids.value} label={AVALON_DEALS.value} hint={read.hint}>
          <Input
            id={ids.value}
            placeholder={AVALON_DEALS.valuePlaceholder}
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
        </Field>
        <Field id={ids.expected} label={AVALON_DEALS.expected}>
          <Input
            id={ids.expected}
            type="date"
            value={expected}
            onChange={(event) => setExpected(event.target.value)}
          />
        </Field>
      </div>
      <Field id={ids.notes} label={AVALON_DEALS.notes} hint={AVALON_DEALS.notesHint}>
        <Textarea
          id={ids.notes}
          rows={2}
          maxLength={4_000}
          placeholder={AVALON_DEALS.notesPlaceholder}
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
        />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field id={ids.stage} label={AVALON_DEALS.stage}>
          <Select value={stage} onValueChange={(next) => setPicked(String(next))}>
            <SelectTrigger id={ids.stage} className="w-full min-w-0">
              <SelectValue>{stages.find((held) => held.id === stage)?.name}</SelectValue>
            </SelectTrigger>
            <SelectPopup alignItemWithTrigger={false}>
              {stages.map((held) => (
                <SelectItem key={held.id} value={held.id}>
                  {held.name}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </Field>
        {!ownerLevel || people.length === 0 ? null : (
          <Field id={ids.owner} label={AVALON_DEALS.lookedAfterBy}>
            <Select value={owner} onValueChange={(next) => setOwner(String(next))}>
              <SelectTrigger id={ids.owner} className="w-full min-w-0">
                <SelectValue>
                  {owner === ME ? "You" : props.directory.names.people.get(owner)}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup alignItemWithTrigger={false}>
                <SelectItem value={ME}>You</SelectItem>
                {people.map(([id, name]) => (
                  <SelectItem key={id} value={id}>
                    {name}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </Field>
        )}
      </div>
      <Field id={ids.source} label={AVALON_DEALS.cameFrom}>
        <Input
          id={ids.source}
          maxLength={120}
          value={source}
          onChange={(event) => setSource(event.target.value)}
        />
      </Field>
      <Field id={ids.step} label={AVALON_DEALS.nextStep} hint={stepHint}>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            id={ids.step}
            className="min-w-40 flex-1"
            disabled={noneYet || busy}
            maxLength={280}
            value={step}
            onChange={(event) => setStep(event.target.value)}
          />
          <AvalonDealStepDay
            day={stepDay}
            zone={props.directory.names.zone}
            disabled={noneYet || busy}
            onPick={setStepDay}
          />
        </div>
      </Field>
      <div className="flex items-center gap-2">
        <Checkbox
          id={ids.none}
          checked={noneYet}
          onCheckedChange={(checked) => setNoneYet(checked === true)}
        />
        <Label htmlFor={ids.none}>{AVALON_DEALS.noneYet}</Label>
      </div>
    </FormShell>
  );
}
