import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { AVALON_GUIDE_COPY } from "@t3tools/client-runtime/avalon/avalonGuides";
import {
  AVALON_PERSONAL_PLAN_ADVICE,
  avalonOnPersonalPlan,
} from "@t3tools/client-runtime/avalon/avalonPlanAdvice";
import {
  AVALON_NEW_TEAMMATE_SEES,
  AVALON_PLACE_SWITCHES,
  AVALON_TEAMMATE_NAME_MAX,
  AVALON_TEAM_ADD_COPY,
  AVALON_TEAM_COPY,
  AVALON_TEAM_GROUPS as GROUPS,
  AVALON_TEAM_ONLY_OWNER,
  avalonInviteTyped,
  avalonRemovedNamesake,
  avalonTeammateNameCheck,
  avalonTeammateNameMatch,
  type AvalonMadeInvite,
} from "@t3tools/client-runtime/avalon/avalonTeam";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonPersonPlaceSwitches } from "@t3tools/contracts/avalonPeople";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useMessages } from "gt-react-native";
import { useState, useRef, type ComponentRef } from "react";
import { TextInput, View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { AvalonInviteLink } from "./components/AvalonInviteLink";
import { avalonClient } from "./state/avalonClient";
import { useAvalonTeam, type AvalonTeamTarget } from "./state/useAvalonTeam";
import {
  AvalonFoldSection,
  AvalonGateView,
  AvalonWorkFieldBox,
  AvalonWorkToggleRow,
  useAvalonAskBeforeDiscard,
} from "./components/AvalonWorkPieces";

export type AvalonInviteParams = { readonly environmentId: string; readonly orgId: string };

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);

/** Adds a teammate by name, then shows the link to send them. */
export function AvalonInviteScreen({ route }: StaticScreenProps<AvalonInviteParams>) {
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  if (environmentId === null || orgId === null) {
    return (
      <View collapsable={false} className="flex-1 bg-screen">
        <AppBar title={AVALON_TEAM_ADD_COPY.title} onClose={() => navigation.goBack()} />
        <ScreenContent surface="screen">
          <AvalonScrollView
            className="flex-1"
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{ padding: 16 }}
          >
            <EmptyState
              variant="plain"
              title="This link doesn't open anything"
              detail="Add a teammate from Team in your Avalon Flow chats."
            />
          </AvalonScrollView>
        </ScreenContent>
      </View>
    );
  }
  return <AvalonInviteForm environmentId={environmentId} orgId={orgId} />;
}

function AvalonInviteForm(target: AvalonTeamTarget) {
  const m = useMessages();
  const nameField = useRef<ComponentRef<typeof TextInput>>(null);
  const navigation = useNavigation();
  const { allowed, gate, actions, list, edits, workspaceName, inviterName } = useAvalonTeam(target);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Held here and nowhere else; closing the sheet drops it.
  const [made, setMade] = useState<AvalonMadeInvite | null>(null);
  const [sees, setSees] = useState<AvalonPersonPlaceSwitches>(AVALON_NEW_TEAMMATE_SEES);
  const mayChooseSees = useAtomValue(
    avalonClient.personSetPlaces.permissionAtom(target.environmentId),
  );
  const checked = avalonTeammateNameCheck(name);
  const match = avalonTeammateNameMatch(list, name);
  // Once the link is made there is nothing left to lose.
  useAvalonAskBeforeDiscard(made === null && avalonInviteTyped({ name, sees }));

  const save = async (
    person: ReturnType<typeof avalonRemovedNamesake> = null,
    newPerson?: true,
  ) => {
    if (saving || !allowed) return;
    if (!checked.ok) return setProblem(checked.problem);
    setSaving(true);
    setProblem(null);
    const result = await actions.makeLink({
      displayName: person?.displayName ?? checked.name,
      personId: person?.personId ?? null,
      ...(newPerson === true ? { newPerson } : {}),
      // Someone coming back gets back what they had; only owners choose what someone new sees.
      ...(person === null && mayChooseSees ? { sees } : {}),
      replaces:
        person === null
          ? null
          : (list?.invites.find((held) => held.personId === person.personId)?.inviteId ?? null),
    });
    setSaving(false);
    if (result.ok) return setMade(result.invite);
    if (result.bringBack !== true) return setProblem(result.problem);
    const removed = mayChooseSees ? avalonRemovedNamesake(list, checked.name) : null;
    // The host's offer to bring back a removed person by this name, instead of a second one.
    Dialog.alert(
      AVALON_TEAM_ADD_COPY.title,
      result.problem,
      [
        { text: "Cancel", style: "cancel" },
        { text: AVALON_TEAM_ADD_COPY.someoneElse, onPress: () => void save(null, true) },
        ...(removed === null
          ? []
          : [{ text: `Bring back ${removed.displayName}`, onPress: () => void save(removed) }]),
      ],
      { cancelable: true },
    );
  };

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={made === null ? AVALON_TEAM_ADD_COPY.title : "Invite link"}
        onClose={() => navigation.goBack()}
        confirm={
          made === null && gate === null
            ? {
                label: AVALON_TEAM_ADD_COPY.submit,
                onPress: () => void save(),
                loading: saving,
                disabled: !allowed || saving || name.trim() === "",
              }
            : undefined
        }
      />
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          automaticallyAdjustKeyboardInsets
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
          {gate !== null ? (
            <AvalonGateView
              gate={gate}
              refused={AVALON_TEAM_ONLY_OWNER}
              label={AVALON_TEAM_ADD_COPY.submit}
            />
          ) : made !== null ? (
            <AvalonInviteLink
              key={made.inviteId}
              invite={made}
              environmentId={target.environmentId}
              orgId={target.orgId}
              list={list}
              edits={edits}
              workspaceName={workspaceName}
              inviterName={inviterName}
            />
          ) : (
            <>
              {problem === null ? null : <ErrorBanner message={m(problem)} />}
              <ListSection footer={AVALON_TEAM_ADD_COPY.detail}>
                <AvalonWorkFieldBox label={AVALON_TEAM_ADD_COPY.nameLabel} input={nameField}>
                  <TextInput
                    ref={nameField}
                    accessibilityLabel={AVALON_TEAM_ADD_COPY.nameLabel}
                    value={name}
                    editable={!saving}
                    autoFocus
                    autoCapitalize="words"
                    autoCorrect={false}
                    returnKeyType="done"
                    maxLength={AVALON_TEAMMATE_NAME_MAX}
                    onChangeText={setName}
                    onSubmitEditing={() => void save()}
                    textAlignVertical="center"
                    placeholderTextColorClassName="accent-placeholder"
                    className="min-h-8 font-sans text-base text-foreground"
                  />
                </AvalonWorkFieldBox>
              </ListSection>
              {match === null ? null : <Notice message={match} />}
              {mayChooseSees ? (
                <AvalonFoldSection
                  title={AVALON_TEAM_COPY.canSee}
                  summary={GROUPS.seesDefault(sees)}
                >
                  {AVALON_PLACE_SWITCHES.map((entry, index) => (
                    <View
                      key={entry.place}
                      className={index === 0 ? undefined : "border-t border-border-subtle"}
                    >
                      <AvalonWorkToggleRow
                        label={entry.label}
                        description={entry.detail}
                        value={sees[entry.place]}
                        disabled={saving}
                        onValueChange={(on) => setSees((held) => ({ ...held, [entry.place]: on }))}
                      />
                    </View>
                  ))}
                  <Text textRole="footnote" className="px-4 py-3 text-foreground-muted">
                    {AVALON_TEAM_ADD_COPY.seesFooter}
                  </Text>
                </AvalonFoldSection>
              ) : null}
              <PersonalPlanAdvice {...target} />
            </>
          )}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

/** Advice only: adding a teammate works the same with or without it. */
function PersonalPlanAdvice({ environmentId, orgId }: AvalonTeamTarget) {
  const m = useMessages();
  const navigation = useNavigation();
  const defaults = useAtomValue(avalonClient.agentDefaults({ environmentId, input: { orgId } }));
  const providers = useEnvironmentServerConfig(environmentId)?.providers;
  const mayOpen = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  if (!avalonOnPersonalPlan(defaults, providers)) return null;
  return (
    <Notice
      message={m(AVALON_PERSONAL_PLAN_ADVICE)}
      {...(mayOpen
        ? {
            action: {
              label: m(AVALON_GUIDE_COPY.aiAccounts),
              onPress: () => navigation.navigate("SettingsProviderAccounts"),
            },
          }
        : {})}
    />
  );
}
