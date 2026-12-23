import { useGT, useMessages } from "gt-react-native";
import { useKinPreventRemove } from "./kinFormNavigation";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  EnvironmentId,
  KinChatId,
  KinOrgId,
  type KinAgentId,
  type KinChatMembersResult,
  type KinPersonId,
  type KinPrincipal,
} from "@t3tools/contracts";
import {
  KIN_GROUP_NAME_MAX,
  KIN_GROUP_PEOPLE_NOTE,
  KIN_GROUP_PICKER_PAGE_SIZE,
  kinGroupAgentChoices,
  kinGroupFilterItems,
  kinGroupNameCheck,
  kinGroupProblem,
  kinGroupPromoteCoordinator,
  KIN_GROUP_FORM,
} from "@t3tools/client-runtime/kin/kinGroups";
import { kinDomainLabel } from "@t3tools/client-runtime/kin/kinLeadPresentation";
import { kinAgentAvatar } from "@t3tools/client-runtime/kin/kinScreenState";
import {
  kinNamesakeHandle,
  kinPickLine,
  kinPickablePeople,
} from "@t3tools/client-runtime/kin/kinTeam";
import { KIN_WORK_ASSIGN } from "@t3tools/client-runtime/kin/kinWork";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom } from "effect/reactivity";
import { useRef, useState, type ComponentRef } from "react";
import { Keyboard, Pressable, TextInput, type TextInputInstance, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListSection } from "../../components/ui/ListSection";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SearchField } from "../../components/ui/SearchField";
import { KinScrollView } from "./components/KinScrollView";
import { SelectionRow } from "../../components/ui/SelectionRow";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import { KinAvatar } from "./components/KinAvatar";
import { kinClient } from "./state/kinClient";
import { useKinHostAt } from "./state/useKinHost";
import { KinWorkFieldBox } from "./components/KinWorkPieces";
import { useKinReinvited } from "./state/useKinWork";

export type KinGroupFormParams = {
  readonly environmentId: string;
  readonly orgId: string;
  /** The group to add to; unset makes a new one. */
  readonly chatId?: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(KinOrgId);
const decodeChatId = Schema.decodeUnknownOption(KinChatId);

type MembersResult = AsyncResult.AsyncResult<KinChatMembersResult, unknown> | null;
const noMembersAtom: Atom.Atom<MembersResult> = Atom.make<MembersResult>(null);

type GroupStep = 0 | 1 | 2;

/** Makes a group in a 3-step flow (name, people, agents), or adds members to an existing group. */
export function KinGroupFormScreen({ route }: StaticScreenProps<KinGroupFormParams>) {
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  const chatId =
    route.params.chatId === undefined ? null : Option.getOrNull(decodeChatId(route.params.chatId));
  if (environmentId === null || orgId === null || (route.params.chatId !== undefined && !chatId)) {
    return (
      <View collapsable={false} className="flex-1 bg-screen">
        <AppBar title="Group" onClose={() => navigation.goBack()} />
        <ScreenContent surface="screen">
          <KinScrollView
            className="flex-1"
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{ padding: 16 }}
          >
            <EmptyState
              variant="plain"
              title="This link doesn't name a group"
              detail="Open a group from your chats."
            />
          </KinScrollView>
        </ScreenContent>
      </View>
    );
  }
  return <GroupForm environmentId={environmentId} orgId={orgId} chatId={chatId} />;
}

function GroupForm(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly chatId: KinChatId | null;
}) {
  const nameField = useRef<ComponentRef<typeof TextInput>>(null);
  const peopleSearchRef = useRef<TextInputInstance>(null);
  const agentsSearchRef = useRef<TextInputInstance>(null);
  const navigation = useNavigation();
  const gt = useGT();
  const { environmentId, orgId, chatId } = props;
  const creating = chatId === null;
  const resolve = useMessages();
  const host = useKinHostAt(environmentId);
  const me = new Set(
    host._tag === "host" && host.probe._tag === "ready"
      ? host.probe.orgs.me.map((entry) => entry.personId as string)
      : [],
  );
  const leadsResult = useAtomValue(kinClient.leads({ environmentId, input: { orgId } }));
  const peopleResult = useAtomValue(kinClient.people({ environmentId, input: { orgId } }));
  const invited = useKinReinvited({ environmentId, orgId });
  // A new group has no members to leave out of the lists.
  const membersAtom =
    chatId === null ? null : kinClient.chatMembers({ environmentId, input: { chatId } });
  const membersResult = useAtomValue(membersAtom ?? noMembersAtom);
  const allowed = useAtomValue(
    (creating ? kinClient.groupCreate : kinClient.groupAddMember).permissionAtom(environmentId),
  );
  const create = useAtomCommand(kinClient.groupCreate, { reportFailure: false });
  const add = useAtomCommand(kinClient.groupAddMember, { reportFailure: false });

  const [step, setStep] = useState<GroupStep>(0);
  const [name, setName] = useState("");
  // In the order picked: index 0 is the group coordinator when agents are selected.
  const [agentIds, setAgentIds] = useState<ReadonlyArray<KinAgentId>>([]);
  const [personIds, setPersonIds] = useState<ReadonlyArray<KinPersonId>>([]);
  const [peopleQuery, setPeopleQuery] = useState("");
  const [agentsQuery, setAgentsQuery] = useState("");
  const [peopleLimit, setPeopleLimit] = useState(KIN_GROUP_PICKER_PAGE_SIZE);
  const [agentsLimit, setAgentsLimit] = useState(KIN_GROUP_PICKER_PAGE_SIZE);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<{
    readonly field: "name" | null;
    readonly text: string;
  } | null>(null);
  const saved = useRef(false);

  const dirty = name.trim() !== "" || agentIds.length > 0 || personIds.length > 0;
  useKinPreventRemove(dirty || saving, ({ data }) => {
    if (saved.current) {
      navigation.dispatch(data.action);
      return;
    }
    if (saving) return;
    Dialog.alert(
      creating ? "Discard this group?" : "Discard your picks?",
      undefined,
      [
        { text: "Keep editing", style: "cancel" },
        { text: "Discard", style: "destructive", onPress: () => navigation.dispatch(data.action) },
      ],
      { cancelable: true },
    );
  });

  const inGroup = new Set(
    membersResult !== null && AsyncResult.isSuccess(membersResult)
      ? membersResult.value.members.flatMap((member) =>
          member.leftAt !== null
            ? []
            : [
                member.principal._tag === "agent"
                  ? member.principal.agentId
                  : member.principal.personId,
              ],
        )
      : [],
  );
  const invoiceReaders =
    membersResult !== null && AsyncResult.isSuccess(membersResult)
      ? membersResult.value.invoiceReaders
      : undefined;
  const leads =
    invoiceReaders === undefined && AsyncResult.isSuccess(leadsResult)
      ? kinGroupAgentChoices(leadsResult.value).filter((lead) => !inGroup.has(lead.agentId))
      : [];
  const people = AsyncResult.isSuccess(peopleResult)
    ? kinPickablePeople(
        peopleResult.value.people.filter(
          (person) =>
            !me.has(person.personId) &&
            !inGroup.has(person.personId) &&
            (invoiceReaders === undefined || invoiceReaders.includes(person.personId)),
        ),
        peopleResult.value.joined,
        invited,
        peopleResult.value.apart,
      )
    : [];
  const loading =
    AsyncResult.isInitial(leadsResult) ||
    AsyncResult.isInitial(peopleResult) ||
    (membersResult !== null && AsyncResult.isInitial(membersResult));
  const picked = agentIds.length + personIds.length;
  const filteredPeople = kinGroupFilterItems(people, peopleQuery, ({ person }) => [
    person.displayName,
    person.handle,
  ]);
  const filteredLeads = kinGroupFilterItems(leads, agentsQuery, (lead) => [
    lead.name,
    lead.domain === null ? null : kinDomainLabel(lead.domain),
  ]);
  const shownPeople = filteredPeople.slice(0, peopleLimit);
  const shownLeads = filteredLeads.slice(0, agentsLimit);

  const toggle = <A,>(list: ReadonlyArray<A>, id: A) =>
    list.includes(id) ? list.filter((held) => held !== id) : [...list, id];

  const fail = (result: unknown, doing: string) =>
    setProblem({
      field: null,
      text: kinGroupProblem(
        AsyncResult.isAsyncResult(result) && AsyncResult.isFailure(result)
          ? squashAtomCommandFailure(result)
          : null,
        doing,
      ),
    });

  const advanceStep = () => {
    setProblem(null);
    if (step === 0) {
      const checked = kinGroupNameCheck(name);
      if (!checked.ok) {
        setProblem({ field: "name", text: checked.problem });
        return;
      }
      setStep(1);
      return;
    }
    if (step === 1) {
      setStep(2);
    }
  };

  const save = async () => {
    if (saving) return;
    if (chatId === null) {
      const checked = kinGroupNameCheck(name);
      if (!checked.ok) {
        setStep(0);
        setProblem({ field: "name", text: checked.problem });
        return;
      }
      setSaving(true);
      const result = await create({
        environmentId,
        input: { orgId, title: checked.title, agentIds, personIds },
      });
      setSaving(false);
      if (!AsyncResult.isSuccess(result)) {
        fail(result, "make this group");
        return;
      }
      saved.current = true;
      navigation.goBack();
      navigation.navigate("KinChat", { environmentId, orgId, chatId: result.value.chatId });
      return;
    }
    const principals: ReadonlyArray<KinPrincipal> = [
      ...agentIds.map((agentId) => ({ _tag: "agent" as const, agentId })),
      ...personIds.map((personId) => ({ _tag: "person" as const, personId })),
    ];
    setSaving(true);
    for (const principal of principals) {
      const result = await add({ environmentId, input: { chatId, principal } });
      if (AsyncResult.isSuccess(result)) continue;
      setSaving(false);
      // Those already added stay added; the list drops them so a second try adds only the rest.
      if (membersAtom !== null) appAtomRegistry.refresh(membersAtom);
      fail(result, "add to this group");
      return;
    }
    setSaving(false);
    saved.current = true;
    if (membersAtom !== null) appAtomRegistry.refresh(membersAtom);
    navigation.goBack();
  };

  const renderPeoplePicker = () => (
    <View className="gap-3">
      {people.length > 0 ? (
        <View className="flex-row">
          <SearchField
            autoFocus={false}
            inputRef={peopleSearchRef}
            accessibilityLabel={resolve(KIN_GROUP_FORM.searchPeople)}
            clearAccessibilityLabel={gt`Clear search`}
            placeholder={resolve(KIN_GROUP_FORM.searchPeople)}
            value={peopleQuery}
            onSubmit={Keyboard.dismiss}
            onChangeText={(value) => {
              setPeopleQuery(value);
              setPeopleLimit(KIN_GROUP_PICKER_PAGE_SIZE);
            }}
          />
        </View>
      ) : null}
      {personIds.length > 0 ? (
        <Text textRole="footnote" className="px-2 font-t3-medium text-foreground-muted">
          {resolve(KIN_GROUP_FORM.selectedCount(personIds.length))}
        </Text>
      ) : null}
      {shownPeople.length === 0 ? (
        <EmptyState
          variant="plain"
          title={
            peopleQuery.trim() !== ""
              ? resolve(KIN_GROUP_FORM.noMatchingPeople)
              : creating
                ? resolve(KIN_GROUP_FORM.noTeammatesYet)
                : invoiceReaders === undefined
                  ? resolve(KIN_GROUP_FORM.everyoneHere)
                  : resolve(KIN_GROUP_FORM.invoiceFull)
          }
          detail={
            peopleQuery.trim() !== ""
              ? resolve(KIN_GROUP_FORM.tryDifferentName)
              : creating
                ? resolve(KIN_GROUP_FORM.noTeammatesYetDetail)
                : invoiceReaders === undefined
                  ? KIN_GROUP_FORM.allAdded
                  : resolve(KIN_GROUP_FORM.invoiceInvite)
          }
        />
      ) : (
        <ListSection
          title={creating ? undefined : "People"}
          footer={
            invoiceReaders === undefined
              ? `Someone added later sees only what is said after they join, not earlier messages. ${KIN_GROUP_PEOPLE_NOTE}`
              : resolve(KIN_GROUP_FORM.invoiceInvite)
          }
        >
          {shownPeople.map(({ person, invited: waiting }, index) => {
            const line = kinPickLine(
              kinNamesakeHandle(
                people.map((entry) => entry.person),
                person,
              ),
              waiting ? KIN_WORK_ASSIGN.invited : null,
            );
            return (
              <SelectionRow
                key={person.personId}
                role="checkbox"
                title={person.displayName}
                {...(line === null ? {} : { subtitle: line })}
                leading={
                  <KinAvatar
                    avatar={{ kind: "person", seed: `person:${person.personId}` }}
                    size="small"
                  />
                }
                selected={personIds.includes(person.personId)}
                disabled={!allowed || saving || waiting}
                isLast={index === shownPeople.length - 1}
                onPress={() => setPersonIds((held) => toggle(held, person.personId))}
              />
            );
          })}
        </ListSection>
      )}
      {filteredPeople.length > shownPeople.length ? (
        <Button
          tone="secondary"
          fullWidth
          label={resolve(KIN_GROUP_FORM.showMore(filteredPeople.length - shownPeople.length))}
          onPress={() => setPeopleLimit((held) => held + KIN_GROUP_PICKER_PAGE_SIZE)}
        />
      ) : null}
    </View>
  );

  const renderAgentsPicker = () => (
    <View className="gap-3">
      {leads.length > 0 ? (
        <View className="flex-row">
          <SearchField
            autoFocus={false}
            inputRef={agentsSearchRef}
            accessibilityLabel={resolve(KIN_GROUP_FORM.searchAgents)}
            clearAccessibilityLabel={gt`Clear search`}
            placeholder={resolve(KIN_GROUP_FORM.searchAgents)}
            value={agentsQuery}
            onSubmit={Keyboard.dismiss}
            onChangeText={(value) => {
              setAgentsQuery(value);
              setAgentsLimit(KIN_GROUP_PICKER_PAGE_SIZE);
            }}
          />
        </View>
      ) : null}
      {agentIds.length > 0 ? (
        <Text textRole="footnote" className="px-2 font-t3-medium text-foreground-muted">
          {resolve(KIN_GROUP_FORM.selectedCount(agentIds.length))}
        </Text>
      ) : null}
      {shownLeads.length === 0 ? (
        <EmptyState
          variant="plain"
          title={
            agentsQuery.trim() !== ""
              ? resolve(KIN_GROUP_FORM.noMatchingAgents)
              : resolve(KIN_GROUP_FORM.noAgentsYet)
          }
          detail={
            agentsQuery.trim() !== ""
              ? resolve(KIN_GROUP_FORM.tryDifferentName)
              : resolve(KIN_GROUP_FORM.noAgentsYetDetail)
          }
        />
      ) : (
        <ListSection title={creating ? undefined : "Agents"}>
          {shownLeads.map((lead, index) => {
            const selected = agentIds.includes(lead.agentId);
            const isCoordinator = creating && agentIds.length > 1 && agentIds[0] === lead.agentId;
            const canPromote = creating && agentIds.length > 1 && selected && !isCoordinator;
            const subtitle = lead.domain === null ? undefined : kinDomainLabel(lead.domain);
            return (
              <View key={lead.agentId}>
                <SelectionRow
                  role="checkbox"
                  title={lead.name}
                  subtitle={subtitle}
                  leading={<KinAvatar avatar={kinAgentAvatar(lead.agentId)} size="small" />}
                  selected={selected}
                  disabled={!allowed || saving}
                  isLast={index === shownLeads.length - 1 && !isCoordinator && !canPromote}
                  onPress={() => setAgentIds((held) => toggle(held, lead.agentId))}
                />
                {isCoordinator ? (
                  <View className="flex-row items-center bg-grouped-card px-4 pb-2.5 pl-14">
                    <Chip size="small" selected label={resolve(KIN_GROUP_FORM.coordinator)} />
                  </View>
                ) : canPromote ? (
                  <View className="flex-row items-center bg-grouped-card px-4 pb-2.5 pl-14">
                    <Pressable
                      accessibilityRole="button"
                      disabled={!allowed || saving}
                      onPress={() =>
                        setAgentIds((held) => kinGroupPromoteCoordinator(held, lead.agentId))
                      }
                      className="rounded-full bg-subtle px-2.5 py-1 active:opacity-70"
                    >
                      <Text textRole="caption" className="font-t3-medium text-foreground-muted">
                        {resolve(KIN_GROUP_FORM.makeCoordinator)}
                      </Text>
                    </Pressable>
                  </View>
                ) : null}
              </View>
            );
          })}
        </ListSection>
      )}
      {filteredLeads.length > shownLeads.length ? (
        <Button
          tone="secondary"
          fullWidth
          label={resolve(KIN_GROUP_FORM.showMore(filteredLeads.length - shownLeads.length))}
          onPress={() => setAgentsLimit((held) => held + KIN_GROUP_PICKER_PAGE_SIZE)}
        />
      ) : null}
    </View>
  );

  const stepTitle =
    step === 0
      ? KIN_GROUP_FORM.newGroup
      : step === 1
        ? resolve(KIN_GROUP_FORM.stepPeopleTitle)
        : resolve(KIN_GROUP_FORM.stepAgentsTitle);

  const stepConfirm =
    step < 2
      ? {
          label: resolve(KIN_GROUP_FORM.next),
          onPress: advanceStep,
          disabled: !allowed || saving || (step === 0 && !kinGroupNameCheck(name).ok),
        }
      : {
          label: resolve(KIN_GROUP_FORM.create),
          onPress: () => void save(),
          loading: saving,
          disabled: !allowed || saving,
        };

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={
          creating
            ? stepTitle
            : invoiceReaders === undefined
              ? KIN_GROUP_FORM.addTo
              : resolve(KIN_GROUP_FORM.inviteReaders)
        }
        subtitle={creating ? resolve(KIN_GROUP_FORM.stepOf(step + 1, 3)) : undefined}
        {...(creating && step > 0
          ? { onBack: () => setStep((step - 1) as GroupStep) }
          : { onClose: () => navigation.goBack() })}
        confirm={
          creating
            ? stepConfirm
            : {
                label: "Add",
                onPress: () => void save(),
                loading: saving,
                disabled: !allowed || saving || picked === 0,
              }
        }
      />
      <ScreenContent surface="screen">
        <KinScrollView
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 16 }}
        >
          {problem?.field === null ? <ErrorBanner message={problem.text} /> : null}
          {allowed ? null : (
            <Text textRole="footnote" className="px-2 text-foreground-muted">
              This phone isn't allowed to change groups on this server.
            </Text>
          )}
          {creating ? (
            step === 0 ? (
              <View className="gap-3">
                <Text textRole="footnote" className="px-2 text-foreground-muted">
                  {resolve(KIN_GROUP_FORM.stepNameHint)}
                </Text>
                <ListSection>
                  <KinWorkFieldBox label={"Name"} input={nameField}>
                    <TextInput
                      ref={nameField}
                      accessibilityLabel={resolve(KIN_GROUP_FORM.groupNameLabel)}
                      value={name}
                      editable={allowed && !saving}
                      autoFocus
                      autoCapitalize="sentences"
                      returnKeyType="next"
                      maxLength={KIN_GROUP_NAME_MAX}
                      onChangeText={(text) => {
                        setName(text);
                        setProblem(null);
                      }}
                      onSubmitEditing={advanceStep}
                      textAlignVertical="center"
                      placeholderTextColorClassName="accent-placeholder"
                      className="min-h-8 font-sans text-base text-foreground"
                    />
                  </KinWorkFieldBox>
                </ListSection>
                {problem?.field === "name" ? (
                  <Text
                    textRole="footnote"
                    accessibilityLiveRegion="polite"
                    className="px-4 text-danger-foreground"
                  >
                    {problem.text}
                  </Text>
                ) : null}
              </View>
            ) : loading ? (
              <View
                className="items-center py-8"
                accessible
                accessibilityRole="progressbar"
                accessibilityLabel={KIN_GROUP_FORM.loading}
              >
                <AppActivityIndicator />
              </View>
            ) : step === 1 ? (
              <View className="gap-3">
                <Text textRole="footnote" className="px-2 text-foreground-muted">
                  {resolve(KIN_GROUP_FORM.stepPeopleHint)}
                </Text>
                {renderPeoplePicker()}
              </View>
            ) : (
              <View className="gap-3">
                <Text textRole="footnote" className="px-2 text-foreground-muted">
                  {resolve(KIN_GROUP_FORM.stepAgentsHint)}
                </Text>
                {renderAgentsPicker()}
              </View>
            )
          ) : loading ? (
            <View
              className="items-center py-8"
              accessible
              accessibilityRole="progressbar"
              accessibilityLabel={KIN_GROUP_FORM.loading}
            >
              <AppActivityIndicator />
            </View>
          ) : leads.length === 0 && people.length === 0 ? (
            <EmptyState
              variant="plain"
              title={resolve(KIN_GROUP_FORM.everyoneHere)}
              detail={
                invoiceReaders === undefined
                  ? KIN_GROUP_FORM.allAdded
                  : resolve(KIN_GROUP_FORM.invoiceFull)
              }
            />
          ) : (
            <>
              {people.length === 0 ? null : renderPeoplePicker()}
              {leads.length === 0 ? null : renderAgentsPicker()}
            </>
          )}
        </KinScrollView>
      </ScreenContent>
    </View>
  );
}
