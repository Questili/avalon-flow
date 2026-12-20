import { useKinPreventRemove } from "./kinFormNavigation";
import { useAtomValue } from "@effect/atom-react";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { KIN_PEOPLE_CHAT } from "@t3tools/client-runtime/kin/kinPeopleChat";
import { useOpenKinPeopleChat } from "./KinPeoplePickScreen";
import { KinTimeZonePicker } from "./components/KinTimeZonePicker";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { kinFeedViewer } from "@t3tools/client-runtime/kin/kinChatFeed";
import {
  KIN_DAY_LABELS,
  KIN_GITHUB_LOGIN,
  kinGithubLoginInput,
  kinGithubLoginFailure,
  KIN_PROFILE_COPY,
  KIN_PROFILE_NAME_MAX,
  KIN_PROFILE_SKILLS_MAX,
  KIN_PROFILE_TALK_MAX,
  kinHoursLine,
  kinMayEditProfile,
  kinProfileOffersMessage,
  kinProfileShowsTasks,
  kinPersonSeed,
  kinProfileChanges,
  kinProfileDraft,
  kinQuietLine,
  kinQuietSource,
  type KinProfileDraft,
  type KinProfileHolding,
} from "@t3tools/client-runtime/kin/kinProfiles";
import {
  EnvironmentId,
  KinOrgId,
  KinPersonId,
  type KinPeopleUpdateProfileInput,
  type KinPersonProfile,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom } from "effect/reactivity";
import { useRef, useState, type ComponentProps, type ComponentRef, type ReactNode } from "react";
import { TextInput, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { RowPressable } from "../../components/ui/RowPressable";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { KinScrollView } from "./components/KinScrollView";
import { useAtomCommand } from "../../state/use-atom-command";
import { KinAvatar } from "./components/KinAvatar";
import { kinClient } from "./state/kinClient";
import { pickKinPicture } from "./state/kinPicture";
import { useKinHostAt } from "./state/useKinHost";
import { useKinProfiles } from "./state/useKinProfiles";
import { useKinWorkZone, type KinWorkTarget } from "./state/useKinWork";
import { KinAwayCompactRow } from "./components/KinAway";
import { KinPersonTasks } from "./components/KinPersonTasks";
import { KinPageFold } from "./components/KinPageFold";
import { KinTasksKeysSection } from "./components/KinTasksKeysSection";
import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import { kinZoneLabel } from "@t3tools/client-runtime/kin/kinTimeZone";
import { KinFoldSection, KinWorkFieldBox } from "./components/KinWorkPieces";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";

export type KinProfileParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly personId: string;
  /** Opened from their teammate page, which already lists their tasks. */
  readonly over?: "teammate";
  readonly section?: "quietHours";
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(KinOrgId);
const decodePersonId = Schema.decodeUnknownOption(KinPersonId);

function useTarget(params: KinProfileParams) {
  const environmentId = Option.getOrNull(decodeEnvironmentId(params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(params.orgId));
  const personId = Option.getOrNull(decodePersonId(params.personId));
  const { held, failed } = useKinProfiles(environmentId, orgId);
  const allowed = useAtomValue(kinClient.profileUpdate.permissionAtom(environmentId));
  const host = useKinHostAt(environmentId ?? EnvironmentId.make("none"));
  const viewer = kinFeedViewer(
    host._tag === "host" && host.probe._tag === "ready" ? host.probe.orgs : null,
    orgId,
  ).personId;
  const profile = held?.profiles.find((entry) => entry.personId === personId) ?? null;
  return {
    environmentId,
    orgId,
    profile,
    failed,
    loading: held === null && !failed,
    mine: viewer !== null && viewer === personId,
    mayEdit:
      allowed &&
      personId !== null &&
      kinMayEditProfile({
        viewerPersonId: viewer,
        ownerPersonId: held?.ownerPersonId ?? null,
        personId,
        canEdit: profile?.canEdit,
      }),
    runsWorkspace: held !== null && held.ownerPersonId === personId,
    holding: {
      companyQuiet: held?.quietHours,
      isOwner: held !== null && held.ownerPersonId === personId,
    } satisfies KinProfileHolding,
  };
}

const noGithubAtom = Atom.make(AsyncResult.initial<never, never>());

function Frame(props: {
  readonly title: string;
  readonly onBack?: () => void;
  readonly onClose?: () => void;
  readonly actions?: ComponentProps<typeof AppBar>["actions"];
  readonly confirm?: ComponentProps<typeof AppBar>["confirm"];
  readonly children: ReactNode;
}) {
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={props.title}
        {...(props.onBack === undefined ? {} : { onBack: props.onBack })}
        {...(props.onClose === undefined ? {} : { onClose: props.onClose })}
        actions={props.actions}
        confirm={props.confirm}
      />
      <ScreenContent surface="screen">
        <KinScrollView
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
          {props.children}
        </KinScrollView>
      </ScreenContent>
    </View>
  );
}

function Missing(props: { readonly loading: boolean; readonly failed: boolean }) {
  return props.loading ? (
    <View className="items-center py-6">
      <AppActivityIndicator />
    </View>
  ) : (
    <EmptyState
      variant="plain"
      title={props.failed ? KIN_PROFILE_COPY.loadFailed : "This person isn't here"}
      detail="Close this and open them again from the Team list or a chat."
    />
  );
}

/** A teammate's profile opens your chat with them, made the first time. */
function KinMessageButton(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly personId: KinPersonId;
}) {
  const open = useOpenKinPeopleChat();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <View className="items-center gap-2">
      <Button
        tone="primary"
        icon="bubble.left"
        label={KIN_PEOPLE_CHAT.message}
        disabled={busy}
        onPress={async () => {
          setBusy(true);
          setProblem(null);
          setProblem(await open(props));
          setBusy(false);
        }}
      />
      {problem === null ? null : <ErrorBanner message={problem} />}
    </View>
  );
}

/** Someone's profile: their face, roles, skills and hours. Theirs, or the owner's, to edit. */
export function KinProfileScreen({ route }: StaticScreenProps<KinProfileParams>) {
  const navigation = useNavigation();
  const target = useTarget(route.params);
  const { profile } = target;
  const back = () => navigation.goBack();
  const title = target.mine ? KIN_PROFILE_COPY.mine : KIN_PROFILE_COPY.title;
  const checkGithub =
    target.mine &&
    target.environmentId !== null &&
    target.orgId !== null &&
    profile?.githubLogin === null;
  const githubStatus = Option.getOrNull(
    AsyncResult.value(
      useAtomValue(
        checkGithub
          ? kinClient.github({
              environmentId: target.environmentId!,
              input: { orgId: target.orgId! },
            })
          : noGithubAtom,
      ),
    ),
  );
  const showGithub =
    target.mine &&
    profile !== null &&
    ((typeof profile.githubLogin === "string" && profile.githubLogin !== "") ||
      (profile.githubLogin === null &&
        githubStatus !== null &&
        (githubStatus.account !== null || githubStatus.agents?.as === "app")));

  if (profile === null || target.environmentId === null || target.orgId === null)
    return (
      <Frame title={title} onBack={back}>
        <Missing loading={target.loading} failed={target.failed} />
      </Frame>
    );
  const editActions = target.mayEdit
    ? [
        {
          accessibilityLabel: KIN_PROFILE_COPY.edit,
          icon: "pencil" as const,
          onPress: () => navigation.navigate("KinProfileEdit", route.params),
        },
      ]
    : undefined;
  return (
    <Frame title={title} onBack={back} actions={editActions}>
      <View className="items-center gap-3 pt-2">
        <KinAvatar
          avatar={{ kind: "person", seed: kinPersonSeed(profile.personId) }}
          size="profile"
        />
        <View className="items-center gap-1">
          <Text textRole="title" className="text-center font-t3-bold text-foreground">
            {profile.displayName}
          </Text>
          {target.runsWorkspace ? (
            <Text textRole="footnote" className="text-center text-foreground-muted">
              {KIN_PROFILE_COPY.runsWorkspace}
            </Text>
          ) : null}
        </View>
        {profile.roleTags.length === 0 ? null : (
          <View className="flex-row flex-wrap justify-center gap-1.5">
            {profile.roleTags.map((tag) => (
              <Chip key={tag} label={tag} size="small" />
            ))}
          </View>
        )}
        {!kinProfileOffersMessage({ mine: target.mine, profile }) ? null : (
          <KinMessageButton
            environmentId={target.environmentId}
            orgId={target.orgId}
            personId={profile.personId}
          />
        )}
      </View>
      <AvailabilitySection
        environmentId={target.environmentId}
        orgId={target.orgId}
        profile={profile}
        mine={target.mine}
        mayEdit={target.mayEdit}
        holding={target.holding}
      />
      {!showGithub ? null : (
        <KinPageFold
          title={KIN_GITHUB_LOGIN.label}
          summary={profile.githubLogin ?? KIN_GITHUB_LOGIN.none}
        >
          <KinGithubUsername
            environmentId={target.environmentId}
            orgId={target.orgId}
            profile={profile}
            mayEdit={target.mayEdit}
          />
        </KinPageFold>
      )}
      {target.mine || target.mayEdit ? (
        <KinTasksKeysSection
          environmentId={target.environmentId}
          orgId={target.orgId}
          personId={profile.personId}
          holder={target.mine ? null : profile.displayName}
        />
      ) : null}
      {target.mine ? (
        <>
          {profile.skills === "" && !profile.talkStyle ? null : (
            <KinPageFold title={KIN_PROFILE_COPY.aboutYou} summary={null}>
              <AboutSections profile={profile} />
            </KinPageFold>
          )}
          <KinPageFold title={KIN_PROFILE_COPY.yourTasks} summary={null}>
            <KinPersonTasks
              environmentId={target.environmentId}
              orgId={target.orgId}
              personId={profile.personId}
            />
          </KinPageFold>
        </>
      ) : (
        <>
          {profile.skills === "" && !profile.talkStyle ? null : (
            <KinPageFold title={KIN_PROFILE_COPY.moreAboutThem} summary={null}>
              <AboutSections profile={profile} />
            </KinPageFold>
          )}
          {kinProfileShowsTasks({
            mine: target.mine,
            overTheirTasks: route.params.over === "teammate",
          }) ? (
            <KinPersonTasks
              environmentId={target.environmentId}
              orgId={target.orgId}
              personId={profile.personId}
            />
          ) : null}
        </>
      )}
    </Frame>
  );
}

function KinGithubUsername(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly profile: KinPersonProfile;
  readonly mayEdit: boolean;
}) {
  const gt = useGT();
  const cancel = gt`Cancel`;
  const allowed = useAtomValue(kinClient.personSetGithubLogin.permissionAtom(props.environmentId));
  const setLogin = useAtomCommand(kinClient.personSetGithubLogin, { reportFailure: false });
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const copy = KIN_GITHUB_LOGIN;
  const login = props.profile.githubLogin ?? null;
  const canEdit = allowed && props.mayEdit;
  const editing = canEdit && draft !== null;
  const save = async (typed: string) => {
    const checked = kinGithubLoginInput(typed);
    if (!checked.ok) return setProblem(checked.problem);
    setBusy(true);
    setProblem(null);
    const outcome = await setLogin({
      environmentId: props.environmentId,
      input: { orgId: props.orgId, personId: props.profile.personId, githubLogin: checked.login },
    });
    setBusy(false);
    if (AsyncResult.isSuccess(outcome)) setDraft(null);
    else setProblem(kinGithubLoginFailure(squashAtomCommandFailure(outcome)));
  };
  return (
    <ListSection
      title={login === null && canEdit && !editing ? undefined : copy.label}
      footer={
        props.profile.githubLoginPending === true
          ? copy.waiting
          : editing
            ? copy.mineHint
            : undefined
      }
    >
      {editing ? (
        <View className="gap-2.5 px-4 py-3">
          <TextInput
            accessibilityLabel={copy.label}
            autoCapitalize="none"
            autoCorrect={false}
            autoFocus
            editable={!busy}
            value={draft}
            onChangeText={(value) => {
              setDraft(value);
              setProblem(null);
            }}
            className="min-h-11 font-sans text-base text-foreground"
          />
          {problem === null ? null : <ErrorBanner message={problem} />}
          <View className="flex-row flex-wrap gap-2">
            <Button
              tone="primary"
              size="compact"
              label={copy.saveUsername}
              loading={busy}
              disabled={busy || draft.trim() === ""}
              onPress={() => void save(draft)}
            />
            <Button
              tone="text"
              size="compact"
              label={cancel}
              disabled={busy}
              onPress={() => {
                setDraft(null);
                setProblem(null);
              }}
            />
            {login === null ? null : (
              <Button
                tone="danger"
                size="compact"
                label={copy.remove}
                disabled={busy}
                onPress={() =>
                  Dialog.alert(copy.removeTitle, copy.removeDetail(true), [
                    { text: cancel, style: "cancel" },
                    {
                      text: copy.remove,
                      style: "destructive",
                      onPress: () => {
                        void save("");
                      },
                    },
                  ])
                }
              />
            )}
          </View>
        </View>
      ) : canEdit ? (
        <ListActionRow
          label={login ?? copy.set}
          accessibilityLabel={login === null ? copy.set : `${copy.label}: ${login}`}
          onPress={() => setDraft(login ?? "")}
        />
      ) : (
        <ListRowLayout label={login ?? copy.none} />
      )}
    </ListSection>
  );
}

function TextSection(props: {
  readonly title: string;
  readonly text: string;
  readonly empty: string;
}) {
  return (
    <ListSection title={props.title}>
      <View className="px-4 py-3">
        <Text
          textRole="body"
          className={props.text === "" ? "text-foreground-muted" : "text-foreground"}
        >
          {props.text === "" ? props.empty : props.text}
        </Text>
      </View>
    </ListSection>
  );
}

function AboutSections(props: { readonly profile: KinPersonProfile }) {
  return (
    <>
      <TextSection
        title={KIN_PROFILE_COPY.skillsLabel}
        text={props.profile.skills}
        empty={KIN_PROFILE_COPY.noSkills}
      />
      <TextSection
        title={KIN_PROFILE_COPY.talkLabel}
        text={props.profile.talkStyle ?? ""}
        empty={KIN_PROFILE_COPY.noTalk}
      />
    </>
  );
}

/** Compact grouped Availability card: Away and Working hours together in one block. */
function AvailabilitySection(
  props: KinWorkTarget & {
    readonly profile: KinPersonProfile;
    readonly mine: boolean;
    readonly mayEdit: boolean;
    readonly holding: KinProfileHolding;
  },
) {
  const locale = useLocale();
  const m = useMessages();
  const { profile } = props;
  const [hoursOpen, setHoursOpen] = useState(false);
  const { zone } = useKinWorkZone(props, props.holding.isOwner || profile.timeZone === null);
  const hoursSummary = kinHoursLine(profile.workHours, locale) ?? KIN_PROFILE_COPY.noHours;
  const showAway = props.mayEdit || profile.awayUntil != null;
  return (
    <ListSection>
      <KinAwayCompactRow
        environmentId={props.environmentId}
        orgId={props.orgId}
        profile={profile}
        mine={props.mine}
        mayEdit={props.mayEdit}
      />
      <View className={showAway ? "border-t border-border-subtle" : undefined}>
        <RowPressable
          accessibilityRole="button"
          accessibilityLabel={`${KIN_PROFILE_COPY.hoursLabel}: ${hoursSummary}`}
          accessibilityState={{ expanded: hoursOpen }}
          onPress={() => setHoursOpen((open) => !open)}
          className="bg-grouped-card"
        >
          <ListRowLayout
            icon="clock"
            label={KIN_PROFILE_COPY.hoursLabel}
            detail={hoursSummary}
            accessory={
              <SymbolView
                name={hoursOpen ? "chevron.up" : "chevron.down"}
                size={13}
                tintColorClassName="accent-icon-muted"
                type="monochrome"
              />
            }
          />
        </RowPressable>
      </View>
      {hoursOpen ? (
        <>
          {profile.timeZone === null ? null : (
            <View className="border-t border-border-subtle">
              <ListRowLayout
                label={KIN_PROFILE_COPY.timeZoneLabel}
                description={kinZoneLabel(profile.timeZone)}
              />
            </View>
          )}
          <View className="border-t border-border-subtle">
            <ListRowLayout
              label={KIN_PROFILE_COPY.quietLabel}
              description={kinQuietLine(
                profile,
                { ...props.holding, companyZone: zone },
                locale,
                m,
              )}
            />
          </View>
        </>
      ) : null}
    </ListSection>
  );
}

/** The profile form: a full sheet, saved with the bar's Save. Pictures save as soon as picked. */
export function KinProfileEditScreen({ route }: StaticScreenProps<KinProfileParams>) {
  const navigation = useNavigation();
  const target = useTarget(route.params);
  const { profile, environmentId, orgId } = target;
  const quietOnly = route.params.section === "quietHours";
  if (
    profile === null ||
    environmentId === null ||
    orgId === null ||
    !target.mayEdit ||
    (quietOnly && !target.mine)
  )
    return (
      <Frame title={KIN_PROFILE_COPY.edit} onClose={() => navigation.goBack()}>
        <Missing loading={target.loading} failed={target.failed} />
      </Frame>
    );
  return (
    <ProfileForm
      environmentId={environmentId}
      orgId={orgId}
      profile={profile}
      mine={target.mine}
      quietOnly={quietOnly}
      holding={target.holding}
    />
  );
}

function ProfileForm(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly profile: KinPersonProfile;
  /** Only the person sets how they like to be spoken to and when alerts stay silent. */
  readonly mine: boolean;
  readonly quietOnly: boolean;
  readonly holding: KinProfileHolding;
}) {
  const m = useMessages();
  const locale = useLocale();
  const navigation = useNavigation();
  const { environmentId, orgId, profile } = props;
  const update = useAtomCommand(kinClient.profileUpdate, { reportFailure: false });
  // Compare the draft to what this sheet opened with, not a later update from another device.
  const [opened] = useState({ profile, holding: props.holding });
  const [initial] = useState(() => kinProfileDraft(opened.profile, opened.holding));
  const [draft, setDraft] = useState<KinProfileDraft>(initial);
  const { zone } = useKinWorkZone(
    props,
    props.mine && (props.holding.isOwner || draft.timeZone === ""),
  );
  const holding = { ...opened.holding, companyZone: zone };
  const [busy, setBusy] = useState<"saving" | "picture" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // The picture saves the moment it is chosen; this says so, and lets Save close the sheet.
  const [pictureDone, setPictureDone] = useState<string | null>(null);
  const saved = useRef(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  const set = (change: Partial<KinProfileDraft>) => {
    setDraft((current) => ({ ...current, ...change }));
    setProblem(null);
  };

  useKinPreventRemove(dirty && busy === null, ({ data }) => {
    if (saved.current) return navigation.dispatch(data.action);
    Dialog.alert("Discard changes?", "What you typed will be lost.", [
      { text: "Keep editing", style: "cancel" },
      { text: "Discard", style: "destructive", onPress: () => navigation.dispatch(data.action) },
    ]);
  });

  const send = (changes: Omit<KinPeopleUpdateProfileInput, "orgId" | "personId">) =>
    update({ environmentId, input: { orgId, personId: profile.personId, ...changes } });

  const save = async () => {
    const checked = kinProfileChanges(opened.profile, draft, {
      ...opened.holding,
      mine: props.mine,
    });
    if (!checked.ok) return setProblem(checked.problem);
    // A profile refreshed on another device must not be overwritten by fields this sheet never showed.
    const changes = props.quietOnly
      ? checked.changes.quietHours === undefined
        ? {}
        : { quietHours: checked.changes.quietHours }
      : checked.changes;
    if (Object.keys(changes).length === 0) {
      saved.current = true;
      return navigation.goBack();
    }
    setBusy("saving");
    const outcome = await send(changes);
    setBusy(null);
    if (!AsyncResult.isSuccess(outcome))
      return setProblem(
        kinFailureText(squashAtomCommandFailure(outcome), KIN_PROFILE_COPY.failed, undefined, m),
      );
    saved.current = true;
    navigation.goBack();
  };

  const changePicture = async () => {
    setBusy("picture");
    setProblem(null);
    try {
      const picture = await pickKinPicture(environmentId);
      if (picture !== null) {
        const outcome = await send({ picture });
        if (AsyncResult.isSuccess(outcome)) setPictureDone(KIN_PROFILE_COPY.pictureSaved);
        else setProblem(KIN_PROFILE_COPY.pictureFailed);
      }
    } catch {
      setProblem(KIN_PROFILE_COPY.pictureFailed);
    }
    setBusy(null);
  };

  const removePicture = async () => {
    setBusy("picture");
    setProblem(null);
    const outcome = await send({ picture: null });
    if (AsyncResult.isSuccess(outcome)) setPictureDone(KIN_PROFILE_COPY.pictureRemoved);
    else
      setProblem(
        kinFailureText(squashAtomCommandFailure(outcome), KIN_PROFILE_COPY.failed, undefined, m),
      );
    setBusy(null);
  };

  const quietFields = (
    <>
      <Field
        label="From"
        value={draft.quietFrom}
        placeholder="HH:MM"
        maxLength={5}
        autoCapitalize="none"
        onChange={(quietFrom) => set({ quietFrom })}
      />
      <Field
        label="Until"
        value={draft.quietTo}
        placeholder="HH:MM"
        maxLength={5}
        autoCapitalize="none"
        borderTop
        onChange={(quietTo) => set({ quietTo })}
      />
    </>
  );
  const confirm = {
    label: KIN_PROFILE_COPY.save,
    onPress: () => void save(),
    loading: busy === "saving",
    disabled: busy !== null || (!dirty && pictureDone === null),
  };
  const error = problem === null ? null : <ErrorBanner message={problem} />;
  if (props.quietOnly)
    return (
      <Frame
        title={KIN_PROFILE_COPY.quietLabel}
        onClose={() => navigation.goBack()}
        confirm={confirm}
      >
        {error}
        <ListSection
          title={kinQuietSource(opened.profile, holding, locale, m, draft)}
          footer={m(KIN_PROFILE_COPY.quietHint)}
        >
          {quietFields}
        </ListSection>
      </Frame>
    );
  return (
    <Frame title={KIN_PROFILE_COPY.edit} onClose={() => navigation.goBack()} confirm={confirm}>
      {error}
      <View className="items-center gap-2">
        <KinAvatar
          avatar={{ kind: "person", seed: kinPersonSeed(profile.personId) }}
          size="profile"
        />
      </View>
      <ListSection>
        <ListActionRow
          label={
            profile.pictureId === null
              ? KIN_PROFILE_COPY.pictureAdd
              : KIN_PROFILE_COPY.pictureChange
          }
          icon="photo"
          loading={busy === "picture"}
          disabled={busy !== null}
          onPress={() => void changePicture()}
        />
        {profile.pictureId === null ? null : (
          <View className="border-t border-border-subtle">
            <ListActionRow
              label={KIN_PROFILE_COPY.pictureRemove}
              icon="trash"
              disabled={busy !== null}
              onPress={() => void removePicture()}
            />
          </View>
        )}
      </ListSection>
      {pictureDone === null ? null : (
        <Text
          textRole="footnote"
          accessibilityLiveRegion="polite"
          className="-mt-3 px-4 text-foreground-muted"
        >
          {pictureDone}
        </Text>
      )}
      <ListSection>
        <Field
          label={KIN_PROFILE_COPY.nameLabel}
          value={draft.displayName}
          maxLength={KIN_PROFILE_NAME_MAX}
          autoCapitalize="words"
          onChange={(displayName) => set({ displayName })}
        />
      </ListSection>
      <KinTimeZonePicker value={draft.timeZone} onChange={(timeZone) => set({ timeZone })} />
      <KinFoldSection
        title={KIN_PROFILE_COPY.hoursLabel}
        summary={kinHoursLine(draft, locale) ?? KIN_PROFILE_COPY.noHours}
      >
        <View className="flex-row flex-wrap gap-1.5 px-4 py-3">
          {KIN_DAY_LABELS.map((label, day) => (
            <Chip
              key={label}
              label={label}
              selected={draft.days.includes(day)}
              onPress={() =>
                set({
                  days: draft.days.includes(day)
                    ? draft.days.filter((held) => held !== day)
                    : [...draft.days, day],
                })
              }
            />
          ))}
        </View>
        <Field
          label="Starts"
          value={draft.start}
          placeholder="HH:MM"
          maxLength={5}
          autoCapitalize="none"
          borderTop
          onChange={(start) => set({ start })}
        />
        <Field
          label="Ends"
          value={draft.end}
          placeholder="HH:MM"
          maxLength={5}
          autoCapitalize="none"
          borderTop
          onChange={(end) => set({ end })}
        />
      </KinFoldSection>
      {props.mine ? (
        <KinFoldSection
          title={KIN_PROFILE_COPY.quietLabel}
          summary={kinQuietLine(opened.profile, holding, locale, m, draft)}
        >
          {quietFields}
          <Text textRole="footnote" className="px-4 pb-3 text-foreground-muted">
            {m(KIN_PROFILE_COPY.quietHint)}
          </Text>
        </KinFoldSection>
      ) : null}
      <KinPageFold
        title={props.mine ? KIN_PROFILE_COPY.moreAboutYou : KIN_PROFILE_COPY.moreAboutThem}
        summary={null}
      >
        <View className="gap-2">
          <ListSection>
            <Field
              label={KIN_PROFILE_COPY.tagsLabel}
              value={draft.tags}
              maxLength={200}
              autoCapitalize="none"
              onChange={(tags) => set({ tags })}
            />
          </ListSection>
          <Text textRole="footnote" className="px-4 text-foreground-muted">
            {KIN_PROFILE_COPY.tagsHint}
          </Text>
        </View>
        <ListSection title={KIN_PROFILE_COPY.skillsLabel} footer={KIN_PROFILE_COPY.skillsHint}>
          <TextInput
            multiline
            accessibilityLabel={KIN_PROFILE_COPY.skillsLabel}
            value={draft.skills}
            maxLength={KIN_PROFILE_SKILLS_MAX}
            onChangeText={(skills) => set({ skills })}
            placeholder={KIN_PROFILE_COPY.skillsExample}
            placeholderTextColorClassName="accent-placeholder"
            textAlignVertical="top"
            className="min-h-24 px-4 py-3 font-sans text-base leading-normal text-foreground"
          />
        </ListSection>
        {props.mine ? (
          <ListSection title={KIN_PROFILE_COPY.talkLabel} footer={KIN_PROFILE_COPY.talkHint}>
            <TextInput
              multiline
              accessibilityLabel={KIN_PROFILE_COPY.talkLabel}
              value={draft.talkStyle}
              maxLength={KIN_PROFILE_TALK_MAX}
              onChangeText={(talkStyle) => set({ talkStyle })}
              placeholderTextColorClassName="accent-placeholder"
              textAlignVertical="top"
              className="min-h-20 px-4 py-3 font-sans text-base leading-normal text-foreground"
            />
          </ListSection>
        ) : null}
      </KinPageFold>
    </Frame>
  );
}

function Field(props: {
  readonly label: string;
  readonly value: string;
  readonly placeholder?: string;
  readonly maxLength: number;
  readonly autoCapitalize: "words" | "sentences" | "none";
  readonly borderTop?: boolean;
  readonly onChange: (value: string) => void;
}) {
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  return (
    <KinWorkFieldBox
      label={props.label}
      input={input}
      className={props.borderTop ? "border-t border-border-subtle" : undefined}
    >
      <TextInput
        ref={input}
        accessibilityLabel={props.label}
        value={props.value}
        autoCapitalize={props.autoCapitalize}
        autoCorrect={false}
        maxLength={props.maxLength}
        onChangeText={props.onChange}
        placeholder={props.placeholder}
        placeholderTextColorClassName="accent-placeholder"
        className="min-h-8 font-sans text-base text-foreground"
      />
    </KinWorkFieldBox>
  );
}
