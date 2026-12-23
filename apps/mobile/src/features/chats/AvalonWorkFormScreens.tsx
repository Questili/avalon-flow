import { useMessages } from "gt-react-native";
import { AVALON_PROMISES } from "@t3tools/client-runtime/avalon/avalonPromises";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  avalonWorkName,
  avalonWorkOnlyOwner,
  type AvalonWorkRef,
} from "@t3tools/client-runtime/avalon/avalonWork";
import { avalonParseMoney } from "@t3tools/client-runtime/avalon/avalonLists";
import { AVALON_DEALS } from "@t3tools/client-runtime/avalon/avalonDeals";
import {
  AVALON_CLIENTS,
  avalonClientPrivateNote,
  AVALON_CLIENT_FAILED,
  AVALON_CLIENT_GONE,
  AVALON_PROJECTS,
  AVALON_PROJECT_FAILED,
  AVALON_PROJECT_GONE,
  AVALON_PROJECT_PEOPLE,
  AVALON_SHORT_FORMS,
  avalonPartyFirstDeal,
  avalonProjectPageView,
  avalonShortFormFold,
  type AvalonShortFormField,
} from "@t3tools/client-runtime/avalon/avalonWorkClients";
import {
  AVALON_WORK_FORM_COPY,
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
  avalonContactDraftOf,
  avalonContactUpdateInput,
  avalonProjectBillingFields,
  avalonProjectCreateInput,
  avalonProjectDraftCheck,
  AVALON_PROJECT_BILLING_LABELS,
  avalonProjectDraftOf,
  avalonProjectTargetHint,
  avalonProjectUpdateInput,
  avalonFormTyped,
  avalonWorkFormMoved,
  avalonWorkReadState,
  avalonWorkSend,
  type AvalonClientDraft,
  type AvalonClientDraftKind,
  type AvalonWorkFormProblem,
  type AvalonWorkReadState,
  avalonClientKindsShown,
} from "@t3tools/client-runtime/avalon/avalonWorkForms";
import {
  EnvironmentId,
  AVALON_DEFAULT_HOME_CURRENCY,
  AvalonOrgId,
  AvalonRecordKey,
  type AvalonContact,
  type AvalonPartyDetail,
  type AvalonPartyPage,
  type AvalonPartyWithDealResult,
  type AvalonProjectDetail,
  type AvalonWorkPrincipal,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useRef, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { Menu } from "../../components/ui/Menu";
import { Notice } from "../../components/ui/Notice";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListSection } from "../../components/ui/ListSection";
import { useNowMinuteMs } from "../../lib/clock";
import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  AvalonFoldSection,
  AvalonGateView,
  AvalonMissingLink,
  AvalonWorkFrame,
  AvalonWorkLoading,
  AvalonWorkProblemNotice,
  AvalonWorkTextField,
  AvalonWorkToggleRow,
  useAvalonAskBeforeDiscard,
} from "./components/AvalonWorkPieces";
import { AvalonCountryFirstField } from "./components/AvalonCountryFirst";
import { AvalonDayField } from "./components/AvalonDayField";
import { AvalonPageFold } from "./components/AvalonPageFold";
import { useAvalonCompanyCountry, useAvalonHomeCurrency } from "./state/useAvalonMoney.ts";
import {
  useAvalonSectionNamed,
  useAvalonSectionOn,
  useAvalonSectionWords,
  useAvalonShell,
} from "./state/useAvalonShell";
import { AvalonWorkPlacePicker } from "./components/AvalonWorkPlacePicker";
import { AvalonProjectPeoplePicker } from "./AvalonProjectPeopleScreen";
import { avalonWorkRefParam, type AvalonWorkParams } from "./state/avalonWorkParams";
import {
  useAvalonIsOwnerLevel,
  useAvalonPlaceReach,
  useAvalonSeesClients,
} from "./state/avalonChatOnly";
import { avalonClient } from "./state/avalonClient";
import { avalonHostConnected, useAvalonGate } from "./state/useAvalonHost";
import {
  avalonWorkChoicesAtom,
  useAvalonWorkChoices,
  useAvalonWorkDirectory,
  useAvalonWorkZone,
  useAvalonWorkForm,
  type AvalonWorkTarget,
} from "./state/useAvalonWork";
import { useAvalonProspectsShown } from "./state/useAvalonSpaces";

const COPY = AVALON_WORK_FORM_COPY;

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);
const decodeKey = Schema.decodeUnknownOption(AvalonRecordKey);

export function targetOf(params: { readonly environmentId: string; readonly orgId: string }) {
  const environmentId = Option.getOrNull(decodeEnvironmentId(params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(params.orgId));
  return environmentId === null || orgId === null ? null : { environmentId, orgId };
}

export const keyParam = (key: string | undefined) => Option.getOrNull(decodeKey(key));

/** Everything a form shows before it has what it edits. */
export function FormMessage(props: { readonly title: string; readonly children: React.ReactNode }) {
  const navigation = useNavigation();
  return (
    <AvalonWorkFrame title={props.title} onClose={() => navigation.goBack()}>
      {props.children}
    </AvalonWorkFrame>
  );
}

export const NO_LINK = <AvalonMissingLink title="This link doesn't open anything" kind={null} />;

function Retry(props: { readonly onPress: () => void }) {
  const m = useMessages();
  return <Button tone="secondary" label={m(AVALON_RETRY)} onPress={props.onPress} />;
}

/** The form's states while what it edits is being read: nothing to type into yet. */
function waiting(
  state: Exclude<AvalonWorkReadState<unknown>, { readonly _tag: "ready" }>,
  copy: {
    readonly gone: { readonly title: string; readonly detail: string };
    readonly failed: { readonly title: string; readonly detail: string };
  },
  retry: () => void,
) {
  return state._tag === "loading" ? (
    <AvalonWorkLoading label="Loading" />
  ) : state._tag === "gone" ? (
    <EmptyState variant="plain" {...copy.gone} />
  ) : state._tag === "refused" ? (
    <EmptyState variant="plain" {...avalonWorkOnlyOwner("clients")} />
  ) : (
    <EmptyState variant="plain" {...copy.failed} action={<Retry onPress={retry} />} />
  );
}

export function FormShell(props: {
  readonly title: string;
  readonly submit: string;
  readonly saving: boolean;
  readonly canSave: boolean;
  readonly problem: AvalonWorkFormProblem | null;
  readonly onOpenExisting?: (key: AvalonRecordKey) => void;
  readonly onSave: () => void;
  readonly children: React.ReactNode;
}) {
  const navigation = useNavigation();
  return (
    <AvalonWorkFrame
      form
      showTop={props.problem?.text ?? null}
      title={props.title}
      onClose={() => navigation.goBack()}
      confirm={{
        label: props.submit,
        onPress: props.onSave,
        loading: props.saving,
        disabled: !props.canSave || props.saving,
      }}
    >
      {props.problem === null ? null : (
        <AvalonWorkProblemNotice
          problem={props.problem}
          {...(props.onOpenExisting === undefined ? {} : { onOpenExisting: props.onOpenExisting })}
        />
      )}
      {props.children}
    </AvalonWorkFrame>
  );
}

export type AvalonClientFormParams = Pick<AvalonWorkParams, "environmentId" | "orgId" | "party"> & {
  /** A new one starts as a prospect. */
  readonly prospect?: boolean;
};

/** A prospect, client or vendor, new or being edited. */
export function AvalonClientFormScreen({ route }: StaticScreenProps<AvalonClientFormParams>) {
  const target = targetOf(route.params);
  const key = keyParam(route.params.party);
  const party = useAvalonSectionWords(target?.environmentId ?? null, COPY.party);
  const title = route.params.party === undefined ? party.newTitle : party.editTitle;
  if (target === null || (route.params.party !== undefined && key === null))
    return (
      <FormMessage title={title}>
        <AvalonMissingLink
          title="This link doesn't open anything"
          kind="client"
          environmentId={target?.environmentId ?? null}
          orgId={target?.orgId ?? null}
        />
      </FormMessage>
    );
  return key === null ? (
    <ClientFormGate
      {...target}
      editing={null}
      can={null}
      start={route.params.prospect === true ? "prospect" : "client"}
    />
  ) : (
    <ClientFormRead {...target} clientKey={key} />
  );
}

function ClientFormRead(props: AvalonWorkTarget & { readonly clientKey: AvalonRecordKey }) {
  const COPY = useAvalonSectionWords(props.environmentId, AVALON_WORK_FORM_COPY);
  const atom = avalonClient.workClient({
    environmentId: props.environmentId,
    input: { orgId: props.orgId, key: props.clientKey },
  });
  const state = avalonWorkReadState(useAtomValue(atom));
  if (state._tag !== "ready")
    return (
      <FormMessage title={COPY.party.editTitle}>
        {waiting(state, { gone: AVALON_CLIENT_GONE, failed: AVALON_CLIENT_FAILED }, () =>
          appAtomRegistry.refresh(atom),
        )}
      </FormMessage>
    );
  return (
    <ClientFormGate
      {...props}
      editing={state.value.party}
      can={state.value.can ?? null}
      contacts={state.value.contacts}
      privateHides={state.value.privateHides}
      start="client"
    />
  );
}

type ClientFormProps = AvalonWorkTarget & {
  readonly editing: AvalonPartyDetail | null;
  /** What the host says this reader may change; null for a new one or from an older host. */
  readonly can: AvalonPartyPage["can"] | null;
  /** An existing one's contacts, whose emails and phones are edited in their own form. */
  readonly contacts?: ReadonlyArray<AvalonContact>;
  /** Who stops seeing it once kept private (`AvalonPartyPage.privateHides`). */
  readonly privateHides?: ReadonlyArray<string> | undefined;
  readonly start: AvalonClientDraftKind;
};

function ClientFormGate(props: ClientFormProps) {
  const COPY = useAvalonSectionWords(props.environmentId, AVALON_WORK_FORM_COPY);
  const ownerLevel = useAvalonIsOwnerLevel(props.environmentId);
  const seesClients = useAvalonSeesClients(props.environmentId);
  const gate = useAvalonGate(
    (props.editing === null
      ? avalonClient.workClientCreate
      : avalonClient.workClientUpdate
    ).permissionStateAtom(props.environmentId),
    props.environmentId,
  );
  // A teammate adds prospects with Clients on, and changes only what the host says they may.
  const allowed = props.editing === null ? seesClients : (props.can?.edit ?? ownerLevel);
  const shown = gate ?? (allowed === null ? "loading" : allowed ? null : "refused");
  if (shown !== null)
    return (
      <FormMessage title={props.editing === null ? COPY.party.newTitle : COPY.party.editTitle}>
        <AvalonGateView
          gate={shown}
          refused={avalonWorkOnlyOwner("clients")}
          label={props.editing === null ? COPY.party.newTitle : COPY.party.editTitle}
        />
      </FormMessage>
    );
  return <ClientForm {...props} member={!(props.can?.owner ?? ownerLevel)} />;
}

const NO_PLACE = "none";
const ABROAD = "abroad";

function ClientForm(props: ClientFormProps & { readonly member: boolean }) {
  const m = useMessages();
  const named = useAvalonSectionNamed(props.environmentId);
  const COPY = useAvalonSectionWords(props.environmentId, AVALON_WORK_FORM_COPY);
  const navigation = useNavigation();
  const { environmentId, orgId, editing, member } = props;
  const prospects = useAvalonProspectsShown(props);
  const shell = useAvalonShell(environmentId);
  const india = avalonIndiaFields(useAvalonCompanyCountry(props));
  const create = useAtomCommand(avalonClient.workClientCreate, { reportFailure: false });
  const createWithDeal = useAtomCommand(avalonClient.workPartyWithDealCreate, {
    reportFailure: false,
  });
  const update = useAtomCommand(avalonClient.workClientUpdate, { reportFailure: false });
  // One id for the form's life: trying again after a dropped answer never adds a second client.
  const [requestId] = useState(uuidv4);
  const [key] = useState(() => editing?.key ?? null);
  // "About how much?": an amount makes the client's deal in the same step.
  const home = useAvalonHomeCurrency(props) ?? AVALON_DEFAULT_HOME_CURRENCY;
  const [amount, setAmount] = useState("");
  const money = amount.trim() === "" ? null : avalonParseMoney(amount, home);
  // The form keeps the `send` it was made with; the amount reaches it at the tap on save.
  const dealt = useRef<typeof money>(null);
  const { state, form } = useAvalonWorkForm<
    AvalonClientDraft,
    AvalonPartyDetail | AvalonPartyWithDealResult
  >(environmentId, {
    noun: "client",
    start: avalonClientDraftOf(editing ?? undefined, member ? "prospect" : props.start),
    editing: editing === null ? null : { key: editing.key, rev: editing.rev },
    latest: editing === null ? null : avalonClientDraftOf(editing),
    nameOf: (draft) => draft.name,
    check: (draft) => avalonClientDraftCheck(draft, { india, shell }),
    send: (change) =>
      change.type === "create"
        ? dealt.current !== null
          ? createWithDeal({
              environmentId,
              input: {
                orgId,
                ...avalonClientCreateInput(change.draft, { india }),
                deal: avalonPartyFirstDeal(change.draft.name, dealt.current),
                acceptDealLeftOut: true,
                clientRequestId: requestId,
              },
            })
          : create({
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
  const leave = useAvalonAskBeforeDiscard(
    avalonFormTyped(state.from, draft) || amount.trim() !== "",
  );
  // A teammate's own entry is any of the three; its terms and tax stay the owner level's.
  const kinds = avalonClientKindsShown(["prospect", "client", "vendor"], prospects, draft.kind);
  const kindLabel: Record<AvalonClientDraftKind, string> = {
    prospect: COPY.party.kindProspect,
    client: COPY.party.kindClient,
    vendor: COPY.party.kindVendor,
  };
  const newProspect = editing === null && draft.kind === "prospect";
  const keepsContacts = props.can?.contacts ?? props.can?.edit ?? !member;
  const dealsOn = useAvalonSectionOn(environmentId, "deals");
  const gstinNote = avalonClientGstinNote(draft);
  const placeId = draft.abroad ? ABROAD : draft.placeOfSupply || NO_PLACE;
  const placeLabel = draft.abroad
    ? COPY.party.placeAbroad
    : draft.placeOfSupply || COPY.party.placeNone;
  const takesDeal = editing === null && draft.kind !== "vendor" && dealsOn;
  const amountBad = takesDeal && amount.trim() !== "" && money === null;
  const openClient = (to: AvalonRecordKey) => {
    leave();
    navigation.goBack();
    navigation.navigate("AvalonClient", { environmentId, orgId, party: to });
  };
  const save = async () => {
    dealt.current = takesDeal ? money : null;
    const outcome = await form.save();
    if (!outcome.saved) return;
    leave();
    appAtomRegistry.refresh(avalonWorkChoicesAtom(props));
    if (key !== null) {
      appAtomRegistry.refresh(avalonClient.workClient({ environmentId, input: { orgId, key } }));
      return navigation.goBack();
    }
    const made = outcome.value;
    if (made === null) return navigation.goBack();
    openClient("party" in made ? made.party.key : made.key);
    if ("dealLeftOut" in made) Dialog.alert("Client saved", `Deal left out: ${made.dealLeftOut}`);
  };
  const sourceField = (
    <AvalonWorkTextField
      label={COPY.party.source}
      value={draft.source}
      disabled={state.saving}
      placeholder={COPY.party.sourcePlaceholder}
      moved={moved.source}
      onChangeText={(source) => form.edit({ source })}
    />
  );
  const tagsField = (
    <AvalonWorkTextField
      label={COPY.party.tags}
      value={draft.tags}
      disabled={state.saving}
      placeholder={COPY.party.tagsPlaceholder}
      moved={moved.tags}
      onChangeText={(tags) => form.edit({ tags })}
    />
  );
  const fold = avalonShortFormFold("party", {
    absent: [
      ...(kinds.length === 0 ? (["kind"] as const) : []),
      ...(takesDeal ? [] : (["value"] as const)),
      ...(member ? (["terms", "address", "tax", "private"] as const) : []),
    ],
  });
  /** One part of the form: in its place on an edit, under More on a new one. */
  const piece = (which: AvalonShortFormField<"party">) => {
    switch (which) {
      case "name":
      case "contact":
      case "value":
        return null;
      case "kind":
        return kinds.length === 0 ? null : (
          <View key={which} className="gap-2">
            <Text className="px-2 text-sm text-foreground-muted">{COPY.party.kind}</Text>
            <View className="flex-row flex-wrap gap-2">
              {kinds.map((kind) => (
                <Chip
                  key={kind}
                  label={kindLabel[kind]}
                  selected={draft.kind === kind}
                  disabled={state.saving}
                  onPress={() => form.edit({ kind, distinctFrom: null })}
                />
              ))}
            </View>
          </View>
        );
      case "source":
        return <ListSection key={which}>{sourceField}</ListSection>;
      case "tags":
        return <ListSection key={which}>{tagsField}</ListSection>;
      case "role":
        return (
          <ListSection key={which}>
            <AvalonWorkTextField
              label={COPY.contact.role}
              value={draft.contactRole}
              disabled={state.saving}
              maxLength={AVALON_WORK_FORM_LIMITS.short}
              onChangeText={(contactRole) => form.edit({ contactRole })}
            />
          </ListSection>
        );
      case "terms":
        return member ? null : (
          <ListSection key={which}>
            <AvalonWorkTextField
              label={COPY.party.terms}
              value={draft.terms}
              multiline
              isPrivate
              disabled={state.saving}
              maxLength={AVALON_WORK_FORM_LIMITS.notes}
              placeholder={COPY.party.termsPlaceholder}
              hint={COPY.party.termsHint}
              moved={moved.terms}
              onChangeText={(terms) => form.edit({ terms })}
            />
          </ListSection>
        );
      case "address":
        return member ? null : (
          <ListSection key={which}>
            <AvalonWorkTextField
              label={COPY.party.address}
              value={draft.address}
              multiline
              disabled={state.saving}
              maxLength={500}
              placeholder={COPY.party.addressPlaceholder}
              hint={COPY.party.addressHint}
              moved={moved.address}
              onChangeText={(address) => form.edit({ address })}
            />
          </ListSection>
        );
      case "tax":
        return member ? null : (
          <View key={which} className="gap-5">
            {india ? (
              <>
                <ListSection footer={gstinNote === null ? COPY.party.placeHint : undefined}>
                  <AvalonWorkTextField
                    label={COPY.party.gstin}
                    value={draft.gstin}
                    disabled={state.saving}
                    maxLength={20}
                    hint={COPY.party.gstinHint}
                    moved={moved.gstin}
                    onChangeText={(gstin) => {
                      const next = avalonClientDraftWithGstin(draft, gstin);
                      form.edit({ gstin: next.gstin, placeOfSupply: next.placeOfSupply });
                    }}
                  />
                  <Menu
                    title={COPY.party.place}
                    accessibilityRole="button"
                    accessibilityLabel={`${COPY.party.place}: ${placeLabel}. Change`}
                    actions={[
                      { id: NO_PLACE, title: COPY.party.placeNone },
                      ...AVALON_GST_STATE_NAMES.map((name) => ({ id: name, title: name })),
                      { id: ABROAD, title: COPY.party.placeAbroad },
                    ].map((one) => ({
                      ...one,
                      state: one.id === placeId ? ("on" as const) : ("off" as const),
                    }))}
                    onPressAction={({ nativeEvent: { event } }) =>
                      form.edit(
                        event === ABROAD
                          ? { abroad: true, placeOfSupply: "" }
                          : { abroad: false, placeOfSupply: event === NO_PLACE ? "" : event },
                      )
                    }
                  >
                    <View pointerEvents="none">
                      <ListRowLayout label={placeLabel} detail={COPY.party.place} />
                    </View>
                  </Menu>
                  {draft.abroad ? (
                    <AvalonWorkTextField
                      label={COPY.party.country}
                      value={draft.placeOfSupply}
                      disabled={state.saving}
                      maxLength={60}
                      onChangeText={(placeOfSupply) => form.edit({ placeOfSupply })}
                    />
                  ) : null}
                </ListSection>
                {gstinNote === null ? null : <Notice message={gstinNote} />}
                <ListSection>
                  <AvalonWorkToggleRow
                    label={COPY.party.accountsForTax}
                    description={COPY.party.accountsForTaxHint}
                    value={draft.accountsForTax}
                    disabled={state.saving}
                    onValueChange={(accountsForTax) => form.edit({ accountsForTax })}
                  />
                </ListSection>
              </>
            ) : (
              <ListSection>
                <AvalonWorkTextField
                  label={COPY.party.taxNumber}
                  value={draft.gstin}
                  disabled={state.saving}
                  maxLength={100}
                  keyboard="plain"
                  hint={COPY.party.taxNumberHint}
                  moved={moved.gstin}
                  onChangeText={(gstin) => form.edit({ gstin })}
                />
                <AvalonWorkToggleRow
                  label={COPY.party.accountsForTax}
                  description={COPY.party.accountsForTaxHint}
                  value={draft.accountsForTax}
                  disabled={state.saving}
                  onValueChange={(accountsForTax) => form.edit({ accountsForTax })}
                />
              </ListSection>
            )}
          </View>
        );
      case "notes":
        return (
          <ListSection key={which}>
            <AvalonWorkTextField
              label={COPY.party.notes}
              value={draft.notes}
              multiline
              disabled={state.saving}
              maxLength={AVALON_WORK_FORM_LIMITS.notes}
              placeholder={COPY.party.notesPlaceholder}
              moved={moved.notes}
              onChangeText={(notes) => form.edit({ notes })}
            />
          </ListSection>
        );
      case "private":
        return member ? null : (
          <ListSection key={which}>
            <AvalonWorkToggleRow
              icon="lock"
              label={AVALON_CLIENTS.visibleLabel}
              description={named(
                avalonClientPrivateNote({
                  private: draft.private,
                  wasPrivate: editing?.sensitive ?? false,
                  hides: props.privateHides,
                }),
              )}
              value={!draft.private}
              disabled={state.saving}
              onValueChange={(visible) => form.edit({ private: !visible })}
            />
          </ListSection>
        );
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
        editing !== null ? COPY.save : newProspect ? AVALON_CLIENTS.addProspect : COPY.party.add
      }
      saving={state.saving}
      canSave={draft.name.trim() !== "" && !amountBad && namesake?.confirmed !== false}
      problem={state.problem}
      {...(namesake === null ? { onOpenExisting: openClient } : {})}
      onSave={() => void save()}
    >
      <ListSection>
        <AvalonWorkTextField
          label={COPY.party.name}
          value={draft.name}
          autoFocus={editing === null}
          disabled={state.saving}
          maxLength={AVALON_WORK_FORM_LIMITS.name}
          moved={moved.name}
          onChangeText={(name) => form.edit({ name, distinctFrom: null })}
        />
        {namesake?.matches.map((match) => (
          <ListActionRow
            key={match.key}
            label={match.label}
            onPress={() => openClient(match.key)}
          />
        ))}
        {namesake === null ? null : (
          <AvalonWorkToggleRow
            label={named(namesake.label)}
            description={namesake.note}
            value={namesake.confirmed}
            disabled={state.saving}
            onValueChange={(checked) => form.edit({ distinctFrom: checked ? namesake.key : null })}
          />
        )}
        <AvalonWorkTextField
          label={m(COPY.party.nickname)}
          value={draft.nickname}
          placeholder={m(COPY.party.nicknameExample)}
          maxLength={AVALON_WORK_FORM_LIMITS.name}
          disabled={state.saving}
          moved={moved.nickname}
          onChangeText={(nickname) => form.edit({ nickname })}
        />
      </ListSection>
      {editing === null ? (
        <>
          <ListSection
            title={COPY.party.contact}
            footer={`${COPY.party.contactHint} ${COPY.contact.detailsHint}`}
          >
            <AvalonWorkTextField
              label={COPY.party.contactName}
              value={draft.contactName}
              disabled={state.saving}
              maxLength={AVALON_WORK_FORM_LIMITS.name}
              onChangeText={(contactName) => form.edit({ contactName })}
            />
            <ContactDetailFields
              kind="email"
              values={draft.contactEmails}
              disabled={state.saving}
              onChange={(contactEmails) => form.edit({ contactEmails })}
            />
            <ContactDetailFields
              kind="phone"
              values={draft.contactPhones}
              disabled={state.saving}
              onChange={(contactPhones) => form.edit({ contactPhones })}
            />
          </ListSection>
          {!takesDeal ? null : (
            <ListSection>
              <AvalonWorkTextField
                label={AVALON_SHORT_FORMS.aboutHowMuch}
                value={amount}
                keyboard="numbers"
                disabled={state.saving}
                hint={
                  amountBad ? AVALON_DEALS.notAmount : named(AVALON_SHORT_FORMS.aboutHowMuchHint)
                }
                onChangeText={setAmount}
              />
            </ListSection>
          )}
          {fold.moreLine === null ? null : (
            <AvalonPageFold title={AVALON_SHORT_FORMS.more} summary={named(fold.moreLine)}>
              {fold.more.map(piece)}
            </AvalonPageFold>
          )}
        </>
      ) : (
        <>
          {piece("kind")}
          <ListSection>
            {sourceField}
            {tagsField}
          </ListSection>
          {!keepsContacts && (props.contacts ?? []).length === 0 ? null : (
            <ListSection title={AVALON_CLIENTS.contacts} footer={COPY.contact.detailsHint}>
              {(props.contacts ?? []).map((contact) => (
                <ListActionRow
                  key={contact.key}
                  icon="person.crop.circle"
                  label={contact.name}
                  description={[contact.role, ...contact.phones, ...contact.emails]
                    .filter((part) => part !== null && part !== "")
                    .join(" · ")}
                  disabled={!keepsContacts}
                  onPress={() =>
                    navigation.navigate("AvalonContactForm", {
                      environmentId,
                      orgId,
                      party: editing.key,
                      contact: contact.key,
                    })
                  }
                />
              ))}
              {keepsContacts ? (
                <ListActionRow
                  icon="plus"
                  label={AVALON_CLIENTS.addContact}
                  onPress={() =>
                    navigation.navigate("AvalonContactForm", {
                      environmentId,
                      orgId,
                      party: editing.key,
                    })
                  }
                />
              ) : null}
            </ListSection>
          )}
          {piece("terms")}
          {piece("address")}
          {piece("tax")}
          {piece("notes")}
          {piece("private")}
        </>
      )}
      {member ? (
        <Text className="px-2 text-xs text-foreground-muted">{COPY.party.memberHint}</Text>
      ) : null}
    </FormShell>
  );
}

export type AvalonContactFormParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly party: string;
  /** The contact being edited; a new one when left out. */
  readonly contact?: string;
};

/** Someone to reach at a client, new or being edited. */
export function AvalonContactFormScreen({ route }: StaticScreenProps<AvalonContactFormParams>) {
  const target = targetOf(route.params);
  const client = keyParam(route.params.party);
  const contact = keyParam(route.params.contact);
  const title = route.params.contact === undefined ? COPY.contact.newTitle : COPY.contact.editTitle;
  if (
    target === null ||
    client === null ||
    (route.params.contact !== undefined && contact === null)
  )
    return (
      <FormMessage title={title}>
        <AvalonMissingLink
          title="This link doesn't open anything"
          kind="contact"
          environmentId={target?.environmentId ?? null}
          orgId={target?.orgId ?? null}
        />
      </FormMessage>
    );
  return <ContactFormRead {...target} clientKey={client} contactKey={contact} title={title} />;
}

function ContactFormRead(
  props: AvalonWorkTarget & {
    readonly clientKey: AvalonRecordKey;
    readonly contactKey: AvalonRecordKey | null;
    readonly title: string;
  },
) {
  const { environmentId, orgId, clientKey, contactKey } = props;
  // A host before prospects sends no `can`: there only the owner level changes a client.
  const ownerLevel = useAvalonIsOwnerLevel(environmentId);
  const gate = useAvalonGate(
    (contactKey === null
      ? avalonClient.workContactCreate
      : avalonClient.workContactUpdate
    ).permissionStateAtom(environmentId),
    environmentId,
  );
  const atom = avalonClient.workClient({ environmentId, input: { orgId, key: clientKey } });
  const state = avalonWorkReadState(useAtomValue(atom));
  if (gate !== null)
    return (
      <FormMessage title={props.title}>
        <AvalonGateView gate={gate} refused={avalonWorkOnlyOwner("clients")} label={props.title} />
      </FormMessage>
    );
  if (state._tag !== "ready")
    return (
      <FormMessage title={props.title}>
        {waiting(state, { gone: AVALON_CLIENT_GONE, failed: AVALON_CLIENT_FAILED }, () =>
          appAtomRegistry.refresh(atom),
        )}
      </FormMessage>
    );
  const { party, contacts, can } = state.value;
  const editing =
    contactKey === null ? null : (contacts.find((held) => held.key === contactKey) ?? null);
  if (contactKey !== null && editing === null)
    return (
      <FormMessage title={props.title}>
        <EmptyState
          variant="plain"
          title="This contact isn't here any more"
          detail={`Open ${party.name} to see who there is now.`}
        />
      </FormMessage>
    );
  return (
    <ContactForm
      environmentId={environmentId}
      orgId={orgId}
      party={{ key: party.key, title: party.name }}
      editing={editing}
      owner={can?.owner ?? ownerLevel}
    />
  );
}

function ContactForm(
  props: AvalonWorkTarget & {
    readonly party: AvalonWorkRef;
    readonly editing: AvalonContact | null;
    /** Who gets the invoices is the owner level's to choose. */
    readonly owner: boolean;
  },
) {
  const navigation = useNavigation();
  const { environmentId, orgId, editing, party } = props;
  const m = useMessages();
  const create = useAtomCommand(avalonClient.workContactCreate, { reportFailure: false });
  const update = useAtomCommand(avalonClient.workContactUpdate, { reportFailure: false });
  const [requestId] = useState(uuidv4);
  const [aside, setAside] = useState<{
    readonly busy: boolean;
    readonly problem: AvalonWorkFormProblem | null;
  }>({ busy: false, problem: null });
  const reread = () =>
    appAtomRegistry.refresh(
      avalonClient.workClient({ environmentId, input: { orgId, key: party.key } }),
    );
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
    reread,
  });
  const { draft } = state;
  const moved = avalonWorkFormMoved(state);
  const busy = state.saving || aside.busy;
  const leave = useAvalonAskBeforeDiscard(avalonFormTyped(state.from, draft));
  const done = () => {
    leave();
    reread();
    navigation.goBack();
  };
  const save = async () => {
    if ((await form.save()).saved) done();
  };
  // Someone who has moved on stays in the history; they just stop being someone to reach.
  const setActive = async (contact: AvalonContact, active: boolean) => {
    setAside({ busy: true, problem: null });
    const outcome = await avalonWorkSend({
      online: () => avalonHostConnected(environmentId),
      send: () =>
        update({ environmentId, input: { orgId, key: contact.key, rev: contact.rev, active } }),
      noun: "contact",
      name: contact.name,
      own: contact.key,
    });
    setAside({ busy: false, problem: outcome.ok ? null : outcome.problem });
    if (outcome.ok) done();
    else if (outcome.problem.kind === "conflict") reread();
  };
  return (
    <FormShell
      title={editing === null ? COPY.contact.newTitle : COPY.contact.editTitle}
      submit={editing === null ? COPY.contact.add : COPY.save}
      saving={busy}
      canSave={draft.name.trim() !== ""}
      problem={state.problem ?? aside.problem}
      // Two people at one client can't share a name; the one there is on the page behind.
      onOpenExisting={() => {
        leave();
        navigation.goBack();
      }}
      onSave={() => void save()}
    >
      <ListSection>
        <AvalonWorkTextField
          label={COPY.contact.name}
          value={draft.name}
          autoFocus={editing === null}
          disabled={busy}
          maxLength={AVALON_WORK_FORM_LIMITS.name}
          moved={moved.name}
          onChangeText={(name) => form.edit({ name })}
        />
        <AvalonWorkTextField
          label={COPY.contact.role}
          value={draft.role}
          disabled={busy}
          maxLength={AVALON_WORK_FORM_LIMITS.short}
          moved={moved.role}
          onChangeText={(role) => form.edit({ role })}
        />
      </ListSection>
      <ListSection footer={COPY.contact.detailsHint}>
        <ContactDetailFields
          kind="email"
          values={draft.emails}
          disabled={busy}
          moved={moved.emails}
          onChange={(emails) => form.edit({ emails })}
        />
        <ContactDetailFields
          kind="phone"
          values={draft.phones}
          disabled={busy}
          moved={moved.phones}
          onChange={(phones) => form.edit({ phones })}
        />
      </ListSection>
      {props.owner ? (
        <ListSection footer={m(COPY.contact.billingNote)}>
          <AvalonWorkToggleRow
            icon="doc.text"
            label={m(COPY.contact.billing)}
            value={draft.billing === true}
            disabled={busy || (editing !== null && !editing.active)}
            onValueChange={(billing) => form.edit({ billing })}
          />
        </ListSection>
      ) : null}
      <ListSection>
        <AvalonWorkTextField
          label={COPY.contact.notes}
          value={draft.notes}
          multiline
          disabled={busy}
          maxLength={AVALON_WORK_FORM_LIMITS.notes}
          placeholder={COPY.contact.notesPlaceholder}
          moved={moved.notes}
          onChangeText={(notes) => form.edit({ notes })}
        />
      </ListSection>
      {editing === null ? null : (
        <ListSection>
          <ListActionRow
            label={editing.active ? COPY.contact.remove : COPY.contact.restore}
            disabled={busy}
            loading={aside.busy}
            onPress={() => void setActive(editing, !editing.active)}
          />
        </ListSection>
      )}
    </FormShell>
  );
}

/** A contact's emails or phones: the first is the main one, each after it can be taken off. */
function ContactDetailFields(props: {
  readonly kind: "email" | "phone";
  readonly values: ReadonlyArray<string>;
  readonly disabled: boolean;
  readonly moved?: ReadonlyArray<string> | undefined;
  readonly onChange: (next: ReadonlyArray<string>) => void;
}) {
  const { values, onChange } = props;
  const email = props.kind === "email";
  const label = email ? COPY.contact.email : COPY.contact.phone;
  return (
    <>
      {values.map((value, at) => (
        <AvalonWorkTextField
          // oxlint-disable-next-line react/no-array-index-key -- typed text has no identity besides its place, and blanks repeat
          key={at}
          label={at === 0 ? label : `${label} ${at + 1}`}
          value={value}
          keyboard={email ? "email" : "phone"}
          isPrivate
          disabled={props.disabled}
          maxLength={AVALON_WORK_FORM_LIMITS.short}
          autoFocus={at > 0 && value === "" && at === values.length - 1}
          moved={at === 0 ? props.moved?.join(", ") : undefined}
          onChangeText={(text) => onChange(avalonContactDetailSet(values, at, text))}
          {...(at === 0
            ? {}
            : {
                remove: {
                  label: `${email ? COPY.contact.removeEmail : COPY.contact.removePhone}: ${value.trim() || `${label} ${at + 1}`}`,
                  onPress: () => onChange(avalonContactDetailRemove(values, at)),
                },
              })}
        />
      ))}
      {avalonContactDetailCanAdd(values) ? (
        <ListActionRow
          icon="plus"
          label={email ? COPY.contact.addEmail : COPY.contact.addPhone}
          disabled={props.disabled}
          onPress={() => onChange(avalonContactDetailAdd(values))}
        />
      ) : null}
    </>
  );
}

export type AvalonProjectFormParams = Pick<
  AvalonWorkParams,
  "environmentId" | "orgId" | "project" | "party" | "partyName"
>;

/** A project, new or being edited. How it is going is worked out, never typed. */
export function AvalonProjectFormScreen({ route }: StaticScreenProps<AvalonProjectFormParams>) {
  const target = targetOf(route.params);
  const key = keyParam(route.params.project);
  const title = route.params.project === undefined ? COPY.project.newTitle : COPY.project.editTitle;
  if (target === null || (route.params.project !== undefined && key === null))
    return (
      <FormMessage title={title}>
        <AvalonMissingLink
          title="This link doesn't open anything"
          kind="project"
          environmentId={target?.environmentId ?? null}
          orgId={target?.orgId ?? null}
        />
      </FormMessage>
    );
  return key === null ? (
    <ProjectFormGate
      {...target}
      editing={null}
      party={avalonWorkRefParam(route.params.party, route.params.partyName)}
    />
  ) : (
    <ProjectFormRead {...target} projectKey={key} />
  );
}

type ProjectEditing = {
  readonly project: AvalonProjectDetail;
  readonly targetDay: string | null;
  readonly canEdit: boolean;
};

function ProjectFormRead(props: AvalonWorkTarget & { readonly projectKey: AvalonRecordKey }) {
  const atom = avalonClient.workProject({
    environmentId: props.environmentId,
    input: { orgId: props.orgId, key: props.projectKey },
  });
  const state = avalonWorkReadState(useAtomValue(atom));
  const { names } = useAvalonWorkDirectory(props, true);
  const now = new Date(useNowMinuteMs());
  if (state._tag !== "ready")
    return (
      <FormMessage title={COPY.project.editTitle}>
        {waiting(state, { gone: AVALON_PROJECT_GONE, failed: AVALON_PROJECT_FAILED }, () =>
          appAtomRegistry.refresh(atom),
        )}
      </FormMessage>
    );
  const { targetDay } = avalonProjectPageView(state.value, names, now);
  return (
    <ProjectFormGate
      {...props}
      editing={{ project: state.value.project, targetDay, canEdit: state.value.can?.edit === true }}
      party={null}
    />
  );
}

function ProjectFormGate(
  props: AvalonWorkTarget & {
    readonly editing: ProjectEditing | null;
    readonly party: AvalonWorkRef | null;
  },
) {
  const ownerLevel = useAvalonIsOwnerLevel(props.environmentId);
  const gate = useAvalonGate(
    (props.editing === null
      ? avalonClient.workProjectCreate
      : avalonClient.workProjectUpdate
    ).permissionStateAtom(props.environmentId),
    props.environmentId,
  );
  if (gate !== null)
    return (
      <FormMessage title={props.editing === null ? COPY.project.newTitle : COPY.project.editTitle}>
        <AvalonGateView
          gate={gate}
          refused={avalonWorkOnlyOwner("clients")}
          label={props.editing === null ? COPY.project.newTitle : COPY.project.editTitle}
        />
      </FormMessage>
    );
  if (props.editing !== null && !ownerLevel && !props.editing.canEdit)
    return (
      <FormMessage title={COPY.project.editTitle}>
        <EmptyState variant="plain" {...avalonWorkOnlyOwner("clients")} />
      </FormMessage>
    );
  // A teammate's project is theirs to lead: its money and Keep private are the owner level's, so
  // their form leaves those out. A new one takes who is on it and a client they see.
  return <ProjectForm {...props} detailsOnly={!ownerLevel} />;
}

function ProjectForm(
  props: AvalonWorkTarget & {
    readonly detailsOnly: boolean;
    readonly editing: ProjectEditing | null;
    readonly party: AvalonWorkRef | null;
  },
) {
  const navigation = useNavigation();
  const { detailsOnly, environmentId, orgId, editing } = props;
  const ownerLevel = useAvalonIsOwnerLevel(environmentId);
  const reach = useAvalonPlaceReach(environmentId);
  // A project's notes carry its terms, which the host keeps for Money; its shared note stays.
  const notesShown = ownerLevel || reach?.money === true;
  const choices = useAvalonWorkChoices(props, true);
  const directory = useAvalonWorkDirectory(props, editing === null);
  const { zone } = useAvalonWorkZone(props);
  const [members, setMembers] = useState<ReadonlyArray<AvalonWorkPrincipal>>([]);
  const [peopleOpen, setPeopleOpen] = useState(false);
  // The form keeps its first `send`, so it reads who was picked from here at save time.
  const picked = useRef(members);
  const m = useMessages();
  const create = useAtomCommand(avalonClient.workProjectCreate, { reportFailure: false });
  const update = useAtomCommand(avalonClient.workProjectUpdate, { reportFailure: false });
  const [requestId] = useState(uuidv4);
  const [key] = useState(() => editing?.project.key ?? null);
  const [opened] = useState(() => new Date());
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
  const leave = useAvalonAskBeforeDiscard(avalonFormTyped(state.from, draft) || members.length > 0);
  const openProject = (project: AvalonRecordKey) => {
    leave();
    navigation.goBack();
    navigation.navigate("AvalonProject", { environmentId, orgId, project });
  };
  const save = async () => {
    const outcome = await form.save();
    if (!outcome.saved) return;
    leave();
    appAtomRegistry.refresh(avalonWorkChoicesAtom(props));
    if (key !== null) {
      appAtomRegistry.refresh(avalonClient.workProject({ environmentId, input: { orgId, key } }));
      return navigation.goBack();
    }
    const added = outcome.value?.key;
    if (added === undefined) navigation.goBack();
    else openProject(added);
  };
  return (
    <FormShell
      title={editing === null ? COPY.project.newTitle : COPY.project.editTitle}
      submit={editing === null ? COPY.project.add : COPY.save}
      saving={state.saving}
      canSave={draft.name.trim() !== ""}
      problem={state.problem}
      onOpenExisting={openProject}
      onSave={() => void save()}
    >
      <ListSection>
        <AvalonWorkTextField
          label={COPY.project.name}
          value={draft.name}
          autoFocus={editing === null}
          disabled={state.saving}
          maxLength={AVALON_WORK_FORM_LIMITS.name}
          moved={moved.name}
          onChangeText={(name) => form.edit({ name })}
        />
      </ListSection>
      <ListSection>
        {detailsOnly && editing !== null ? null : (
          <AvalonWorkPlacePicker
            target={{ environmentId, orgId }}
            noun="client"
            icon="person.2"
            label={COPY.project.party}
            none={COPY.project.noClient}
            held={draft.party}
            choices={choices.clients}
            disabled={state.saving}
            onPick={(party) => form.edit({ party })}
          />
        )}
        <AvalonDayField
          label={COPY.project.target}
          day={draft.target}
          zone={zone}
          now={opened}
          none={AVALON_PROJECTS.noTarget}
          hint={avalonProjectTargetHint(draft.target)}
          disabled={state.saving}
          onPick={(target) => form.edit({ target })}
        />
      </ListSection>
      {/* Who is on a new project is its maker's to say, a teammate's too. */}
      {editing === null ? (
        <AvalonFoldSection
          title={AVALON_PROJECTS.people}
          summary={
            members.length === 0
              ? AVALON_PROJECT_PEOPLE.justYou
              : members.map((who) => avalonWorkName(who, directory.names)).join(", ")
          }
          open={peopleOpen}
          onOpenChange={setPeopleOpen}
        />
      ) : null}
      {editing === null && peopleOpen ? (
        <AvalonProjectPeoplePicker
          people={directory.people}
          names={directory.names}
          on={[]}
          picked={members}
          disabled={state.saving}
          onChange={(next) => {
            picked.current = next;
            setMembers(next);
          }}
          footer={
            draft.private ? AVALON_PROJECT_PEOPLE.privateDetail : AVALON_PROJECT_PEOPLE.detail
          }
        />
      ) : null}
      {detailsOnly ? null : (
        <>
          <ListSection title={COPY.project.billing}>
            {([null, "fixed", "hourly", "retainer"] as const).map((kind) => (
              <ListChoiceRow
                key={kind ?? "none"}
                label={kind === null ? COPY.project.noBilling : AVALON_PROJECT_BILLING_LABELS[kind]}
                selected={draft.billing === kind}
                disabled={state.saving}
                onPress={() => form.edit({ billing: kind })}
              />
            ))}
          </ListSection>
          <ListSection>
            <AvalonCountryFirstField target={props} label={COPY.project.billing}>
              {avalonProjectBillingFields(draft.billing, m).map(({ key, label }) => (
                <AvalonWorkTextField
                  key={key}
                  label={label}
                  value={draft[key]}
                  keyboard="numbers"
                  disabled={state.saving}
                  maxLength={40}
                  placeholder={key === "billableHours" ? undefined : COPY.project.valuePlaceholder}
                  moved={moved[key]}
                  onChangeText={(value) => form.edit({ [key]: value })}
                />
              ))}
            </AvalonCountryFirstField>
          </ListSection>
        </>
      )}
      <ListSection>
        <AvalonDayField
          label={COPY.project.startsOn}
          day={draft.startsOn}
          zone={zone}
          now={opened}
          disabled={state.saving}
          onPick={(startsOn) => form.edit({ startsOn })}
        />
        {!detailsOnly && (draft.billing === "retainer" || draft.renewsOn !== null) ? (
          <AvalonDayField
            label={COPY.project.renewsOn}
            day={draft.renewsOn}
            zone={zone}
            now={opened}
            disabled={state.saving}
            onPick={(renewsOn) => form.edit({ renewsOn })}
          />
        ) : null}
        {detailsOnly || draft.renewsOn === null ? null : (
          <AvalonWorkTextField
            label={AVALON_PROMISES.noticeDays}
            value={draft.noticeDays}
            keyboard="numbers"
            disabled={state.saving}
            maxLength={3}
            placeholder={AVALON_PROMISES.noticeDaysHint}
            onChangeText={(noticeDays) => form.edit({ noticeDays })}
          />
        )}
      </ListSection>
      <ListSection>
        <AvalonWorkTextField
          label={COPY.project.repos}
          value={draft.repos}
          multiline
          keyboard="plain"
          disabled={state.saving}
          placeholder={COPY.project.reposPlaceholder}
          moved={moved.repos}
          onChangeText={(repos) => form.edit({ repos })}
        />
      </ListSection>
      {notesShown ? (
        <ListSection>
          <AvalonWorkTextField
            label={COPY.project.notes}
            value={draft.notes}
            multiline
            disabled={state.saving}
            maxLength={AVALON_WORK_FORM_LIMITS.notes}
            moved={moved.notes}
            onChangeText={(notes) => form.edit({ notes })}
          />
        </ListSection>
      ) : null}
      {detailsOnly ? null : (
        <ListSection>
          <AvalonWorkToggleRow
            icon="lock"
            label={AVALON_PROJECTS.privateLabel}
            description={draft.private ? AVALON_PROJECTS.privateOn : AVALON_PROJECTS.privateOff}
            value={draft.private}
            disabled={state.saving}
            onValueChange={(on) => form.edit({ private: on })}
          />
        </ListSection>
      )}
    </FormShell>
  );
}

export type AvalonMilestoneFormParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly project: string;
};

/** Add a milestone to a project, as a sheet over it. */
export function AvalonMilestoneFormScreen({ route }: StaticScreenProps<AvalonMilestoneFormParams>) {
  const target = targetOf(route.params);
  const project = keyParam(route.params.project);
  if (target === null || project === null)
    return (
      <FormMessage title={AVALON_PROJECTS.addMilestone}>
        <AvalonMissingLink
          title="This link doesn't open anything"
          kind="milestone"
          environmentId={target?.environmentId ?? null}
          orgId={target?.orgId ?? null}
        />
      </FormMessage>
    );
  return <MilestoneForm {...target} project={project} />;
}

function MilestoneForm(props: AvalonWorkTarget & { readonly project: AvalonRecordKey }) {
  const navigation = useNavigation();
  const { environmentId, orgId } = props;
  const create = useAtomCommand(avalonClient.workCreate, { reportFailure: false });
  const [requestId] = useState(uuidv4);
  const { zone } = useAvalonWorkZone(props);
  const [opened] = useState(() => new Date());
  const [name, setName] = useState("");
  const [due, setDue] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<AvalonWorkFormProblem | null>(null);
  const canSave = name.trim() !== "";
  const leave = useAvalonAskBeforeDiscard(canSave || due !== null);
  const save = async () => {
    if (saving || !canSave) return;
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
            ...(due === null ? {} : { dueAt: due, dueAllDay: true }),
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
    navigation.goBack();
  };
  return (
    <FormShell
      title={AVALON_PROJECTS.addMilestone}
      submit={AVALON_PROJECTS.addMilestone}
      saving={saving}
      canSave={canSave}
      problem={problem}
      onOpenExisting={(task) =>
        navigation.navigate("AvalonWorkItem", { environmentId, orgId, task })
      }
      onSave={() => void save()}
    >
      <ListSection>
        <AvalonWorkTextField
          label={COPY.project.name}
          value={name}
          autoFocus
          disabled={saving}
          maxLength={AVALON_WORK_FORM_LIMITS.name}
          onChangeText={setName}
        />
        <AvalonDayField
          label="Due"
          day={due}
          zone={zone}
          now={opened}
          disabled={saving}
          onPick={setDue}
        />
      </ListSection>
    </FormShell>
  );
}
