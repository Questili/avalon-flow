import { useGT, useMessages } from "gt-react";
import { AVALON_PROMISES } from "@t3tools/client-runtime/avalon/avalonPromises";
import { AVALON_WORK_COPY } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import {
  avalonWorkDayOf,
  avalonWorkName,
  avalonWorkPrincipalKey,
  avalonWorkSamePrincipal,
  type AvalonWorkRef,
} from "@t3tools/client-runtime/avalon/avalonWork";
import {
  AVALON_CLIENTS,
  avalonClientPrivateNote,
  avalonFormDayText,
  AVALON_PROJECT_PEOPLE,
  AVALON_PROJECTS,
} from "@t3tools/client-runtime/avalon/avalonWorkClients";
import {
  AVALON_WORK_FORM_COPY,
  avalonFormTyped,
  AVALON_WORK_FORM_LIMITS,
  AVALON_GST_STATE_NAMES,
  avalonClientCreateInput,
  avalonClientDraftCheck,
  avalonClientDraftOf,
  avalonClientDraftWithGstin,
  avalonClientNamesake,
  avalonClientGstinNote,
  avalonIndiaFields,
  avalonClientUpdateInput,
  avalonContactCreateInput,
  avalonContactDetailAdd,
  avalonContactDetailCanAdd,
  avalonContactDetailRemove,
  avalonContactDetailSet,
  avalonContactDraftCheck,
  avalonContactDetailWrong,
  avalonContactDraftOf,
  avalonContactProblemField,
  avalonContactUpdateInput,
  AVALON_PROJECT_BILLING_LABELS,
  avalonProjectBillingFields,
  avalonProjectCreateInput,
  avalonProjectDraftCheck,
  avalonProjectDraftOf,
  avalonProjectUpdateInput,
  avalonWorkFormMoved,
  avalonWorkSend,
  type AvalonClientDraftKind,
  type AvalonWorkFormProblem,
  avalonClientKindsShown,
} from "@t3tools/client-runtime/avalon/avalonWorkForms";
import type {
  AvalonContact,
  AvalonPartyDetail,
  AvalonProjectDetail,
  AvalonRecordKey,
  AvalonWorkPrincipal,
} from "@t3tools/contracts";
import { CalendarIcon, PlusIcon, XIcon } from "lucide-react";
import { useId, useRef, useState } from "react";

import { weekStartsOn } from "../timestampFormat";
import { Alert, AlertDescription } from "../components/ui/alert";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Calendar } from "../components/ui/calendar";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Switch } from "../components/ui/switch";
import { Textarea } from "../components/ui/textarea";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { randomUUID } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAtomCommand } from "../state/use-atom-command";
import { AvalonCountryFirstField } from "./AvalonCountryFirst";
import { useAvalonRoutedFormDiscard } from "./AvalonFormDiscard";
import { useAvalonCompanyCountry, useAvalonHomeCurrency } from "./useAvalonMoney.ts";
import { AvalonProjectPeoplePicker } from "./AvalonProjectPeople";
import { AvalonWorkPrivateMark, AvalonWorkProblem } from "./AvalonWorkParts";
import { avalonClient } from "./avalonClient";
import { AvalonPlaceCombobox } from "./AvalonPlaceCombobox";
import { avalonHostConnected } from "./useAvalonHost";
import { useAvalonOwnerLevel, useAvalonPlaceReach } from "./useAvalonOwnerLevel";
import {
  avalonWorkChoicesAtom,
  useAvalonWorkForm,
  type AvalonWorkChoices,
  type AvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./useAvalonWork";
import { useAvalonSectionNamed, useAvalonSectionWords, useAvalonShell } from "./useAvalonShell";
import { useAvalonProspectsShown } from "./useAvalonSpace";

const COPY = AVALON_WORK_FORM_COPY;

// The problem line is last in a scrolling form: on a short screen it appears below the fold.
// Module-level so React calls it once per mount, not on every render.
const bringIntoView = (node: HTMLElement | null) => node?.scrollIntoView({ block: "nearest" });

export function FormShell(props: {
  readonly title: string;
  readonly submit: string;
  readonly saving: boolean;
  readonly canSave: boolean;
  readonly problem: AvalonWorkFormProblem | null;
  readonly onOpenExisting: (key: AvalonRecordKey) => void;
  /** Call `leave` once it saved, so moving on doesn't ask about what is no longer unsaved. */
  readonly onSave: (leave: () => void) => void;
  readonly onClose: () => void;
  /** Something else the form can do, on the far side from Save. */
  readonly aside?: React.ReactNode;
  /** The field whose hint says why Save waits, read with the button. */
  readonly waitsOn?: string | undefined;
  /** Something typed and not saved: closing asks before it is thrown away. */
  readonly typed: boolean;
  readonly children: React.ReactNode;
}) {
  const { close, ask, release } = useAvalonRoutedFormDiscard(props.typed, props.onClose);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !props.saving) close();
      }}
    >
      <DialogPopup className="max-w-lg">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            props.onSave(release);
          }}
        >
          <DialogHeader>
            <DialogTitle>{props.title}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              {props.children}
              {props.problem === null ? null : (
                <div key={props.problem.text} ref={bringIntoView}>
                  <AvalonWorkProblem
                    problem={props.problem}
                    onOpenExisting={props.onOpenExisting}
                  />
                </div>
              )}
            </div>
          </DialogPanel>
          <DialogFooter>
            {props.aside === undefined ? null : <div className="me-auto">{props.aside}</div>}
            <Button type="button" variant="outline" disabled={props.saving} onClick={close}>
              {COPY.cancel}
            </Button>
            <Button
              type="submit"
              disabled={!props.canSave || props.saving}
              aria-busy={props.saving}
              aria-describedby={
                props.waitsOn === undefined ? undefined : fieldHintId(props.waitsOn)
              }
            >
              {props.submit}
            </Button>
          </DialogFooter>
        </form>
        {ask}
      </DialogPopup>
    </Dialog>
  );
}

const fieldHintId = (id: string) => `${id}-hint`;

/** One labelled field, with what someone else changed it to while the owner was typing. */
/** A one-paragraph field that wraps as it grows: Return submits the form, as in a one-line field. */
export function oneParagraph(event: React.KeyboardEvent<HTMLTextAreaElement>) {
  if (
    event.key !== "Enter" ||
    event.shiftKey ||
    event.nativeEvent.isComposing ||
    event.keyCode === 229
  )
    return;
  event.preventDefault();
  event.currentTarget.form?.requestSubmit();
}

/** A day picked from the calendar and written as words, so "01/12" never reads two ways. */
function AvalonDayField(props: {
  readonly id: string;
  readonly value: string | null;
  readonly disabled?: boolean;
  readonly onChange: (day: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const { value } = props;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            id={props.id}
            type="button"
            variant="outline"
            {...(props.disabled === undefined ? {} : { disabled: props.disabled })}
          />
        }
      >
        <CalendarIcon aria-hidden />
        <span className="min-w-0 flex-1 truncate text-start">
          {value === null ? AVALON_WORK_COPY.pickDate : avalonFormDayText(value)}
        </span>
      </PopoverTrigger>
      <PopoverPopup align="start" touchBackdrop>
        <Calendar
          mode="single"
          {...(weekStartsOn === undefined ? {} : { weekStartsOn })}
          selected={value === null ? undefined : new Date(`${value}T00:00:00`)}
          {...(value === null ? {} : { defaultMonth: new Date(`${value}T00:00:00`) })}
          onSelect={(date) => {
            setOpen(false);
            props.onChange(date === undefined ? null : avalonWorkDayOf(date));
          }}
        />
        {value === null ? null : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setOpen(false);
              props.onChange(null);
            }}
          >
            {AVALON_WORK_COPY.noDate}
          </Button>
        )}
      </PopoverPopup>
    </Popover>
  );
}

export function Field(props: {
  readonly id: string;
  readonly label: string;
  readonly isPrivate?: boolean;
  readonly hint?: string | undefined;
  readonly moved?: string | undefined;
  readonly children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5">
        <Label htmlFor={props.id}>{props.label}</Label>
        {props.isPrivate ? <AvalonWorkPrivateMark /> : null}
      </div>
      {props.children}
      {props.hint === undefined ? null : (
        <p id={fieldHintId(props.id)} className="text-xs text-muted-foreground">
          {props.hint}
        </p>
      )}
      {props.moved === undefined ? null : (
        <p className="whitespace-pre-wrap text-xs text-muted-foreground">
          {AVALON_WORK_COPY.nowSays(props.moved.trim() || "nothing")}
        </p>
      )}
    </div>
  );
}

/** A contact's emails or phones: the first is the main one, each after it can be taken off. */
function ContactDetails(props: {
  readonly id: string;
  readonly kind: "email" | "phone";
  readonly values: ReadonlyArray<string>;
  readonly moved?: ReadonlyArray<string> | undefined;
  /** What the form refused, said here when it is about these. */
  readonly problem: AvalonWorkFormProblem | null;
  readonly onChange: (next: ReadonlyArray<string>) => void;
}) {
  const { values, onChange } = props;
  const refused = avalonContactProblemField(props.problem) === props.kind ? props.problem : null;
  const wrong = (value: string) => refused !== null && avalonContactDetailWrong(props.kind, value);
  const email = props.kind === "email";
  const label = email ? COPY.contact.email : COPY.contact.phone;
  return (
    <Field id={props.id} label={label} isPrivate moved={props.moved?.join(", ")}>
      {values.map((value, at) => (
        // oxlint-disable-next-line react/no-array-index-key -- typed text has no identity besides its place, and blanks repeat
        <div key={at} className="flex items-center gap-1.5">
          <div className="min-w-0 flex-1">
            <Input
              id={at === 0 ? props.id : undefined}
              aria-label={at === 0 ? undefined : `${label} ${at + 1}`}
              // The shared rule decides, so a stored address the browser rejects can still be saved unchanged.
              {...(email
                ? { type: "text", inputMode: "email", autoCapitalize: "none", spellCheck: false }
                : { type: "tel" })}
              value={value}
              aria-invalid={wrong(value) || undefined}
              aria-describedby={wrong(value) ? `${props.id}-problem` : undefined}
              maxLength={AVALON_WORK_FORM_LIMITS.short}
              autoComplete="off"
              autoFocus={at > 0 && value === "" && at === values.length - 1}
              onChange={(event) => onChange(avalonContactDetailSet(values, at, event.target.value))}
            />
          </div>
          {at === 0 ? null : (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={`${email ? COPY.contact.removeEmail : COPY.contact.removePhone}: ${value.trim() || `${label} ${at + 1}`}`}
              onClick={() => onChange(avalonContactDetailRemove(values, at))}
            >
              <XIcon />
            </Button>
          )}
        </div>
      ))}
      {refused === null ? null : (
        <p
          id={`${props.id}-problem`}
          role="alert"
          ref={bringIntoView}
          className="text-xs text-destructive-foreground"
        >
          {refused.text}
        </p>
      )}
      {avalonContactDetailCanAdd(values) ? (
        <div>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => onChange(avalonContactDetailAdd(values))}
          >
            <PlusIcon />
            {email ? COPY.contact.addEmail : COPY.contact.addPhone}
          </Button>
        </div>
      ) : null}
    </Field>
  );
}

export function PrivateSwitch(props: {
  readonly label: string;
  readonly note: string;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-0.5">
        <Label htmlFor={id}>{props.label}</Label>
        <p className="text-xs text-muted-foreground">{props.note}</p>
      </div>
      <Switch
        id={id}
        checked={props.checked}
        disabled={props.disabled}
        onCheckedChange={props.onChange}
      />
    </div>
  );
}

const NO_PLACE = "none";
const ABROAD = "abroad";

/**
 * A prospect, client or vendor, new or being edited. A teammate (Clients on) adds prospects and
 * changes the name, notes, where it came from and tags; terms, tax and Keep private stay the owner
 * level's, and the host checks the same.
 */
export function AvalonClientDialog(
  props: AvalonWorkTarget & {
    readonly editing: AvalonPartyDetail | null;
    /** What a new one starts as. */
    readonly start?: AvalonClientDraftKind;
    /** Leaves out what only the owner level changes; a teammate's by default. */
    readonly member?: boolean;
    /** Who stops seeing it once kept private (`AvalonPartyPage.privateHides`). */
    readonly privateHides?: ReadonlyArray<string> | undefined;
    readonly onSaved: (key: AvalonRecordKey) => void;
    readonly onOpenExisting: (key: AvalonRecordKey) => void;
    readonly onClose: () => void;
  },
) {
  // The company's own word for Clients, in the form's title, buttons and choices.
  const COPY = useAvalonSectionWords(props.environmentId, AVALON_WORK_FORM_COPY);
  const m = useMessages();
  const named = useAvalonSectionNamed(props.environmentId);
  const { environmentId, orgId, editing } = props;
  const shell = useAvalonShell(environmentId);
  const india = avalonIndiaFields(useAvalonCompanyCountry(props));
  const ownerLevel = useAvalonOwnerLevel(environmentId);
  const member = props.member ?? !ownerLevel;
  const prospects = useAvalonProspectsShown(props);
  const create = useAtomCommand(avalonClient.workClientCreate, { reportFailure: false });
  const update = useAtomCommand(avalonClient.workClientUpdate, { reportFailure: false });
  // One id for the form's life: trying again after a dropped answer never adds a second client.
  const [requestId] = useState(randomUUID);
  const [key] = useState(() => editing?.key ?? null);
  const { state, form } = useAvalonWorkForm(environmentId, {
    noun: "client",
    start: avalonClientDraftOf(
      editing ?? undefined,
      member ? "prospect" : (props.start ?? "client"),
    ),
    editing: editing === null ? null : { key: editing.key, rev: editing.rev },
    latest: editing === null ? null : avalonClientDraftOf(editing),
    nameOf: (draft) => draft.name,
    check: (draft) => avalonClientDraftCheck(draft, { india, shell }),
    send: (change) =>
      change.type === "create"
        ? create({
            environmentId,
            input: {
              orgId,
              ...avalonClientCreateInput(change.draft, { india }),
              clientRequestId: requestId,
            },
          })
        : update({
            environmentId,
            input: {
              orgId,
              key: change.key,
              rev: change.rev,
              ...avalonClientUpdateInput(change.changed, { india }),
            },
          }),
    reread: () => {
      if (key !== null)
        appAtomRegistry.refresh(avalonClient.workClient({ environmentId, input: { orgId, key } }));
    },
  });
  const { draft } = state;
  const namesake = avalonClientNamesake(state, m);
  const moved = avalonWorkFormMoved(state);
  const ids = {
    name: useId(),
    nickname: useId(),
    terms: useId(),
    address: useId(),
    gstin: useId(),
    place: useId(),
    country: useId(),
    notes: useId(),
    source: useId(),
    tags: useId(),
    contactName: useId(),
    contactRole: useId(),
    contactEmail: useId(),
    contactPhone: useId(),
  };
  // A teammate's own entry is any of the three; its terms and tax stay the owner level's.
  const kinds = avalonClientKindsShown(["prospect", "client", "vendor"], prospects, draft.kind);
  const kindLabel: Record<AvalonClientDraftKind, string> = {
    prospect: COPY.party.kindProspect,
    client: COPY.party.kindClient,
    vendor: COPY.party.kindVendor,
  };
  const newProspect = editing === null && draft.kind === "prospect";
  // A new client asks for its name, type and main contact; the rest waits behind More details.
  const [more, setMore] = useState(editing !== null);
  const kindChoice = (
    <div className="flex flex-col gap-1.5">
      <Label>{COPY.party.kind}</Label>
      <ToggleGroup
        aria-label={COPY.party.kind}
        value={[draft.kind]}
        disabled={state.saving}
        onValueChange={(value) => {
          const kind = kinds.find((one) => one === value[0]);
          if (kind !== undefined) form.edit({ kind, distinctFrom: null });
        }}
      >
        {kinds.map((kind) => (
          <Toggle key={kind} value={kind}>
            {kindLabel[kind]}
          </Toggle>
        ))}
      </ToggleGroup>
    </div>
  );
  // Said on the field itself: on the owner's long form the problem line sits below the fold.
  const nameMissing = state.problem?.text === COPY.party.contactNameMissing;
  const gstinNote = avalonClientGstinNote(draft);
  const place = draft.abroad ? ABROAD : draft.placeOfSupply || NO_PLACE;
  const save = async (leave: () => void) => {
    const outcome = await form.save();
    if (!outcome.saved) return;
    appAtomRegistry.refresh(avalonWorkChoicesAtom(props));
    const saved = outcome.value?.key ?? key;
    leave();
    if (saved !== null) {
      appAtomRegistry.refresh(
        avalonClient.workClient({ environmentId, input: { orgId, key: saved } }),
      );
      props.onSaved(saved);
    }
  };
  return (
    <FormShell
      title={
        editing !== null
          ? COPY.party.editTitle
          : newProspect
            ? COPY.party.prospectTitle
            : COPY.party.newTitle
      }
      submit={
        editing !== null
          ? COPY.save
          : newProspect
            ? named(AVALON_CLIENTS.addProspect)
            : COPY.party.add
      }
      saving={state.saving}
      canSave={draft.name.trim() !== "" && namesake?.confirmed !== false}
      problem={
        nameMissing ||
        avalonContactProblemField(state.problem) !== null ||
        (namesake !== null && state.problem?.kind === "duplicate")
          ? null
          : state.problem
      }
      onOpenExisting={props.onOpenExisting}
      onSave={(leave) => void save(leave)}
      onClose={props.onClose}
      typed={avalonFormTyped(state.from, draft)}
    >
      <Field id={ids.name} label={COPY.party.name} moved={moved.name}>
        <Input
          id={ids.name}
          value={draft.name}
          disabled={state.saving}
          maxLength={AVALON_WORK_FORM_LIMITS.name}
          autoComplete="off"
          autoFocus
          onChange={(event) => form.edit({ name: event.target.value, distinctFrom: null })}
        />
      </Field>
      {namesake === null ? null : (
        <div ref={bringIntoView} className="flex flex-col gap-3">
          {state.problem?.kind === "duplicate" ? (
            <AvalonWorkProblem problem={state.problem} />
          ) : null}
          {namesake.matches.map((match) => (
            <Button
              key={match.key}
              type="button"
              variant="outline"
              onClick={() => props.onOpenExisting(match.key)}
            >
              <span className="truncate">{match.label}</span>
            </Button>
          ))}
          <PrivateSwitch
            label={named(namesake.label)}
            note={namesake.note}
            checked={namesake.confirmed}
            disabled={state.saving}
            onChange={(checked) => form.edit({ distinctFrom: checked ? namesake.key : null })}
          />
        </div>
      )}
      <Field id={ids.nickname} label={m(COPY.party.nickname)} moved={moved.nickname}>
        <Input
          id={ids.nickname}
          value={draft.nickname}
          disabled={state.saving}
          placeholder={m(COPY.party.nicknameExample)}
          maxLength={AVALON_WORK_FORM_LIMITS.name}
          autoComplete="off"
          onChange={(event) => form.edit({ nickname: event.target.value })}
        />
      </Field>
      {kinds.length === 0 || editing !== null ? null : kindChoice}
      {editing !== null ? null : (
        <fieldset className="flex flex-col gap-4">
          <legend className="mb-1 text-base/4.5 font-medium text-foreground sm:text-sm/4">
            {COPY.party.contact}
          </legend>
          <p className="text-xs text-muted-foreground">{COPY.party.contactHint}</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id={ids.contactName} label={COPY.party.contactName}>
              <Input
                id={ids.contactName}
                value={draft.contactName}
                maxLength={AVALON_WORK_FORM_LIMITS.name}
                autoComplete="off"
                aria-invalid={nameMissing || undefined}
                aria-describedby={nameMissing ? `${ids.contactName}-problem` : undefined}
                onChange={(event) => form.edit({ contactName: event.target.value })}
              />
              {nameMissing ? (
                <p
                  id={`${ids.contactName}-problem`}
                  role="alert"
                  ref={bringIntoView}
                  className="text-xs text-destructive-foreground"
                >
                  {COPY.party.contactNameMissing}
                </p>
              ) : null}
            </Field>
            <Field id={ids.contactRole} label={COPY.contact.role}>
              <Input
                id={ids.contactRole}
                value={draft.contactRole}
                maxLength={AVALON_WORK_FORM_LIMITS.short}
                autoComplete="off"
                onChange={(event) => form.edit({ contactRole: event.target.value })}
              />
            </Field>
            <ContactDetails
              id={ids.contactEmail}
              kind="email"
              problem={state.problem}
              values={draft.contactEmails}
              onChange={(contactEmails) => form.edit({ contactEmails })}
            />
            <ContactDetails
              id={ids.contactPhone}
              kind="phone"
              problem={state.problem}
              values={draft.contactPhones}
              onChange={(contactPhones) => form.edit({ contactPhones })}
            />
          </div>
          <p className="-mt-2 text-xs text-muted-foreground">{COPY.contact.detailsHint}</p>
        </fieldset>
      )}
      {more ? null : (
        <div>
          <Button type="button" size="xs" variant="ghost" onClick={() => setMore(true)}>
            <PlusIcon />
            {COPY.party.moreDetails}
            <span className="text-muted-foreground">
              {member ? COPY.party.moreDetailsTeammate : COPY.party.moreDetailsSummary}
            </span>
          </Button>
        </div>
      )}
      {!more || kinds.length === 0 || editing === null ? null : kindChoice}
      {!more ? null : (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id={ids.source} label={COPY.party.source} moved={moved.source}>
            <Input
              id={ids.source}
              value={draft.source}
              placeholder={COPY.party.sourcePlaceholder}
              autoComplete="off"
              onChange={(event) => form.edit({ source: event.target.value })}
            />
          </Field>
          <Field id={ids.tags} label={COPY.party.tags} moved={moved.tags}>
            <Input
              id={ids.tags}
              value={draft.tags}
              placeholder={COPY.party.tagsPlaceholder}
              autoComplete="off"
              onChange={(event) => form.edit({ tags: event.target.value })}
            />
          </Field>
        </div>
      )}
      {member || !more ? null : (
        <>
          <Field
            id={ids.terms}
            label={COPY.party.terms}
            isPrivate
            hint={COPY.party.termsHint}
            moved={moved.terms}
          >
            <Textarea
              id={ids.terms}
              rows={2}
              value={draft.terms}
              maxLength={AVALON_WORK_FORM_LIMITS.notes}
              placeholder={COPY.party.termsPlaceholder}
              onChange={(event) => form.edit({ terms: event.target.value })}
            />
          </Field>
          <Field
            id={ids.address}
            label={COPY.party.address}
            hint={COPY.party.addressHint}
            moved={moved.address}
          >
            <Textarea
              id={ids.address}
              rows={3}
              value={draft.address}
              maxLength={500}
              placeholder={COPY.party.addressPlaceholder}
              onChange={(event) => form.edit({ address: event.target.value })}
            />
          </Field>
          {india ? (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  id={ids.gstin}
                  label={COPY.party.gstin}
                  hint={COPY.party.gstinHint}
                  moved={moved.gstin}
                >
                  <Input
                    id={ids.gstin}
                    value={draft.gstin}
                    maxLength={20}
                    autoComplete="off"
                    autoCapitalize="characters"
                    spellCheck={false}
                    onChange={(event) => {
                      const next = avalonClientDraftWithGstin(draft, event.target.value);
                      form.edit({ gstin: next.gstin, placeOfSupply: next.placeOfSupply });
                    }}
                  />
                </Field>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={ids.place}>{COPY.party.place}</Label>
                  <Select
                    value={place}
                    onValueChange={(value) =>
                      form.edit(
                        value === ABROAD
                          ? { abroad: true, placeOfSupply: "" }
                          : {
                              abroad: false,
                              placeOfSupply: value === NO_PLACE ? "" : String(value),
                            },
                      )
                    }
                  >
                    <SelectTrigger id={ids.place} className="w-full min-w-0">
                      <SelectValue>
                        {draft.abroad
                          ? COPY.party.placeAbroad
                          : draft.placeOfSupply || COPY.party.placeNone}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup alignItemWithTrigger={false}>
                      <SelectItem value={NO_PLACE}>{COPY.party.placeNone}</SelectItem>
                      {AVALON_GST_STATE_NAMES.map((name) => (
                        <SelectItem key={name} value={name}>
                          {name}
                        </SelectItem>
                      ))}
                      <SelectItem value={ABROAD}>{COPY.party.placeAbroad}</SelectItem>
                    </SelectPopup>
                  </Select>
                  {moved.placeOfSupply === undefined ? null : (
                    <p className="text-xs text-muted-foreground">
                      {AVALON_WORK_COPY.nowSays(moved.placeOfSupply.trim() || COPY.party.placeNone)}
                    </p>
                  )}
                </div>
              </div>
              {draft.abroad ? (
                <Field id={ids.country} label={COPY.party.country}>
                  <Input
                    id={ids.country}
                    value={draft.placeOfSupply}
                    maxLength={60}
                    autoComplete="off"
                    onChange={(event) => form.edit({ placeOfSupply: event.target.value })}
                  />
                </Field>
              ) : null}
              {gstinNote === null ? (
                <p className="-mt-2 text-xs text-muted-foreground">{COPY.party.placeHint}</p>
              ) : (
                <Alert variant="warning">
                  <AlertDescription>{gstinNote}</AlertDescription>
                </Alert>
              )}
            </>
          ) : (
            <Field
              id={ids.gstin}
              label={COPY.party.taxNumber}
              hint={COPY.party.taxNumberHint}
              moved={moved.gstin}
            >
              <Input
                id={ids.gstin}
                value={draft.gstin}
                maxLength={100}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => form.edit({ gstin: event.target.value })}
              />
            </Field>
          )}
          <PrivateSwitch
            label={COPY.party.accountsForTax}
            note={COPY.party.accountsForTaxHint}
            checked={draft.accountsForTax}
            disabled={state.saving}
            onChange={(accountsForTax) => form.edit({ accountsForTax })}
          />
        </>
      )}
      {!more ? null : (
        <Field id={ids.notes} label={COPY.party.notes} moved={moved.notes}>
          <Textarea
            id={ids.notes}
            rows={3}
            value={draft.notes}
            maxLength={AVALON_WORK_FORM_LIMITS.notes}
            placeholder={COPY.party.notesPlaceholder}
            onChange={(event) => form.edit({ notes: event.target.value })}
          />
        </Field>
      )}
      {member ? (
        <p className="text-xs text-muted-foreground">{COPY.party.memberHint}</p>
      ) : !more ? null : (
        <PrivateSwitch
          label={AVALON_CLIENTS.visibleLabel}
          note={named(
            avalonClientPrivateNote({
              private: draft.private,
              wasPrivate: editing?.sensitive ?? false,
              hides: props.privateHides,
            }),
          )}
          checked={!draft.private}
          disabled={state.saving}
          onChange={(visible) => form.edit({ private: !visible })}
        />
      )}
    </FormShell>
  );
}

/** Someone to reach at a client, new or being edited. */
export function AvalonContactDialog(
  props: AvalonWorkTarget & {
    readonly party: AvalonWorkRef;
    readonly editing: AvalonContact | null;
    /** Who gets the invoices is the owner level's to choose. */
    readonly owner: boolean;
    readonly onSaved: () => void;
    readonly onClose: () => void;
  },
) {
  const { environmentId, orgId, editing, party } = props;
  const m = useMessages();
  const create = useAtomCommand(avalonClient.workContactCreate, { reportFailure: false });
  const update = useAtomCommand(avalonClient.workContactUpdate, { reportFailure: false });
  const [requestId] = useState(randomUUID);
  const [aside, setAside] = useState<{
    readonly busy: boolean;
    readonly problem: AvalonWorkFormProblem | null;
  }>({ busy: false, problem: null });
  const { state, form } = useAvalonWorkForm(environmentId, {
    noun: "contact",
    start: avalonContactDraftOf(editing ?? undefined),
    editing: editing === null ? null : { key: editing.key, rev: editing.rev },
    latest: editing === null ? null : avalonContactDraftOf(editing),
    nameOf: (draft) => draft.name,
    check: avalonContactDraftCheck,
    send: (change) =>
      change.type === "create"
        ? create({
            environmentId,
            input: {
              orgId,
              party: party.key,
              ...avalonContactCreateInput(change.draft),
              clientRequestId: requestId,
            },
          })
        : update({
            environmentId,
            input: {
              orgId,
              key: change.key,
              rev: change.rev,
              ...avalonContactUpdateInput(change.changed),
            },
          }),
    reread: () =>
      appAtomRegistry.refresh(
        avalonClient.workClient({ environmentId, input: { orgId, key: party.key } }),
      ),
  });
  const { draft } = state;
  const moved = avalonWorkFormMoved(state);
  const ids = {
    name: useId(),
    role: useId(),
    email: useId(),
    phone: useId(),
    notes: useId(),
  };
  const save = async (leave: () => void) => {
    if (!(await form.save()).saved) return;
    leave();
    props.onSaved();
  };
  // Someone who has moved on stays in the history; they just stop being someone to reach.
  const setActive = async (contact: AvalonContact, active: boolean) => {
    setAside({ busy: true, problem: null });
    const outcome = await avalonWorkSend({
      online: () => avalonHostConnected(environmentId),
      send: () =>
        update({
          environmentId,
          input: { orgId, key: contact.key, rev: contact.rev, active },
        }),
      noun: "contact",
      name: contact.name,
      own: contact.key,
    });
    setAside({ busy: false, problem: outcome.ok ? null : outcome.problem });
    if (outcome.ok) props.onSaved();
  };
  return (
    <FormShell
      title={editing === null ? COPY.contact.newTitle : COPY.contact.editTitle}
      submit={editing === null ? COPY.contact.add : COPY.save}
      saving={state.saving || aside.busy}
      canSave={draft.name.trim() !== ""}
      problem={
        avalonContactProblemField(state.problem) === null ? (state.problem ?? aside.problem) : null
      }
      // Two people at one client can't share a name; the one there is on this same page.
      onOpenExisting={props.onClose}
      typed={avalonFormTyped(state.from, draft)}
      {...(editing === null
        ? {}
        : {
            aside: (
              <Button
                type="button"
                variant="ghost"
                disabled={state.saving || aside.busy}
                onClick={() => void setActive(editing, !editing.active)}
              >
                {editing.active ? COPY.contact.remove : COPY.contact.restore}
              </Button>
            ),
          })}
      onSave={(leave) => void save(leave)}
      onClose={props.onClose}
    >
      <Field id={ids.name} label={COPY.contact.name} moved={moved.name}>
        <Input
          id={ids.name}
          value={draft.name}
          maxLength={AVALON_WORK_FORM_LIMITS.name}
          autoComplete="off"
          autoFocus
          onChange={(event) => form.edit({ name: event.target.value })}
        />
      </Field>
      <Field id={ids.role} label={COPY.contact.role} moved={moved.role}>
        <Input
          id={ids.role}
          value={draft.role}
          maxLength={AVALON_WORK_FORM_LIMITS.short}
          autoComplete="off"
          onChange={(event) => form.edit({ role: event.target.value })}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <ContactDetails
          id={ids.email}
          kind="email"
          problem={state.problem}
          values={draft.emails}
          moved={moved.emails}
          onChange={(emails) => form.edit({ emails })}
        />
        <ContactDetails
          id={ids.phone}
          kind="phone"
          problem={state.problem}
          values={draft.phones}
          moved={moved.phones}
          onChange={(phones) => form.edit({ phones })}
        />
      </div>
      <p className="text-xs text-muted-foreground">{COPY.contact.detailsHint}</p>
      {props.owner ? (
        <PrivateSwitch
          label={m(COPY.contact.billing)}
          note={m(COPY.contact.billingNote)}
          checked={draft.billing === true}
          disabled={state.saving || (editing !== null && !editing.active)}
          onChange={(billing) => form.edit({ billing })}
        />
      ) : null}
      <Field id={ids.notes} label={COPY.contact.notes} moved={moved.notes}>
        <Textarea
          id={ids.notes}
          rows={2}
          value={draft.notes}
          maxLength={AVALON_WORK_FORM_LIMITS.notes}
          placeholder={COPY.contact.notesPlaceholder}
          onChange={(event) => form.edit({ notes: event.target.value })}
        />
      </Field>
    </FormShell>
  );
}

const NO_BILLING = "none";

/** A project, new or being edited. Its health is worked out by the host, so there is none here. */
export function AvalonProjectDialog(
  props: AvalonWorkTarget & {
    readonly detailsOnly?: boolean;
    readonly editing: {
      readonly project: AvalonProjectDetail;
      readonly targetDay: string | null;
    } | null;
    /** The client a new project is opened from. */
    readonly party: AvalonWorkRef | null;
    readonly choices: AvalonWorkChoices;
    /** Who a new project can have on it; its page changes them after. */
    readonly directory?: AvalonWorkDirectory;
    readonly onSaved: (key: AvalonRecordKey) => void;
    readonly onOpenExisting: (key: AvalonRecordKey) => void;
    readonly onClose: () => void;
  },
) {
  const { environmentId, orgId, editing, directory } = props;
  // A teammate's project is theirs to lead: its money and Keep private are the owner level's, so
  // their form leaves those out. A new one takes who is on it and a client they see.
  const ownerLevel = useAvalonOwnerLevel(environmentId);
  const detailsOnly = props.detailsOnly === true || !ownerLevel;
  // A project's notes carry its terms, which the host keeps for Money; its shared note stays.
  const reach = useAvalonPlaceReach(environmentId);
  const notesShown = ownerLevel || reach?.money === true;
  const [members, setMembers] = useState<ReadonlyArray<AvalonWorkPrincipal>>([]);
  // The form keeps the `send` it was made with, so it reads who is picked at save time.
  const picked = useRef<ReadonlyArray<AvalonWorkPrincipal>>([]);
  const pick = (next: ReadonlyArray<AvalonWorkPrincipal>) => {
    picked.current = next;
    setMembers(next);
  };
  const m = useMessages();
  const create = useAtomCommand(avalonClient.workProjectCreate, { reportFailure: false });
  const update = useAtomCommand(avalonClient.workProjectUpdate, { reportFailure: false });
  const [requestId] = useState(randomUUID);
  const [key] = useState(() => editing?.project.key ?? null);
  const home = useAvalonHomeCurrency(props);
  const { state, form } = useAvalonWorkForm(environmentId, {
    noun: "project",
    start: avalonProjectDraftOf(editing?.project, editing?.targetDay, props.party, home),
    editing: editing === null ? null : { key: editing.project.key, rev: editing.project.rev },
    latest:
      editing === null
        ? null
        : avalonProjectDraftOf(editing.project, editing.targetDay, null, home),
    nameOf: (draft) => draft.name,
    check: (draft) => avalonProjectDraftCheck(draft, m),
    send: (change) =>
      change.type === "create"
        ? create({
            environmentId,
            input: {
              orgId,
              ...avalonProjectCreateInput(change.draft),
              ...(picked.current.length === 0 ? {} : { members: picked.current }),
              clientRequestId: requestId,
            },
          })
        : update({
            environmentId,
            input: {
              orgId,
              key: change.key,
              rev: change.rev,
              ...avalonProjectUpdateInput(
                change.changed,
                change.draft.currency,
                change.draft.billing,
              ),
            },
          }),
    reread: () => {
      if (key !== null)
        appAtomRegistry.refresh(avalonClient.workProject({ environmentId, input: { orgId, key } }));
    },
  });
  const { draft } = state;
  const moved = avalonWorkFormMoved(state);
  const ids = {
    name: useId(),
    target: useId(),
    repos: useId(),
    notes: useId(),
    value: useId(),
    billableHours: useId(),
    hourlyRate: useId(),
    hourlyCap: useId(),
    agreedTotal: useId(),
    startsOn: useId(),
    renewsOn: useId(),
    noticeDays: useId(),
  };
  const save = async (leave: () => void) => {
    const outcome = await form.save();
    if (!outcome.saved) return;
    appAtomRegistry.refresh(avalonWorkChoicesAtom(props));
    const saved = outcome.value?.key ?? key;
    leave();
    if (saved !== null) props.onSaved(saved);
  };
  return (
    <FormShell
      title={editing === null ? COPY.project.newTitle : COPY.project.editTitle}
      submit={editing === null ? COPY.project.add : COPY.save}
      saving={state.saving}
      canSave={draft.name.trim() !== ""}
      problem={state.problem}
      onOpenExisting={props.onOpenExisting}
      onSave={(leave) => void save(leave)}
      onClose={props.onClose}
      typed={avalonFormTyped(state.from, draft) || members.length > 0}
    >
      <Field id={ids.name} label={COPY.project.name} moved={moved.name}>
        <Input
          id={ids.name}
          value={draft.name}
          maxLength={AVALON_WORK_FORM_LIMITS.name}
          autoComplete="off"
          autoFocus
          onChange={(event) => form.edit({ name: event.target.value })}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        {detailsOnly && editing !== null ? null : (
          <div className="flex flex-col gap-1.5">
            <AvalonPlaceCombobox
              target={{ environmentId, orgId }}
              noun="client"
              label={COPY.project.party}
              placeholder={COPY.project.noClient}
              value={draft.party}
              choices={props.choices.clients}
              onChange={(party) => form.edit({ party })}
            />
            {moved.party === undefined ? null : (
              <p className="text-xs text-muted-foreground">
                {AVALON_WORK_COPY.nowSays(moved.party?.title ?? COPY.project.noClient)}
              </p>
            )}
          </div>
        )}
        <Field id={ids.target} label={COPY.project.target} moved={moved.target ?? undefined}>
          <AvalonDayField
            id={ids.target}
            value={draft.target}
            disabled={state.saving}
            onChange={(day) => form.edit({ target: day })}
          />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {detailsOnly ? null : (
          <>
            <div className="flex flex-col gap-1.5">
              <Label>{COPY.project.billing}</Label>
              <Select
                value={draft.billing ?? NO_BILLING}
                onValueChange={(value) =>
                  form.edit({
                    billing:
                      value === "fixed" || value === "hourly" || value === "retainer"
                        ? value
                        : null,
                  })
                }
              >
                <SelectTrigger className="w-full min-w-0" aria-label={COPY.project.billing}>
                  <SelectValue>
                    {draft.billing === null
                      ? COPY.project.noBilling
                      : AVALON_PROJECT_BILLING_LABELS[draft.billing]}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup alignItemWithTrigger={false}>
                  <SelectItem value={NO_BILLING}>{COPY.project.noBilling}</SelectItem>
                  {(["fixed", "hourly", "retainer"] as const).map((kind) => (
                    <SelectItem key={kind} value={kind}>
                      {AVALON_PROJECT_BILLING_LABELS[kind]}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
            <AvalonCountryFirstField environmentId={environmentId} label={COPY.project.billing}>
              {avalonProjectBillingFields(draft.billing, m).map(({ key, label }) => (
                <Field key={key} id={ids[key]} label={label} moved={moved[key]}>
                  <Input
                    id={ids[key]}
                    value={draft[key]}
                    inputMode="decimal"
                    placeholder={
                      key === "billableHours" ? undefined : COPY.project.valuePlaceholder
                    }
                    autoComplete="off"
                    onChange={(event) => form.edit({ [key]: event.target.value })}
                  />
                </Field>
              ))}
            </AvalonCountryFirstField>
          </>
        )}
        <Field id={ids.startsOn} label={COPY.project.startsOn} moved={moved.startsOn ?? undefined}>
          <AvalonDayField
            id={ids.startsOn}
            value={draft.startsOn}
            disabled={state.saving}
            onChange={(day) => form.edit({ startsOn: day })}
          />
        </Field>
        {!detailsOnly && (draft.billing === "retainer" || draft.renewsOn !== null) ? (
          <Field
            id={ids.renewsOn}
            label={COPY.project.renewsOn}
            moved={moved.renewsOn ?? undefined}
          >
            <AvalonDayField
              id={ids.renewsOn}
              value={draft.renewsOn}
              disabled={state.saving}
              onChange={(day) => form.edit({ renewsOn: day })}
            />
          </Field>
        ) : null}
        {detailsOnly || draft.renewsOn === null ? null : (
          <Field
            id={ids.noticeDays}
            label={AVALON_PROMISES.noticeDays}
            hint={AVALON_PROMISES.noticeDaysHint}
            moved={moved.noticeDays ?? undefined}
          >
            <Input
              id={ids.noticeDays}
              inputMode="numeric"
              value={draft.noticeDays}
              onChange={(event) => form.edit({ noticeDays: event.target.value })}
            />
          </Field>
        )}
      </div>
      {/* Who is on a new project is its maker's to say, a teammate's too. */}
      {editing === null && directory !== undefined && props.detailsOnly !== true ? (
        <div className="flex flex-col gap-1.5">
          <Label>{AVALON_PROJECTS.people}</Label>
          <div className="flex flex-wrap items-center gap-1.5">
            {members.map((who) => {
              const name = avalonWorkName(who, directory.names);
              return (
                <Badge key={avalonWorkPrincipalKey(who)} variant="outline">
                  {name}
                  <button
                    type="button"
                    aria-label={AVALON_PROJECT_PEOPLE.remove(name)}
                    disabled={state.saving}
                    onClick={() =>
                      pick(members.filter((one) => !avalonWorkSamePrincipal(one, who)))
                    }
                    className="rounded-sm outline-none ring-ring focus-visible:ring-2 focus-visible:ring-inset"
                  >
                    <XIcon aria-hidden className="size-3" />
                  </button>
                </Badge>
              );
            })}
            <Popover>
              <PopoverTrigger
                render={<Button type="button" size="sm" variant="ghost" disabled={state.saving} />}
              >
                <PlusIcon />
                {AVALON_PROJECT_PEOPLE.add}
              </PopoverTrigger>
              <PopoverPopup align="start" className="w-80" touchBackdrop>
                <div className="flex max-h-80 flex-col overflow-y-auto">
                  <AvalonProjectPeoplePicker
                    people={directory.people}
                    names={directory.names}
                    on={[]}
                    picked={members}
                    disabled={state.saving}
                    onChange={pick}
                  />
                </div>
              </PopoverPopup>
            </Popover>
          </div>
          <p className="text-xs text-muted-foreground">
            {draft.private ? AVALON_PROJECT_PEOPLE.privateDetail : AVALON_PROJECT_PEOPLE.detail}
          </p>
        </div>
      ) : null}
      <Field id={ids.repos} label={COPY.project.repos} moved={moved.repos}>
        <Textarea
          id={ids.repos}
          rows={2}
          value={draft.repos}
          placeholder={COPY.project.reposPlaceholder}
          autoCapitalize="off"
          spellCheck={false}
          onChange={(event) => form.edit({ repos: event.target.value })}
        />
      </Field>
      {notesShown ? (
        <Field id={ids.notes} label={COPY.project.notes} moved={moved.notes}>
          <Textarea
            id={ids.notes}
            rows={3}
            value={draft.notes}
            maxLength={AVALON_WORK_FORM_LIMITS.notes}
            placeholder={COPY.project.notesPlaceholder}
            onChange={(event) => form.edit({ notes: event.target.value })}
          />
        </Field>
      ) : null}
      {detailsOnly ? null : (
        <PrivateSwitch
          label={AVALON_PROJECTS.privateLabel}
          note={draft.private ? AVALON_PROJECTS.privateOn : AVALON_PROJECTS.privateOff}
          checked={draft.private}
          disabled={state.saving}
          onChange={(checked) => form.edit({ private: checked })}
        />
      )}
    </FormShell>
  );
}

/** A milestone on a project: a name and the day it is due. Its tasks are given to it in chat. */
export function AvalonMilestoneDialog(
  props: AvalonWorkTarget & {
    readonly project: AvalonRecordKey;
    readonly onSaved: (key: AvalonRecordKey) => void;
    readonly onOpenExisting: (key: AvalonRecordKey) => void;
    readonly onClose: () => void;
  },
) {
  const { environmentId, orgId } = props;
  const create = useAtomCommand(avalonClient.workCreate, { reportFailure: false });
  const [requestId] = useState(randomUUID);
  const [name, setName] = useState("");
  const [due, setDue] = useState("");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<AvalonWorkFormProblem | null>(null);
  const ids = { name: useId(), due: useId() };
  const gt = useGT();
  const nameHint = name.trim() === "" ? gt`Give it a name to add it.` : undefined;
  const save = async (leave: () => void) => {
    if (saving || name.trim() === "") return;
    setSaving(true);
    setProblem(null);
    const outcome = await avalonWorkSend({
      online: () => avalonHostConnected(environmentId),
      send: () =>
        create({
          environmentId,
          input: {
            orgId,
            list: "milestones",
            title: name.trim(),
            project: props.project,
            ...(due === "" ? {} : { dueAt: due, dueAllDay: true }),
            clientRequestId: requestId,
          },
        }),
      noun: "project",
      name: name.trim(),
      own: null,
    });
    setSaving(false);
    if (!outcome.ok) return setProblem(outcome.problem);
    leave();
    props.onSaved(outcome.value.key);
  };
  return (
    <FormShell
      title={AVALON_PROJECTS.addMilestone}
      submit={AVALON_PROJECTS.addMilestone}
      saving={saving}
      canSave={name.trim() !== ""}
      problem={problem}
      waitsOn={nameHint === undefined ? undefined : ids.name}
      onOpenExisting={props.onOpenExisting}
      onSave={(leave) => void save(leave)}
      onClose={props.onClose}
      typed={name.trim() !== "" || due !== ""}
    >
      <Field id={ids.name} label={COPY.project.name} hint={nameHint}>
        <Input
          id={ids.name}
          value={name}
          maxLength={AVALON_WORK_FORM_LIMITS.name}
          autoComplete="off"
          autoFocus
          onChange={(event) => setName(event.target.value)}
        />
      </Field>
      <Field id={ids.due} label="Due">
        <AvalonDayField
          id={ids.due}
          value={due === "" ? null : due}
          onChange={(day) => setDue(day ?? "")}
        />
      </Field>
    </FormShell>
  );
}
