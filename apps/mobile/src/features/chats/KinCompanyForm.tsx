import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { kinBillSenderToday } from "@t3tools/client-runtime/kin/kinBillSenders";
import {
  KIN_COMPANY,
  KIN_COMPANY_SETTINGS,
  kinCompanyDraftEdit,
  kinCompanyDraftOf,
  kinCompanyEditSections,
  kinCompanyInput,
  type KinCompanyFieldId,
} from "@t3tools/client-runtime/kin/kinCompanyProfile";
import { kinListSend } from "@t3tools/client-runtime/kin/kinLists";
import { kinNow } from "@t3tools/client-runtime/kin/kinNow";
import { kinFormTyped } from "@t3tools/client-runtime/kin/kinWorkForms";
import type { KinCompanyProfile } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState, type ComponentType } from "react";

import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListSection } from "../../components/ui/ListSection";
import { useAtomCommand } from "../../state/use-atom-command";
import { KinCountryPicker } from "./components/KinCountryPicker";
import { KinDayField } from "./components/KinDayField";
import { FormMessage, FormShell, NO_LINK, targetOf } from "./components/KinFormShell";
import { KinLoadFailed } from "./components/KinLoadFailed";
import {
  KinGateView,
  KinWorkLoading,
  KinWorkTextField,
  useKinAskBeforeDiscard,
} from "./components/KinWorkPieces";
import { kinClient } from "./state/kinClient";
import { kinHostConnected, useKinGate } from "./state/useKinHost";
import { useKinCompanyProfile } from "./state/useKinMoney";
import type { KinWorkTarget } from "./state/useKinWork";

type Editing = KinWorkTarget & {
  readonly profile: KinCompanyProfile;
  readonly refresh: () => void;
};

/** Opens a form on the company's details for someone who may change them, and says why not otherwise. */
export function KinCompanyEditing(
  props: KinWorkTarget & { readonly title: string; readonly form: ComponentType<Editing> },
) {
  const { environmentId, orgId } = props;
  const gate = useKinGate(kinClient.companyRead.permissionStateAtom(environmentId), environmentId);
  const canEdit = useAtomValue(kinClient.companyProfileSet.permissionAtom(environmentId));
  const { state, refresh } = useKinCompanyProfile(props, gate === null);
  const Form = props.form;
  if (gate === null && canEdit && state._tag === "ready")
    return (
      <Form environmentId={environmentId} orgId={orgId} profile={state.value} refresh={refresh} />
    );
  return (
    <FormMessage title={props.title}>
      {gate !== null || !canEdit || state._tag === "refused" ? (
        <KinGateView
          gate={gate ?? "refused"}
          refused={KIN_COMPANY.onlyOwner}
          label={KIN_COMPANY.title}
        />
      ) : state._tag === "loading" ? (
        <KinWorkLoading label={KIN_COMPANY.loading} />
      ) : (
        <KinLoadFailed
          variant="sheet"
          title={KIN_COMPANY.loadFailed}
          cause={state._tag === "failed" ? state.cause : null}
          onRetry={refresh}
        />
      )}
    </FormMessage>
  );
}

export type KinCompanyFormParams = { readonly environmentId: string; readonly orgId: string };

export function KinCompanyFormScreen({ route }: StaticScreenProps<KinCompanyFormParams>) {
  const target = targetOf(route.params);
  return target === null ? (
    <FormMessage title={KIN_COMPANY_SETTINGS.editTitle}>{NO_LINK}</FormMessage>
  ) : (
    <KinCompanyEditing {...target} title={KIN_COMPANY_SETTINGS.editTitle} form={CompanyForm} />
  );
}

function CompanyForm(props: Editing) {
  const gt = useGT();
  const navigation = useNavigation();
  const { environmentId, orgId, profile } = props;
  const set = useAtomCommand(kinClient.companyProfileSet, { reportFailure: false });
  const [now] = useState(kinNow);
  const [opened] = useState(() => kinCompanyDraftOf(profile));
  const [draft, setDraft] = useState(opened);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const leave = useKinAskBeforeDiscard(kinFormTyped(opened, draft));
  const change = (id: KinCompanyFieldId, value: string | boolean) => {
    setDraft(kinCompanyDraftEdit(draft, id, value));
    setProblem(null);
  };
  const save = async () => {
    const checked = kinCompanyInput(orgId, profile, draft);
    setProblem(checked.ok ? null : Object.values(checked.problems).join("\n"));
    if (!checked.ok) return;
    const { input } = checked;
    if (input !== null) {
      setSaving(true);
      const outcome = await kinListSend({
        online: () => kinHostConnected(environmentId),
        send: () => set({ environmentId, input }),
      });
      setSaving(false);
      props.refresh();
      if (!outcome.ok) return setProblem(outcome.changed ? KIN_COMPANY.changed : outcome.problem);
    }
    leave();
    navigation.goBack();
  };
  return (
    <FormShell
      title={KIN_COMPANY_SETTINGS.editTitle}
      submit={KIN_COMPANY.save}
      saving={saving}
      canSave
      problem={problem}
      onSave={() => void save()}
    >
      {kinCompanyEditSections(profile, draft).map((section) => (
        <ListSection key={section.title} title={section.title}>
          {section.fields.map((field) =>
            field.choice ? (
              <ListChoiceRow
                key={field.id}
                label={field.label}
                selected={draft[field.id] !== ""}
                disabled={saving}
                onPress={() => change(field.id, draft[field.id] === "")}
              />
            ) : field.id === "country" ? (
              <KinCountryPicker
                key={field.id}
                label={field.label}
                value={draft.country === "" ? null : draft.country}
                disabled={saving}
                onPick={(code) => change("country", code)}
              />
            ) : field.day ? (
              <KinDayField
                key={field.id}
                label={field.label}
                day={draft[field.id] === "" ? null : draft[field.id]}
                zone={null}
                now={now}
                none={KIN_COMPANY.notSet}
                choices={[{ label: gt`Today`, day: kinBillSenderToday(now) }]}
                latest={kinBillSenderToday(now)}
                disabled={saving}
                onPick={(day) => change(field.id, day ?? "")}
              />
            ) : (
              <KinWorkTextField
                key={field.id}
                label={field.label}
                value={draft[field.id]}
                {...(field.placeholder === undefined ? {} : { placeholder: field.placeholder })}
                {...(field.code ? { keyboard: "plain" as const } : {})}
                multiline={field.multiline === true}
                disabled={saving || (field.id === "taxNumber" && draft.notRegistered !== "")}
                onChangeText={(text) => change(field.id, text)}
              />
            ),
          )}
        </ListSection>
      ))}
    </FormShell>
  );
}
