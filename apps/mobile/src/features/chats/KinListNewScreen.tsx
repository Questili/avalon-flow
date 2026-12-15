import { useKinPreventRemove } from "./kinFormNavigation";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  KIN_LIST_NEW as COPY,
  KIN_LIST_NEW_FIELD_TYPES,
  kinListNewCheck,
  kinListNewEmptyDraft,
  kinListNewField,
  type KinListNewDraft,
  type KinListNewProblems,
} from "@t3tools/client-runtime/kin/kinListNew";
import {
  EnvironmentId,
  KinOrgId,
  kinOwnerLevel,
  type KinListNewFieldType,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { Menu } from "../../components/ui/Menu";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { KinScrollView } from "./components/KinScrollView";
import { KinWorkTextField } from "./components/KinWorkPieces";
import { useKinListViewer } from "./state/kinChatOnly";
import { useKinListNew } from "./state/useKinMoney";
import type { KinWorkTarget } from "./state/useKinWork";

export type KinListNewParams = {
  readonly environmentId: string;
  readonly orgId: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(KinOrgId);

/** New list, from Lists: a name, typed fields and categories; opens the list it made. */
export function KinListNewScreen({ route }: StaticScreenProps<KinListNewParams>) {
  const m = useMessages();
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  if (environmentId === null || orgId === null)
    return (
      <View collapsable={false} className="flex-1 bg-screen">
        <AppBar title={m(COPY.title)} onClose={() => navigation.goBack()} />
      </View>
    );
  return <NewListForm environmentId={environmentId} orgId={orgId} />;
}

function NewListForm(props: KinWorkTarget) {
  const { environmentId, orgId } = props;
  const m = useMessages();
  const navigation = useNavigation();
  const { allowed, create } = useKinListNew(props);
  const ownerLevel = kinOwnerLevel(useKinListViewer(environmentId, orgId)?.access);
  const fieldTypes = ownerLevel
    ? KIN_LIST_NEW_FIELD_TYPES
    : KIN_LIST_NEW_FIELD_TYPES.filter((type) => type !== "money");
  const [draft, setDraft] = useState<KinListNewDraft>(kinListNewEmptyDraft);
  const [rows, setRows] = useState(0);
  const [problems, setProblems] = useState<KinListNewProblems>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const saved = useRef(false);

  const dirty =
    draft.name.trim() !== "" ||
    draft.fields.length > 0 ||
    draft.categories.trim() !== "" ||
    draft.amount;
  useKinPreventRemove(dirty || saving, ({ data }) => {
    if (saved.current) return navigation.dispatch(data.action);
    if (saving) return;
    Dialog.alert(m(COPY.discardTitle), undefined, [
      { text: m(COPY.keepEditing), style: "cancel" },
      {
        text: m(COPY.discard),
        style: "destructive",
        onPress: () => navigation.dispatch(data.action),
      },
    ]);
  });

  const edit = (patch: Partial<KinListNewDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setProblems({});
  };
  const editField = (id: string, patch: Partial<KinListNewDraft["fields"][number]>) =>
    edit({
      fields: draft.fields.map((field) => (field.id === id ? { ...field, ...patch } : field)),
    });

  const save = async () => {
    if (saving) return;
    setProblem(null);
    const checked = kinListNewCheck(orgId, draft, m);
    if (!checked.ok) return setProblems(checked.problems);
    setSaving(true);
    const outcome = await create(checked.input, m);
    setSaving(false);
    if (!outcome.ok) return setProblem(outcome.problem);
    saved.current = true;
    navigation.goBack();
    navigation.navigate("KinList", { environmentId, orgId, list: outcome.list.list });
  };

  const warn = (text: string | undefined) =>
    text === undefined ? null : (
      <Text
        textRole="footnote"
        accessibilityLiveRegion="polite"
        className="px-4 text-danger-foreground"
      >
        {text}
      </Text>
    );
  const off = !allowed || saving;

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={m(COPY.title)}
        onClose={() => navigation.goBack()}
        confirm={{
          label: m(COPY.create),
          onPress: () => void save(),
          loading: saving,
          disabled: off,
        }}
      />
      <ScreenContent surface="screen">
        <KinScrollView
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
          {problem === null ? null : <ErrorBanner message={problem} />}
          <Text textRole="footnote" className="px-2 text-foreground-muted">
            {m(COPY.description)}
          </Text>
          <View className="gap-2">
            <ListSection>
              <KinWorkTextField
                label={m(COPY.name)}
                value={draft.name}
                placeholder={m(COPY.namePlaceholder)}
                maxLength={60}
                disabled={off}
                autoFocus
                onChangeText={(name) => edit({ name })}
              />
            </ListSection>
            {warn(problems.name)}
          </View>
          {draft.fields.map((field, index) => {
            const type = m(COPY.types[field.type]);
            return (
              <View key={field.id} className="gap-2">
                <ListSection {...(index === 0 ? { title: m(COPY.fields) } : {})}>
                  <KinWorkTextField
                    label={m(COPY.fieldLabel)}
                    value={field.label}
                    maxLength={60}
                    disabled={off}
                    autoFocus={field.label === ""}
                    remove={{
                      label: m(COPY.removeField),
                      onPress: () =>
                        edit({ fields: draft.fields.filter((one) => one.id !== field.id) }),
                    }}
                    onChangeText={(label) => editField(field.id, { label })}
                  />
                  <Menu
                    title={m(COPY.fieldType)}
                    accessibilityRole="button"
                    accessibilityLabel={`${m(COPY.fieldType)}: ${type}`}
                    actions={fieldTypes.map((one) => ({
                      id: one,
                      title: m(COPY.types[one]),
                      state: one === field.type ? ("on" as const) : ("off" as const),
                    }))}
                    onPressAction={({ nativeEvent: { event } }) => {
                      if (off) return;
                      const picked = fieldTypes.find((one) => one === event);
                      if (picked !== undefined)
                        editField(field.id, { type: picked as KinListNewFieldType });
                    }}
                  >
                    <View pointerEvents="none">
                      <ListRowLayout label={m(COPY.fieldType)} detail={type} disabled={off} />
                    </View>
                  </Menu>
                  {field.type === "choice" ? (
                    <KinWorkTextField
                      label={m(COPY.choices)}
                      value={field.choices}
                      placeholder={m(COPY.choicesHelp)}
                      disabled={off}
                      onChangeText={(choices) => editField(field.id, { choices })}
                    />
                  ) : null}
                </ListSection>
                {warn(problems.field?.[field.id])}
              </View>
            );
          })}
          <View className="gap-2">
            <ListSection
              {...(draft.fields.length === 0 ? { title: m(COPY.fields) } : {})}
              footer={m(COPY.fieldsHelp)}
            >
              <ListActionRow
                icon="plus"
                tone="accent"
                label={m(COPY.addField)}
                disabled={off}
                onPress={() => {
                  edit({ fields: [...draft.fields, kinListNewField(`field-${rows}`)] });
                  setRows(rows + 1);
                }}
              />
            </ListSection>
            {warn(problems.fields)}
          </View>
          <View className="gap-2">
            <ListSection footer={m(COPY.categoriesHelp)}>
              <KinWorkTextField
                label={m(COPY.categories)}
                value={draft.categories}
                disabled={off}
                onChangeText={(categories) => edit({ categories })}
              />
            </ListSection>
            {warn(problems.categories)}
          </View>
          {ownerLevel ? (
            <ListSection footer={m(COPY.amountHelp)}>
              <ListToggleRow
                label={m(COPY.amount)}
                value={draft.amount}
                disabled={off}
                onValueChange={(amount) => edit({ amount })}
              />
            </ListSection>
          ) : null}
        </KinScrollView>
      </ScreenContent>
    </View>
  );
}
