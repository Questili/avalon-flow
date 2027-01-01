import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { avalonBillSenderToday } from "@t3tools/client-runtime/avalon/avalonBillSenders";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import {
  AVALON_COMPANY,
  AVALON_COMPANY_SETTINGS,
  avalonCompanyClash,
  avalonCompanyDraftEdit,
  avalonCompanyDraftOf,
  avalonCompanyEditSections,
  avalonCompanyFirstFields,
  avalonCompanyNamed,
  avalonCompanyGroups,
  avalonCompanyInput,
  type AvalonCompanyFieldId,
} from "@t3tools/client-runtime/avalon/avalonCompanyProfile";
import { avalonNow } from "@t3tools/client-runtime/avalon/avalonNow";
import { avalonFormTyped } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import type { AvalonCompanyProfile } from "@t3tools/contracts/avalonFinance";
import { useGT, useMessages } from "gt-react-native";
import { useState, type ComponentType } from "react";

import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListSection } from "../../components/ui/ListSection";
import { AvalonCountryPicker } from "./components/AvalonCountryPicker";
import { AvalonDayField } from "./components/AvalonDayField";
import { FormMessage, FormShell, NO_LINK, targetOf } from "./components/AvalonFormShell";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import {
  AvalonGateView,
  AvalonWorkLoading,
  AvalonWorkTextField,
  useAvalonAskBeforeDiscard,
} from "./components/AvalonWorkPieces";
import { sayAvalonEngineDone } from "./engine/engineDone";
import { avalonClient } from "./state/avalonClient";
import { useAvalonFormLatch, useAvalonFormLatest } from "./state/avalonFormLatch";
import { useAvalonGate, useAvalonHostAt } from "./state/useAvalonHost";
import { useAvalonCompanyProfile, useAvalonCompanySave } from "./state/useAvalonMoney";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

type Editing = AvalonWorkTarget & {
  readonly profile: AvalonCompanyProfile;
  readonly latestProfile: AvalonCompanyProfile;
  readonly refresh: () => void;
};

/** Opens a form on the company's details for someone who may change them, and says why not otherwise. */
export function AvalonCompanyEditing(
  props: AvalonWorkTarget & { readonly title: string; readonly form: ComponentType<Editing> },
) {
  const { environmentId, orgId } = props;
  const gate = useAvalonGate(
    avalonClient.companyProfileSet.permissionStateAtom(environmentId),
    environmentId,
  );
  const { state, refresh } = useAvalonCompanyProfile(props, gate === null);
  const link = avalonHostLink(useAvalonHostAt(environmentId));
  const key = `${environmentId}:${orgId}`;
  const liveProfile = gate === null && state._tag === "ready" ? state.value : null;
  // Once loaded, keep the form mounted and opened fields latched across refreshes and reconnects,
  // while advancing `latestRev` so a retry after a conflict sends the server's current revision.
  const latched = useAvalonFormLatch(key, liveProfile);
  const latest = useAvalonFormLatest(key, liveProfile);
  const Form = props.form;
  if (latched !== null)
    return (
      <Form
        key={key}
        environmentId={environmentId}
        orgId={orgId}
        profile={latched}
        latestProfile={latest ?? latched}
        refresh={refresh}
      />
    );
  return (
    <FormMessage title={props.title}>
      {gate !== null || state._tag === "refused" ? (
        <AvalonGateView
          gate={gate ?? "refused"}
          refused={AVALON_COMPANY.onlyOwner}
          label={AVALON_COMPANY.title}
        />
      ) : state._tag === "loading" && link === "offline" ? (
        <AvalonGateView
          gate="offline"
          refused={AVALON_COMPANY.onlyOwner}
          label={AVALON_COMPANY.title}
        />
      ) : state._tag === "loading" ? (
        <AvalonWorkLoading label={AVALON_COMPANY.loading} />
      ) : (
        <AvalonLoadFailed
          variant="sheet"
          title={AVALON_COMPANY.loadFailed}
          cause={state._tag === "failed" ? state.cause : null}
          onRetry={refresh}
        />
      )}
    </FormMessage>
  );
}

export type AvalonCompanyFormParams = { readonly environmentId: string; readonly orgId: string };

export function AvalonCompanyFormScreen({ route }: StaticScreenProps<AvalonCompanyFormParams>) {
  const target = targetOf(route.params);
  return target === null ? (
    <FormMessage title={AVALON_COMPANY_SETTINGS.editTitle}>{NO_LINK}</FormMessage>
  ) : (
    <AvalonCompanyEditing
      {...target}
      title={AVALON_COMPANY_SETTINGS.editTitle}
      form={CompanyForm}
    />
  );
}

function CompanyForm(props: Editing) {
  const gt = useGT();
  const navigation = useNavigation();
  const { environmentId, orgId, profile } = props;
  const saveOver = useAvalonCompanySave(props);
  const [now] = useState(avalonNow);
  const [base, setBase] = useState(profile);
  const opened = avalonCompanyDraftOf(base);
  const [draft, setDraft] = useState(opened);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const m = useMessages();
  const first = all ? null : avalonCompanyFirstFields(profile, draft, m);
  const dirty = avalonFormTyped(opened, draft);
  const leave = useAvalonAskBeforeDiscard(dirty, undefined, saving);
  const change = (id: AvalonCompanyFieldId, value: string | boolean) => {
    setDraft(avalonCompanyDraftEdit(draft, id, value));
    setProblem(null);
  };
  const save = async () => {
    if (!dirty) {
      leave();
      return navigation.goBack();
    }
    setProblem(null);
    setSaving(true);
    const done = await saveOver({
      base,
      draft,
      live: props.latestProfile,
      draftOf: avalonCompanyDraftOf,
      groups: avalonCompanyGroups,
      check: (latest, typed) => avalonCompanyInput(orgId, latest, typed),
      saved: (one) => avalonCompanyClash(one, m),
      m,
    });
    setSaving(false);
    if (done._tag === "invalid") {
      const { problems } = done.checked;
      // A problem is never left behind the fold.
      if (first?.some((field) => problems[field.id] !== undefined) !== true) setAll(true);
      return setProblem(Object.values(problems).join("\n"));
    }
    props.refresh();
    if (done._tag === "clash") {
      setBase(done.base);
      setDraft(done.draft);
      setAll(true);
    }
    if (done._tag !== "saved") return setProblem(done.problem);
    if (done.note !== null) sayAvalonEngineDone({ environmentId, orgId }, m(done.note), null);
    leave();
    navigation.goBack();
  };
  return (
    <FormShell
      title={
        avalonCompanyNamed(profile)
          ? AVALON_COMPANY_SETTINGS.editTitle
          : m(AVALON_COMPANY.firstTitle)
      }
      submit={AVALON_COMPANY.save}
      saving={saving}
      canSave
      guardBack={dirty || saving}
      problem={problem}
      onSave={() => void save()}
    >
      {(first === null
        ? avalonCompanyEditSections(profile, draft)
        : [{ title: null, fields: first }]
      ).map((section) => (
        <ListSection
          key={section.title}
          {...(section.title === null ? {} : { title: section.title })}
        >
          {section.fields.map((field) =>
            field.choice ? (
              <ListChoiceRow
                key={field.id}
                label={m(field.label)}
                selected={draft[field.id] !== ""}
                disabled={saving}
                onPress={() => change(field.id, draft[field.id] === "")}
              />
            ) : field.id === "country" ? (
              <AvalonCountryPicker
                key={field.id}
                label={m(field.label)}
                value={draft.country === "" ? null : draft.country}
                disabled={saving}
                onPick={(code) => change("country", code)}
              />
            ) : field.day ? (
              <AvalonDayField
                key={field.id}
                label={m(field.label)}
                day={draft[field.id] === "" ? null : draft[field.id]}
                zone={null}
                now={now}
                none={AVALON_COMPANY.notSet}
                choices={[{ label: gt`Today`, day: avalonBillSenderToday(now) }]}
                latest={avalonBillSenderToday(now)}
                disabled={saving}
                onPick={(day) => change(field.id, day ?? "")}
              />
            ) : (
              <AvalonWorkTextField
                key={field.id}
                label={m(field.label)}
                value={draft[field.id]}
                {...(field.placeholder === undefined ? {} : { placeholder: field.placeholder })}
                {...(field.code
                  ? { keyboard: "plain" as const }
                  : field.phone
                    ? { keyboard: "phone" as const }
                    : {})}
                hint={m(field.help)}
                multiline={field.multiline === true}
                disabled={saving || (field.id === "taxNumber" && draft.notRegistered !== "")}
                onChangeText={(text) => change(field.id, text)}
              />
            ),
          )}
          {first === null ? null : (
            <ListActionRow
              tone="accent"
              label={m(AVALON_COMPANY.moreDetails)}
              icon="chevron.down"
              disabled={saving}
              onPress={() => setAll(true)}
            />
          )}
        </ListSection>
      ))}
    </FormShell>
  );
}
