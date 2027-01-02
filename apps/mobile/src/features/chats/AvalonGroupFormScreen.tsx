import { useAtomValue } from "@effect/atom-react";
import { LegendList } from "@legendapp/list/react-native";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_GROUP_FORM,
  AVALON_GROUP_NAME_MAX,
  avalonGroupAddWords,
  avalonGroupAutoName,
  avalonGroupChoices,
  avalonGroupChoicesFound,
  avalonGroupProblem,
  type AvalonGroupChoice,
} from "@t3tools/client-runtime/avalon/avalonGroups";
import { AVALON_PEOPLE_CHAT } from "@t3tools/client-runtime/avalon/avalonPeopleChat";
import { AVALON_FORM_DISCARD } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AvalonChatId,
  AvalonOrgId,
  type AvalonChatMembersResult,
} from "@t3tools/contracts/avalonChat";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { part, plural, useGT, useLocale, useMessages } from "gt-react-native";
import { useRef, useState, type ComponentRef } from "react";
import {
  Keyboard,
  Platform,
  ScrollView,
  TextInput,
  type ScrollViewInstance,
  type TextInputInstance,
  View,
} from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Chip } from "../../components/ui/Chip";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListSection } from "../../components/ui/ListSection";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SearchField } from "../../components/ui/SearchField";
import { SelectionRow } from "../../components/ui/SelectionRow";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import { AvalonAvatar } from "./components/AvalonAvatar";
import { AvalonKeyboardRoom } from "./components/AvalonKeyboardRoom";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { AvalonScrollView, useAvalonBottomInset } from "./components/AvalonScrollView";
import { AvalonWorkFieldBox } from "./components/AvalonWorkPieces";
import { AvalonWorkToggleRow } from "./components/AvalonWorkToggleRow";
import { useAvalonPreventRemove } from "./avalonFormNavigation";
import { avalonClient } from "./state/avalonClient";
import { avalonOneAtATime } from "./state/avalonOneAtATime";
import { addToAvalonGroup, avalonGroupAddsProblem } from "./state/avalonGroupAdds";
import { useAvalonHostAt } from "./state/useAvalonHost";
import { useAvalonReinvited } from "./state/useAvalonWork";
import { useAvalonTextGrows } from "./components/avalonTextGrows";

export type AvalonGroupFormParams = {
  readonly environmentId: string;
  readonly orgId: string;
  /** The group to add to; unset makes a new one. */
  readonly chatId?: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);
const decodeChatId = Schema.decodeUnknownOption(AvalonChatId);

type MembersResult = AsyncResult.AsyncResult<AvalonChatMembersResult, unknown> | null;
const noMembersAtom: Atom.Atom<MembersResult> = Atom.make<MembersResult>(null);

/** Makes a group, or adds to one: a name, one search, and one list of teammates and agents. */
export function AvalonGroupFormScreen({ route }: StaticScreenProps<AvalonGroupFormParams>) {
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
          <AvalonScrollView
            className="flex-1"
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{ padding: 16 }}
          >
            <EmptyState
              variant="plain"
              title="This link doesn't name a group"
              detail="Open a group from your chats."
            />
          </AvalonScrollView>
        </ScreenContent>
      </View>
    );
  }
  return <GroupForm environmentId={environmentId} orgId={orgId} chatId={chatId} />;
}

function GroupForm(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly chatId: AvalonChatId | null;
}) {
  const nameField = useRef<ComponentRef<typeof TextInput>>(null);
  const searchField = useRef<TextInputInstance>(null);
  const navigation = useNavigation();
  const gt = useGT();
  const resolve = useMessages();
  const locale = useLocale();
  const bottomInset = useAvalonBottomInset();
  const { environmentId, orgId, chatId } = props;
  const creating = chatId === null;
  const host = useAvalonHostAt(environmentId);
  const me = new Set<string>(
    host._tag === "host" && host.probe._tag === "ready"
      ? host.probe.orgs.me.map((entry) => entry.personId)
      : [],
  );
  const leadsAtom = avalonClient.leads({ environmentId, input: { orgId } });
  const peopleAtom = avalonClient.people({ environmentId, input: { orgId } });
  // A new group has no members to leave out of the list.
  const membersAtom =
    chatId === null ? null : avalonClient.chatMembers({ environmentId, input: { chatId } });
  const leadsResult = useAtomValue(leadsAtom);
  const peopleResult = useAtomValue(peopleAtom);
  const membersResult = useAtomValue(membersAtom ?? noMembersAtom);
  const invited = useAvalonReinvited({ environmentId, orgId });
  const allowed = useAtomValue(
    (creating ? avalonClient.groupCreate : avalonClient.groupAddMember).permissionAtom(
      environmentId,
    ),
  );
  const create = useAtomCommand(avalonClient.groupCreate, { reportFailure: false });
  const add = useAtomCommand(avalonClient.groupAddMember, { reportFailure: false });

  const [name, setName] = useState("");
  // In the order picked: the first agent answers messages that name none.
  const [pickedKeys, setPickedKeys] = useState<ReadonlyArray<string>>([]);
  // Who this form has put in the group, left out of the list even when it can't be read again.
  const [addedKeys, setAddedKeys] = useState<ReadonlyArray<string>>([]);
  const [query, setQuery] = useState("");
  const [showEarlier, setShowEarlier] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const saved = useRef(false);
  const [once] = useState(avalonOneAtATime);

  const group = membersResult === null ? null : Option.getOrNull(AsyncResult.value(membersResult));
  const people = Option.getOrNull(AsyncResult.value(peopleResult));
  const reads: ReadonlyArray<{
    readonly result: AsyncResult.AsyncResult<unknown, unknown>;
    readonly again: () => void;
  }> = [
    { result: peopleResult, again: () => appAtomRegistry.refresh(peopleAtom) },
    { result: leadsResult, again: () => appAtomRegistry.refresh(leadsAtom) },
    ...(membersAtom === null || membersResult === null
      ? []
      : [{ result: membersResult, again: () => appAtomRegistry.refresh(membersAtom) }]),
  ];
  const failed = reads.map(({ result }) => result).find(AsyncResult.isFailure);
  const loading = reads.some(({ result }) => AsyncResult.isInitial(result));
  // Without the group nobody can be offered: they may be in it already, or not allowed in.
  const choices =
    !creating && group === null
      ? []
      : avalonGroupChoices(
          {
            leads: Option.getOrNull(AsyncResult.value(leadsResult)),
            people,
            invited,
            me,
            group,
          },
          resolve,
        ).filter((choice) => !addedKeys.includes(choice.key));
  const picked = pickedKeys.flatMap((key) => choices.find((choice) => choice.key === key) ?? []);
  const found = avalonGroupChoicesFound(choices, query);
  const maker = people?.people.find((person) => me.has(person.personId))?.displayName ?? null;
  const autoName = avalonGroupAutoName(picked, maker);
  const words = creating ? null : avalonGroupAddWords(group, resolve, showEarlier);
  const off = !allowed || saving;

  useAvalonPreventRemove(name.trim() !== "" || picked.length > 0 || saving, ({ data }) => {
    if (saved.current) {
      navigation.dispatch(data.action);
      return;
    }
    if (saving) return;
    Dialog.alert(
      AVALON_FORM_DISCARD.title,
      undefined,
      [
        { text: AVALON_FORM_DISCARD.keep, style: "cancel" },
        {
          text: AVALON_FORM_DISCARD.discard,
          style: "destructive",
          onPress: () => navigation.dispatch(data.action),
        },
      ],
      { cancelable: true },
    );
  });

  const toggle = (key: string) =>
    setPickedKeys((held) =>
      held.includes(key) ? held.filter((one) => one !== key) : [...held, key],
    );

  const save = () =>
    once(async () => {
      // Once saved, the form is on its way out.
      if (off || saved.current || picked.length === 0) return;
      setSaving(true);
      setProblem(null);
      if (chatId === null) {
        const principals = picked.map((choice) => choice.principal);
        const result = await create({
          environmentId,
          input: {
            orgId,
            title: name.trim() || autoName,
            agentIds: principals.flatMap((one) => (one._tag === "agent" ? [one.agentId] : [])),
            personIds: principals.flatMap((one) => (one._tag === "person" ? [one.personId] : [])),
          },
        });
        setSaving(false);
        if (!AsyncResult.isSuccess(result)) {
          setProblem(
            avalonGroupProblem(
              AsyncResult.isFailure(result) ? squashAtomCommandFailure(result) : null,
              "make this group",
            ),
          );
          return;
        }
        saved.current = true;
        navigation.goBack();
        navigation.navigate("AvalonChat", { environmentId, orgId, chatId: result.value.chatId });
        return;
      }
      const adds = await addToAvalonGroup(picked, ({ principal }) =>
        add({ environmentId, input: { chatId, principal, showEarlier } }),
      );
      if (adds.stopped !== null) {
        const joined = adds.joined.map((choice) => choice.key);
        setSaving(false);
        // Those already added stay added, so a second try adds only the rest.
        setAddedKeys((held) => [...held, ...joined]);
        setPickedKeys((held) => held.filter((key) => !joined.includes(key)));
        if (membersAtom !== null) appAtomRegistry.refresh(membersAtom);
        setProblem(avalonGroupAddsProblem(adds, gt, resolve, locale));
        return;
      }
      setSaving(false);
      saved.current = true;
      if (membersAtom !== null) appAtomRegistry.refresh(membersAtom);
      navigation.goBack();
    });

  const empty = choices.length === 0 && !loading;
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={words?.title ?? resolve(AVALON_GROUP_FORM.newGroup)}
        // The picked row scrolls away with the page; this stays beside Add.
        subtitle={
          picked.length === 0
            ? null
            : gt`${plural(
                { count: picked.length },
                {
                  one: part`${{ count: picked.length }} selected`,
                  other: part`${{ count: picked.length }} selected`,
                },
              )}`
        }
        onClose={() => navigation.goBack()}
        confirm={{
          label: resolve(creating ? AVALON_GROUP_FORM.create : AVALON_GROUP_FORM.add),
          onPress: () => void save(),
          loading: saving,
          disabled: off || picked.length === 0,
        }}
      />
      <ScreenContent surface="screen">
        <AvalonKeyboardRoom>
          <LegendList
            renderScrollComponent={NativeScrollView}
            className="flex-1"
            contentInsetAdjustmentBehavior="automatic"
            automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
            keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ padding: 16, paddingBottom: 32 + bottomInset }}
            data={found}
            keyExtractor={(choice) => choice.key}
            extraData={[pickedKeys, off]}
            estimatedItemSize={56}
            recycleItems
            ListHeaderComponent={
              <View className="gap-4 pb-4">
                {problem === null ? null : <ErrorBanner message={problem} />}
                {allowed ? null : (
                  <Text textRole="footnote" className="px-2 text-foreground-muted">
                    This phone isn't allowed to change groups.
                  </Text>
                )}
                {failed === undefined ? null : (
                  <AvalonLoadFailed
                    title={resolve(AVALON_GROUP_FORM.loadFailed)}
                    cause={failed}
                    retrying={failed.waiting}
                    onRetry={() => {
                      for (const { result, again } of reads)
                        if (AsyncResult.isFailure(result)) again();
                    }}
                  />
                )}
                {empty ? (
                  failed !== undefined ? null : (
                    <EmptyState
                      variant="plain"
                      title={words?.empty ?? AVALON_PEOPLE_CHAT.noOne}
                      detail={words === null ? AVALON_PEOPLE_CHAT.noOneDetail : ""}
                    />
                  )
                ) : (
                  <>
                    {creating ? (
                      <ListSection>
                        <AvalonWorkFieldBox
                          label={resolve(AVALON_GROUP_FORM.name)}
                          input={nameField}
                        >
                          <TextInput
                            ref={nameField}
                            accessibilityLabel={resolve(AVALON_GROUP_FORM.name)}
                            value={name}
                            placeholder={autoName || resolve(AVALON_GROUP_FORM.nameOptional)}
                            editable={!off}
                            autoCapitalize="sentences"
                            returnKeyType="done"
                            maxLength={AVALON_GROUP_NAME_MAX}
                            onChangeText={setName}
                            textAlignVertical="center"
                            placeholderTextColorClassName="accent-placeholder"
                            className="min-h-8 font-sans text-base text-foreground"
                          />
                        </AvalonWorkFieldBox>
                      </ListSection>
                    ) : (
                      <>
                        {group?.canShowEarlier === true ? (
                          <ListSection>
                            <AvalonWorkToggleRow
                              label={resolve(AVALON_GROUP_FORM.showEarlier)}
                              value={showEarlier}
                              disabled={off}
                              onValueChange={setShowEarlier}
                            />
                          </ListSection>
                        ) : null}
                        <Text textRole="footnote" className="px-2 text-foreground-muted">
                          {words?.line}
                        </Text>
                      </>
                    )}
                    <View className="flex-row">
                      <SearchField
                        autoFocus={false}
                        inputRef={searchField}
                        accessibilityLabel={resolve(AVALON_GROUP_FORM.search)}
                        clearAccessibilityLabel={gt`Clear search`}
                        placeholder={resolve(AVALON_GROUP_FORM.search)}
                        value={query}
                        onSubmit={Keyboard.dismiss}
                        onChangeText={setQuery}
                      />
                    </View>
                    <PickedRow picked={picked} disabled={off} onRemove={toggle} />
                  </>
                )}
              </View>
            }
            ListEmptyComponent={
              loading ? (
                <View
                  className="items-center py-8"
                  accessible
                  accessibilityRole="progressbar"
                  accessibilityLabel={resolve(AVALON_GROUP_FORM.loading)}
                >
                  <AppActivityIndicator />
                </View>
              ) : empty ? null : (
                <Text className="px-2 text-center text-foreground-muted">
                  {resolve(AVALON_PEOPLE_CHAT.noMatch)}
                </Text>
              )
            }
            renderItem={({ item: choice, index }) => (
              <SelectionRow
                role="checkbox"
                title={choice.name}
                {...(choice.line === null ? {} : { subtitle: choice.line })}
                leading={<AvalonAvatar avatar={choice.avatar} size="small" />}
                selected={pickedKeys.includes(choice.key)}
                disabled={off || choice.waiting}
                isFirst={index === 0}
                isLast={index === found.length - 1}
                onPress={() => toggle(choice.key)}
              />
            )}
          />
        </AvalonKeyboardRoom>
      </ScreenContent>
    </View>
  );
}

/** Who is picked, on one line that scrolls sideways and follows the newest; a press takes one off. */
function PickedRow(props: {
  readonly picked: ReadonlyArray<AvalonGroupChoice>;
  readonly disabled: boolean;
  readonly onRemove: (key: string) => void;
}) {
  const grows = useAvalonTextGrows();
  const gt = useGT();
  const resolve = useMessages();
  const row = useRef<ScrollViewInstance>(null);
  const width = useRef(0);
  if (props.picked.length === 0) return null;
  return (
    <View accessibilityLabel={resolve(AVALON_GROUP_FORM.picked)}>
      <ScrollView
        ref={row}
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        className="-mx-4"
        contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}
        onContentSizeChange={(next) => {
          if (next > width.current) row.current?.scrollToEnd({ animated: true });
          width.current = next;
        }}
      >
        {props.picked.map((choice) => (
          <Chip
            key={choice.key}
            whole={grows}
            label={choice.name}
            leading={<AvalonAvatar avatar={choice.avatar} size="mini" />}
            trailingIcon="xmark"
            accessibilityLabel={gt`Remove ${{ name: choice.name }}`}
            disabled={props.disabled}
            onPress={() => props.onRemove(choice.key)}
          />
        ))}
      </ScrollView>
    </View>
  );
}
