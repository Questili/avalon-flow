import { useAvalonPreventRemove } from "./avalonFormNavigation";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AuthProvidersManageScope,
  EnvironmentId,
  AvalonAgentId,
  AvalonOrgId,
  type AvalonAgentDefaults,
  type AvalonLeadProfile,
  type ModelSelection,
} from "@t3tools/contracts";
import {
  AVALON_AGENT_PAGE,
  avalonAgentReadyCharacterLine,
} from "@t3tools/client-runtime/avalon/avalonAgentPage";
import {
  AVALON_CHIEF_OF_STAFF,
  AVALON_LEAD_CHARTER_MAX,
  AVALON_LEAD_MODELS,
  AVALON_LEAD_NAME_MAX,
  avalonLeadChanges,
  AVALON_LEAD_INTRO_MAX,
  avalonLeadDraftCheck,
  avalonLeadDraftOf,
  avalonLeadNoModel,
  avalonLeadSaveProblem,
  avalonLeadCreateModel,
  avalonLeadFormModel,
  type AvalonLeadDraft,
  AVALON_AGENTS_COPY,
} from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import { AVALON_SET_UP } from "@t3tools/client-runtime/avalon/avalonSetUp";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom } from "effect/reactivity";
import { useMessages } from "gt-react-native";
import { useRef, useState, type ComponentProps, type ComponentRef, type ReactNode } from "react";
import { TextInput, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { avalonClient, refreshAvalonAgents } from "./state/avalonClient";
import { AvalonWorkFieldBox } from "./components/AvalonWorkPieces";
import {
  AvalonAgentEffortAdvice,
  AvalonAgentEffortRow,
  AvalonAgentModelRow,
  avalonPickedModel,
  useAvalonAgentModelOptions,
} from "./AvalonAgentModelRow";

export type AvalonLeadFormParams = {
  readonly environmentId: string;
  readonly orgId: string;
  /** The lead to edit; unset makes a new one. */
  readonly agentId?: string;
  /** `chief`: a new one starts filled in as the Chief of staff, the company's front door. */
  readonly suggest?: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);
const decodeAgentId = Schema.decodeUnknownOption(AvalonAgentId);

const NEW_LEAD: AvalonLeadDraft = { name: "", area: "", charter: "", intro: "" };
// An edit reads no defaults.
const noDefaultsAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonAgentDefaults, unknown>> = Atom.make(
  AsyncResult.initial(),
);

/**
 * Makes a lead from a name and what it is for, or changes one's name, area, what it is for and what
 * teammates see. Its character, model and effort are set on the computer; the company's very first
 * agent still picks its model here, as nothing else could.
 */
export function AvalonLeadFormScreen({ route }: StaticScreenProps<AvalonLeadFormParams>) {
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  const agentId =
    route.params.agentId === undefined
      ? null
      : Option.getOrNull(decodeAgentId(route.params.agentId));
  if (
    environmentId === null ||
    orgId === null ||
    (route.params.agentId !== undefined && !agentId)
  ) {
    return (
      <FormFrame title="Agent" onClose={() => navigation.goBack()}>
        <EmptyState
          variant="plain"
          title="This link doesn't name an agent"
          detail="Open an agent from its chat."
        />
      </FormFrame>
    );
  }
  return agentId === null ? (
    <LeadForm
      environmentId={environmentId}
      orgId={orgId}
      lead={null}
      suggested={route.params.suggest === "chief" ? AVALON_CHIEF_OF_STAFF : NEW_LEAD}
    />
  ) : (
    <EditLead environmentId={environmentId} orgId={orgId} agentId={agentId} />
  );
}

function FormFrame(props: {
  readonly title: string;
  readonly onClose: () => void;
  readonly confirm?: ComponentProps<typeof AppBar>["confirm"];
  readonly children: ReactNode;
}) {
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar title={props.title} onClose={props.onClose} confirm={props.confirm} />
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          automaticallyAdjustKeyboardInsets
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 12 }}
        >
          {props.children}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

function EditLead(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
}) {
  const navigation = useNavigation();
  const result = useAtomValue(
    avalonClient.leads({ environmentId: props.environmentId, input: { orgId: props.orgId } }),
  );
  const lead = AsyncResult.isSuccess(result)
    ? (result.value.leads.find((held) => held.agentId === props.agentId) ?? null)
    : null;
  if (lead !== null) {
    return <LeadForm environmentId={props.environmentId} orgId={props.orgId} lead={lead} />;
  }
  return (
    <FormFrame title="Edit agent" onClose={() => navigation.goBack()}>
      {AsyncResult.isInitial(result) ? (
        <View className="items-center py-12">
          <AppActivityIndicator />
        </View>
      ) : (
        <EmptyState
          variant="plain"
          title={AVALON_AGENT_PAGE.loadFailed}
          detail="Close this and open the agent again."
        />
      )}
    </FormFrame>
  );
}

function LeadForm(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly lead: AvalonLeadProfile | null;
  readonly suggested?: AvalonLeadDraft;
}) {
  const navigation = useNavigation();
  const m = useMessages();
  const { environmentId, orgId, lead } = props;
  const creating = lead === null;
  const [initial] = useState<AvalonLeadDraft>(() =>
    lead === null ? (props.suggested ?? NEW_LEAD) : avalonLeadDraftOf(lead),
  );
  const [draft, setDraft] = useState(initial);
  // A new company's first agent asks what it sells; the answer opens What we sell.
  const [sells, setSells] = useState("");
  const startWhatWeSell = useAtomCommand(avalonClient.docStartWhatWeSell, { reportFailure: false });
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<{
    readonly field: keyof AvalonLeadDraft | null;
    readonly text: string;
  } | null>(null);
  // Set once the save lands, so the removal guard lets the form close.
  const saved = useRef(false);
  const create = useAtomCommand(avalonClient.leadCreate, { reportFailure: false });
  const update = useAtomCommand(avalonClient.leadUpdate, { reportFailure: false });
  const allowed = useAtomValue(
    (creating ? avalonClient.leadCreate : avalonClient.leadUpdate).permissionAtom(environmentId),
  );
  // The org's first agent picks the model; the host gives every later one the same.
  const leads = useAtomValue(avalonClient.leads({ environmentId, input: { orgId } }));
  const [noModels, setNoModels] = useState(false);
  const firstAgent =
    creating &&
    (noModels ||
      (AsyncResult.isSuccess(leads) &&
        leads.value.leads.every((held) => held.retired !== undefined)));
  const { modelOptions, checking } = useAvalonAgentModelOptions(environmentId);
  const defaults = Option.getOrNull(
    AsyncResult.value(
      useAtomValue(
        creating ? avalonClient.agentDefaults({ environmentId, input: { orgId } }) : noDefaultsAtom,
      ),
    ),
  );
  const [pickedModel, setPickedModel] = useState<ModelSelection | null>(null);
  const model = avalonLeadFormModel(
    modelOptions.map((option) => option.selection),
    pickedModel ?? defaults?.model,
    (starting) => avalonPickedModel(modelOptions, starting),
  );
  const createModel = avalonLeadCreateModel({
    firstAgent,
    picked: pickedModel !== null,
    model,
    hostDefault: defaults?.model,
  });
  const needsModel =
    creating && (AsyncResult.isInitial(leads) || (model === null && (firstAgent || !checking)));
  const noModel = avalonLeadNoModel(useEnvironmentScope(environmentId, AuthProvidersManageScope));
  const dirty =
    draft.name !== initial.name ||
    draft.area !== initial.area ||
    draft.charter !== initial.charter ||
    draft.intro !== initial.intro ||
    sells.trim() !== "";

  useAvalonPreventRemove(dirty || saving, ({ data }) => {
    if (saved.current) {
      navigation.dispatch(data.action);
      return;
    }
    if (saving) return;
    Dialog.alert(
      creating ? "Discard this agent?" : "Discard changes?",
      "What you typed will be lost.",
      [
        { text: "Keep editing", style: "cancel" },
        {
          text: "Discard",
          style: "destructive",
          onPress: () => navigation.dispatch(data.action),
        },
      ],
      { cancelable: true },
    );
  });

  const set = (patch: Partial<AvalonLeadDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setProblem(null);
  };

  // Chat titles read lead names from the directory.
  const refreshLeads = () => refreshAvalonAgents(environmentId, orgId);

  const save = async () => {
    if (saving || needsModel) return;
    const checked = avalonLeadDraftCheck(draft);
    if (!checked.ok) {
      setProblem({ field: checked.field, text: checked.problem });
      return;
    }
    const { name, domain, charter, intro } = checked;
    if (lead !== null) {
      const changes = avalonLeadChanges(lead, checked);
      if (changes === null) {
        saved.current = true;
        navigation.goBack();
        return;
      }
      setSaving(true);
      const result = await update({
        environmentId,
        input: { orgId, agentId: lead.agentId, ...changes },
      });
      setSaving(false);
      if (!AsyncResult.isSuccess(result)) {
        setProblem({
          field: null,
          text: avalonLeadSaveProblem(
            AsyncResult.isFailure(result) ? squashAtomCommandFailure(result) : null,
            false,
          ),
        });
        return;
      }
      saved.current = true;
      refreshLeads();
      navigation.goBack();
      return;
    }
    setSaving(true);
    const result = await create({
      environmentId,
      input: {
        orgId,
        name,
        domain,
        charter,
        ...(intro === "" ? undefined : { intro }),
        ...(createModel === undefined ? undefined : { model: createModel }),
      },
    });
    setSaving(false);
    if (!AsyncResult.isSuccess(result)) {
      const cause = AsyncResult.isFailure(result) ? squashAtomCommandFailure(result) : null;
      // Another device retired the last agent meanwhile: the model is this form's to choose.
      if (typeof cause === "object" && cause !== null && "reason" in cause) {
        if (cause.reason === "no_models") setNoModels(true);
      }
      setProblem({ field: null, text: avalonLeadSaveProblem(cause, true) });
      return;
    }
    // Unsaved, the agent asks it itself in the first chat; the agent is made either way.
    if (firstAgent && sells.trim() !== "")
      await startWhatWeSell({
        environmentId,
        input: { orgId, sells: sells.trim().slice(0, AVALON_SET_UP.max) },
      });
    saved.current = true;
    refreshLeads();
    navigation.goBack();
    navigation.navigate("AvalonChat", { environmentId, orgId, chatId: result.value.ownerChatId });
  };

  const left = AVALON_LEAD_CHARTER_MAX - draft.charter.length;
  const ready = creating ? avalonAgentReadyCharacterLine(draft) : null;
  // Create waits for a valid form, and says why once something is typed: an empty name only
  // shows "Required" in its field, so a fresh form opens without an error.
  const checked = avalonLeadDraftCheck(draft);
  const held =
    checked.ok || draft.name.trim() === "" ? null : { field: checked.field, text: checked.problem };
  const shown = problem ?? held;
  const nameProblem = shown?.field === "name" || shown?.field === "area" ? shown.text : null;
  return (
    <FormFrame
      title={creating ? "New agent" : "Edit agent"}
      onClose={() => navigation.goBack()}
      confirm={{
        label: creating ? "Create" : "Save",
        onPress: () => void save(),
        loading: saving,
        disabled: !allowed || saving || !checked.ok || (!creating && !dirty) || needsModel,
      }}
    >
      {problem?.field === null ? <ErrorBanner message={problem.text} /> : null}
      {firstAgent ? (
        <View className="gap-1">
          <ListSection title={AVALON_SET_UP.question}>
            <TextInput
              multiline
              accessibilityLabel={AVALON_SET_UP.question}
              value={sells}
              editable={allowed && !saving}
              maxLength={AVALON_SET_UP.max}
              onChangeText={setSells}
              placeholder={AVALON_SET_UP.example}
              placeholderTextColorClassName="accent-placeholder"
              textAlignVertical="top"
              className="min-h-14 px-4 py-2.5 font-sans text-base leading-normal text-foreground"
            />
          </ListSection>
          <Note problem={null} hint={AVALON_SET_UP.hint} />
        </View>
      ) : null}
      {allowed ? null : (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {creating
            ? "This phone isn't allowed to add agents on this server."
            : "This phone isn't allowed to change agents on this server."}
        </Text>
      )}
      <View className="gap-1">
        <ListSection>
          <Field
            label="Name"
            value={draft.name}
            placeholder={m(AVALON_AGENTS_COPY.required)}
            maxLength={AVALON_LEAD_NAME_MAX}
            editable={allowed && !saving}
            autoFocus={creating && initial.name === ""}
            autoCapitalize="words"
            onChange={(name) => set({ name })}
          />
          {creating ? null : (
            <Field
              label="Area"
              value={draft.area}
              placeholder="e.g. Growth, Finance"
              maxLength={40}
              editable={allowed && !saving}
              autoCapitalize="sentences"
              borderTop
              onChange={(area) => set({ area })}
            />
          )}
        </ListSection>
        {creating ? (
          nameProblem === null && ready === null ? null : (
            <Note problem={nameProblem} hint={ready ?? ""} />
          )
        ) : (
          <Note problem={nameProblem} hint="Leave blank to use the name." />
        )}
      </View>
      <View className="gap-1">
        <ListSection title={AVALON_AGENTS_COPY.charterLabel}>
          <TextInput
            multiline
            accessibilityLabel={AVALON_AGENTS_COPY.charterLabel}
            value={draft.charter}
            editable={allowed && !saving}
            maxLength={AVALON_LEAD_CHARTER_MAX}
            onChangeText={(charter) => set({ charter })}
            placeholder={AVALON_AGENTS_COPY.charterExample}
            placeholderTextColorClassName="accent-placeholder"
            textAlignVertical="top"
            className="min-h-24 px-4 py-2.5 font-sans text-base leading-normal text-foreground"
          />
        </ListSection>
        <Note
          problem={shown?.field === "charter" ? shown.text : null}
          hint={left <= 100 ? `${left} characters left.` : m(AVALON_AGENTS_COPY.charterHint)}
        />
      </View>
      {creating && (AsyncResult.isInitial(leads) || (firstAgent && checking && model === null)) ? (
        <AppActivityIndicator />
      ) : firstAgent || (creating && !checking && model === null) ? (
        <View className="gap-1">
          <ListSection title={AVALON_LEAD_MODELS.title}>
            {model === null ? (
              noModel.signIn === null ? null : (
                <ListActionRow
                  tone="accent"
                  label={m(noModel.signIn)}
                  onPress={() => navigation.navigate("SettingsProviderAccounts")}
                />
              )
            ) : (
              <>
                <AvalonAgentModelRow
                  label={AVALON_AGENT_PAGE.model}
                  value={model}
                  options={modelOptions}
                  disabled={!allowed || saving}
                  onPick={(selection) => setPickedModel(avalonPickedModel(modelOptions, selection))}
                />
                <AvalonAgentEffortRow
                  label={AVALON_AGENT_PAGE.effort}
                  value={model}
                  options={modelOptions}
                  disabled={!allowed || saving}
                  onPick={setPickedModel}
                />
              </>
            )}
          </ListSection>
          {model === null ? null : <AvalonAgentEffortAdvice value={model} options={modelOptions} />}
          {model === null ? <Note problem={m(noModel.detail)} hint="" /> : null}
        </View>
      ) : null}
      <View className="gap-1">
        <ListSection title={AVALON_AGENTS_COPY.introLabel}>
          <TextInput
            multiline
            accessibilityLabel={AVALON_AGENTS_COPY.introLabel}
            value={draft.intro}
            editable={allowed && !saving}
            maxLength={AVALON_LEAD_INTRO_MAX}
            onChangeText={(intro) => set({ intro })}
            placeholder={AVALON_AGENT_PAGE.introPlaceholder}
            placeholderTextColorClassName="accent-placeholder"
            textAlignVertical="top"
            className="min-h-14 px-4 py-2.5 font-sans text-base leading-normal text-foreground"
          />
        </ListSection>
        {shown?.field === "intro" ? <Note problem={shown.text} hint="" /> : null}
      </View>
    </FormFrame>
  );
}

/** Under a group: what to fix when the save was held back, else what the fields mean. */
function Note(props: { readonly problem: string | null; readonly hint: string }) {
  return (
    <Text
      textRole="footnote"
      accessibilityLiveRegion={props.problem === null ? "none" : "polite"}
      className={
        props.problem === null ? "px-4 text-foreground-muted" : "px-4 text-danger-foreground"
      }
    >
      {props.problem ?? props.hint}
    </Text>
  );
}

function Field(props: {
  readonly label: string;
  readonly value: string;
  readonly placeholder?: string;
  readonly maxLength: number;
  readonly editable: boolean;
  readonly autoFocus?: boolean;
  readonly autoCapitalize: "words" | "sentences";
  readonly borderTop?: boolean;
  readonly onChange: (value: string) => void;
}) {
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  return (
    <AvalonWorkFieldBox
      label={props.label}
      input={input}
      className={props.borderTop ? "border-t border-border-subtle" : undefined}
    >
      <TextInput
        ref={input}
        accessibilityLabel={props.label}
        value={props.value}
        editable={props.editable}
        autoFocus={props.autoFocus}
        autoCapitalize={props.autoCapitalize}
        maxLength={props.maxLength}
        onChangeText={props.onChange}
        textAlignVertical="center"
        placeholder={props.placeholder}
        placeholderTextColorClassName="accent-placeholder"
        className="min-h-8 font-sans text-base text-foreground"
      />
    </AvalonWorkFieldBox>
  );
}
