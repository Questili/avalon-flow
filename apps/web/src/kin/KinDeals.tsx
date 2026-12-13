import { KIN_CLIENT_PAGE } from "@t3tools/client-runtime/kin/kinWorkClients";
import { KIN_MARKETING } from "@t3tools/client-runtime/kin/kinMarketing";
import {
  KIN_DEALS,
  kinDealMoves,
  kinDealRow,
  kinDealsNotRead,
  kinDealsSection,
  kinDealStepHint,
  kinDealValueRead,
} from "@t3tools/client-runtime/kin/kinDeals";
import {
  KIN_WORK_NEW_COPY,
  kinWorkDueChoices,
  type KinWorkRef,
} from "@t3tools/client-runtime/kin/kinWork";
import {
  type KinDealMove,
  type KinDealRow,
  type KinDealStage,
  type KinDealsInput,
  type KinPersonId,
  type KinRecordKey,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { ChevronDownIcon, MoreHorizontalIcon, PlusIcon, TrophyIcon, XIcon } from "lucide-react";
import { useId, useState } from "react";

import { KinDealRowButton } from "./KinDealRow";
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
import { KinPlaceCombobox } from "./KinPlaceCombobox";
import { Field, FormShell, oneParagraph } from "./KinWorkForms";
import { KinLoadFailed, KinWorkNotice, KinWorkRowSkeletons, KinWorkSection } from "./KinWorkParts";
import { useNowMinuteMs } from "./useKinClock";
import { useKinDeals, useKinDealSend, useKinDealStages } from "./useKinDeals";
import { useKinHomeCurrency } from "./useKinMoney";
import { useKinOwnerLevel } from "./useKinOwnerLevel";
import { useKinSectionNamed } from "./useKinShell";
import type { KinWorkChoices, KinWorkDirectory, KinWorkTarget } from "./useKinWork";

export function KinDealStepDay(props: {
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
          {kinWorkDueChoices(now, props.zone).map((choice) => (
            <MenuItem
              key={choice.day}
              disabled={choice.day === props.day}
              onClick={() => props.onPick(choice.day)}
            >
              {choice.label}
            </MenuItem>
          ))}
          <MenuItem disabled={props.day === ""} onClick={() => props.onPick("")}>
            {KIN_WORK_NEW_COPY.noDue}
          </MenuItem>
        </MenuPopup>
      </Menu>
    </div>
  );
}

/** Asks why a deal was lost, in a line, before it is marked lost. */
export function KinDealLostDialog(props: {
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
            <DialogTitle>{KIN_DEALS.lostAsk}</DialogTitle>
            <DialogDescription>{props.title}</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-1.5">
              {/* The title asks the question; the field keeps it as its name, not a second line. */}
              <Input
                id={id}
                aria-label={KIN_DEALS.lostAsk}
                autoFocus
                maxLength={280}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
              <p className="text-xs text-muted-foreground">{KIN_DEALS.lostHint}</p>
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
              {KIN_DEALS.lostConfirm}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

/** "Move to…": the stages, Won, and Lost (which asks why); Reopen for a closed deal. */
export function KinDealMoveMenu(props: {
  readonly deal: KinDealRow;
  readonly stages: ReadonlyArray<KinDealStage>;
  readonly disabled: boolean;
  readonly size?: "xs" | "icon-xs";
  readonly onMove: (to: KinDealMove) => void;
  readonly onLost: () => void;
}) {
  const choices = kinDealMoves(props.deal, props.stages);
  return (
    <Menu>
      <MenuTrigger
        disabled={props.disabled}
        render={
          <Button
            size={props.size ?? "xs"}
            variant={props.size === "icon-xs" ? "ghost-muted" : "outline"}
            aria-label={`${KIN_DEALS.moveTo} ${props.deal.title}`}
          />
        }
      >
        {props.size === "icon-xs" ? (
          <MoreHorizontalIcon />
        ) : (
          <>
            {KIN_DEALS.stage}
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
export function KinClientDeals(
  props: KinWorkTarget & {
    readonly party: KinWorkRef;
    readonly closed: boolean;
    readonly directory: KinWorkDirectory;
    readonly onOpen: (key: KinRecordKey) => void;
    readonly onNew: (() => void) | null;
    /** One counted row that unfolds in place, as a client's page shows its deals. */
    readonly fold?: boolean;
  },
) {
  const { state } = useKinDeals(props, { orgId: props.orgId, party: props.party.key });
  const now = new Date(useNowMinuteMs());
  if (state._tag !== "ready") return null;
  const section = kinDealsSection(state.value.deals, props.directory.names, now, props.party.key);
  const first = section.rows[0];
  const canAdd = state.value.canCreate && !props.closed && props.onNew !== null;
  if (first === undefined && !canAdd) return null;
  return (
    <KinWorkSection
      title={KIN_DEALS.section}
      {...(props.fold === true
        ? {
            fold: {
              summary:
                first === undefined
                  ? KIN_DEALS.sectionNone
                  : KIN_CLIENT_PAGE.dealsSummary(first, state.value.deals.length),
            },
          }
        : {})}
      action={
        canAdd ? (
          <Button size="xs" variant="ghost" onClick={props.onNew}>
            <PlusIcon />
            {KIN_DEALS.newDeal}
          </Button>
        ) : undefined
      }
    >
      {section.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{KIN_DEALS.sectionNone}</p>
      ) : (
        <ul className="-mx-2 flex flex-col">
          {section.rows.map((row) => (
            <li key={row.key}>
              <KinDealRowButton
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
    </KinWorkSection>
  );
}

/** The deals a campaign's count counts, each opening its page; the host filters and caps them. */
export function KinCampaignDealsDialog(
  props: KinWorkTarget & {
    readonly input: KinDealsInput;
    readonly title: string;
    readonly directory: KinWorkDirectory;
    readonly onOpen: (key: KinRecordKey) => void;
    readonly onClose: () => void;
  },
) {
  const { state, refresh } = useKinDeals(props, props.input);
  const now = new Date(useNowMinuteMs());
  const notRead =
    state._tag === "ready" || state._tag === "loading" ? null : kinDealsNotRead(state);
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          {state._tag === "loading" ? (
            <KinWorkRowSkeletons />
          ) : state._tag !== "ready" ? (
            notRead !== null || state._tag !== "failed" ? (
              <KinWorkNotice {...(notRead ?? KIN_DEALS.refused)} />
            ) : (
              <KinLoadFailed what={KIN_DEALS.loadFailed} cause={state.cause} onRetry={refresh} />
            )
          ) : state.value.deals.length === 0 ? (
            <p className="text-sm text-muted-foreground">{KIN_MARKETING.dealsEmpty}</p>
          ) : (
            <ul className="-mx-2 flex flex-col">
              {state.value.deals.map((deal) => (
                <li key={deal.key}>
                  <KinDealRowButton
                    row={kinDealRow(deal, props.directory.names, now)}
                    selected={false}
                    onOpen={() => props.onOpen(deal.key)}
                  />
                </li>
              ))}
              {state.value.more === 0 ? null : (
                <li className="px-2 py-1 text-xs text-muted-foreground">{state.value.more} more</li>
              )}
            </ul>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={props.onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

const ME = "me";

/**
 * New deal: what, for whom, how much, when, which stage, who looks after it, and its first next
 * step, or an explicit "None yet".
 */
export function KinDealNewDialog(
  props: KinWorkTarget & {
    /** Fixed from a client's page; picked from the Deals tab. */
    readonly party: KinWorkRef | null;
    readonly choices: KinWorkChoices;
    readonly directory: KinWorkDirectory;
    readonly onAdded: (key: KinRecordKey) => void;
    readonly onClose: () => void;
  },
) {
  const ownerLevel = useKinOwnerLevel(props.environmentId);
  const named = useKinSectionNamed(props.environmentId);
  const home = useKinHomeCurrency(props);
  const send = useKinDealSend(props);
  const [requestId] = useState(randomUUID);
  const [party, setParty] = useState<KinWorkRef | null>(props.party);
  const [title, setTitle] = useState("");
  const [value, setValue] = useState("");
  const [notes, setNotes] = useState("");
  const [expected, setExpected] = useState("");
  const stagesRead = useKinDealStages(props).state;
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
  const read = kinDealValueRead(value, home, useMessages());
  const { money } = read;
  const moneyBad = read.bad;
  const stepHint = kinDealStepHint(step, noneYet);
  const canSave = party !== null && title.trim() !== "" && !moneyBad && stepHint === undefined;
  const people = [...props.directory.names.people.entries()].filter(
    ([id]) => id !== props.directory.names.me,
  );
  const save = async () => {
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
      ...(owner === ME ? {} : { owner: { _tag: "person", personId: owner as KinPersonId } }),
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
    props.onAdded(outcome.value.deal.key);
  };
  return (
    <FormShell
      title={KIN_DEALS.newDeal}
      submit={KIN_DEALS.add}
      saving={busy}
      canSave={canSave}
      problem={problem === null ? null : { kind: "invalid", text: problem }}
      waitsOn={stepHint === undefined ? undefined : ids.step}
      onOpenExisting={() => {}}
      onSave={() => void save()}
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
        <KinPlaceCombobox
          target={props}
          noun="client"
          label={named(KIN_DEALS.clientField)}
          value={party}
          choices={props.choices.clients}
          onChange={setParty}
        />
      )}
      <Field id={ids.title} label={KIN_DEALS.what}>
        <Textarea
          id={ids.title}
          autoFocus
          rows={1}
          maxLength={280}
          placeholder={KIN_DEALS.whatPlaceholder}
          value={title}
          onKeyDown={oneParagraph}
          onChange={(event) => setTitle(event.target.value)}
        />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id={ids.value} label={KIN_DEALS.value} hint={read.hint}>
          <Input
            id={ids.value}
            placeholder={KIN_DEALS.valuePlaceholder}
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
        </Field>
        <Field id={ids.expected} label={KIN_DEALS.expected}>
          <Input
            id={ids.expected}
            type="date"
            value={expected}
            onChange={(event) => setExpected(event.target.value)}
          />
        </Field>
      </div>
      <Field id={ids.notes} label={KIN_DEALS.notes} hint={KIN_DEALS.notesHint}>
        <Textarea
          id={ids.notes}
          rows={2}
          maxLength={4_000}
          placeholder={KIN_DEALS.notesPlaceholder}
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
        />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field id={ids.stage} label={KIN_DEALS.stage}>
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
          <Field id={ids.owner} label={KIN_DEALS.lookedAfterBy}>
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
      <Field id={ids.source} label={KIN_DEALS.cameFrom}>
        <Input
          id={ids.source}
          maxLength={120}
          value={source}
          onChange={(event) => setSource(event.target.value)}
        />
      </Field>
      <Field id={ids.step} label={KIN_DEALS.nextStep} hint={stepHint}>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            id={ids.step}
            className="min-w-40 flex-1"
            disabled={noneYet || busy}
            maxLength={280}
            value={step}
            onChange={(event) => setStep(event.target.value)}
          />
          <KinDealStepDay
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
        <Label htmlFor={ids.none}>{KIN_DEALS.noneYet}</Label>
      </div>
    </FormShell>
  );
}
