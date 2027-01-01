import { useAvalonPreventRemove } from "./avalonFormNavigation";
import { useAtomValue } from "@effect/atom-react";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { AVALON_PEOPLE_CHAT } from "@t3tools/client-runtime/avalon/avalonPeopleChat";
import { useOpenAvalonPeopleChat } from "./AvalonPeoplePickScreen";
import { AvalonTimeZonePicker } from "./components/AvalonTimeZonePicker";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { avalonFeedViewer } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import {
  AVALON_GITHUB_LOGIN,
  avalonDraftQuietHours,
  avalonGithubLoginInput,
  avalonGithubLoginFailure,
  AVALON_PROFILE_COPY,
  AVALON_PROFILE_NAME_MAX,
  AVALON_PROFILE_SKILLS_MAX,
  AVALON_PROFILE_TALK_MAX,
  avalonHoursLine,
  avalonMayEditProfile,
  avalonProfileOffersMessage,
  avalonPersonSeed,
  avalonProfileChanges,
  avalonProfileDraft,
  avalonProfileKeys,
  avalonProfileLabels,
  avalonQuietLine,
  avalonQuietSource,
  avalonSetQuietOn,
  type AvalonProfileDraft,
  type AvalonProfileHolding,
} from "@t3tools/client-runtime/avalon/avalonProfiles";
import {
  AVALON_FORM_MERGED,
  avalonDraftClash,
  rebaseAvalonDraft,
} from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonPeopleUpdateProfileInput,
  AvalonPersonProfile,
} from "@t3tools/contracts/avalonPeople";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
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
import { TimeField } from "../../components/ui/TimeField";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { AvalonWeekdayStrip } from "./components/AvalonWeekdayStrip";
import { useAtomCommand } from "../../state/use-atom-command";
import { AvalonAvatar } from "./components/AvalonAvatar";
import { sayAvalonEngineDone } from "./engine/engineDone";
import { EngineDoneToast } from "./engine/EngineDoneToast";
import { avalonClient } from "./state/avalonClient";
import {
  avalonMissingEntityState,
  avalonProfileEditReady,
  useAvalonFormLatch,
  useAvalonFormLatest,
} from "./state/avalonFormLatch";
import { pickAvalonPicture } from "./state/avalonPicture";
import { useAvalonGate, useAvalonHostAt } from "./state/useAvalonHost";
import { useAvalonProfiles } from "./state/useAvalonProfiles";
import { useAvalonWorkZone, type AvalonWorkTarget } from "./state/useAvalonWork";
import { EngineHeldSection } from "./engine/EngineMany";
import { EnginePersonSpaces } from "./engine/govern/EnginePersonSpaces";
import { AvalonAwayCompactRow } from "./components/AvalonAway";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { AvalonPageFold } from "./components/AvalonPageFold";
import { AvalonTasksKeysSection } from "./components/AvalonTasksKeysSection";
import {
  AVALON_OFFLINE_PAGE,
  avalonFailureText,
} from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { avalonClockText, avalonZoneLabel } from "@t3tools/client-runtime/avalon/avalonTimeZone";
import {
  AvalonFoldSection,
  AvalonGateView,
  AvalonWorkFieldBox,
  AvalonWorkFrame,
  AvalonWorkStaleNotice,
  AvalonWorkToggleRow,
} from "./components/AvalonWorkPieces";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";

export type AvalonProfileParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly personId: string;
  readonly section?: "quietHours";
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);
const decodePersonId = Schema.decodeUnknownOption(AvalonPersonId);

function useTarget(params: AvalonProfileParams) {
  const environmentId = Option.getOrNull(decodeEnvironmentId(params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(params.orgId));
  const personId = Option.getOrNull(decodePersonId(params.personId));
  const { result, held, failed, refresh } = useAvalonProfiles(environmentId, orgId);
  const resolvedEnvironmentId = environmentId ?? EnvironmentId.make("none");
  const permissionGate = useAvalonGate(
    avalonClient.profileUpdate.permissionStateAtom(resolvedEnvironmentId),
    resolvedEnvironmentId,
  );
  const allowed = useAtomValue(avalonClient.profileUpdate.permissionAtom(environmentId));
  const host = useAvalonHostAt(resolvedEnvironmentId);
  const link = environmentId === null ? "offline" : avalonHostLink(host);
  const viewerKnown = host._tag === "host" && host.probe._tag === "ready";
  const viewer = avalonFeedViewer(viewerKnown ? host.probe.orgs : null, orgId).personId;
  const profile = held?.profiles.find((entry) => entry.personId === personId) ?? null;
  return {
    environmentId,
    orgId,
    profile,
    result,
    refresh,
    failed,
    stale: held !== null && (failed || link === "offline"),
    link,
    viewerKnown,
    permissionGate: environmentId === null ? ("refused" as const) : permissionGate,
    loading: held === null && !failed,
    hasList: held !== null,
    mine: viewer !== null && viewer === personId,
    mayEdit:
      allowed &&
      personId !== null &&
      avalonMayEditProfile({
        viewerPersonId: viewer,
        ownerPersonId: held?.ownerPersonId ?? null,
        personId,
        canEdit: profile?.canEdit,
      }),
    runsWorkspace: held !== null && held.ownerPersonId === personId,
    holding: {
      isOwner: held !== null && held.ownerPersonId === personId,
    } satisfies AvalonProfileHolding,
  };
}

const noGithubAtom = Atom.make(AsyncResult.initial<never, never>());

function Frame(props: {
  readonly title: string;
  readonly onBack?: () => void;
  readonly guardBack?: boolean;
  readonly onClose?: () => void;
  readonly actions?: ComponentProps<typeof AppBar>["actions"];
  readonly confirm?: ComponentProps<typeof AppBar>["confirm"];
  /** Floats over the page, such as what was just saved. */
  readonly over?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={props.title}
        {...(props.onBack === undefined ? {} : { onBack: props.onBack })}
        {...(props.guardBack === undefined ? {} : { guardBack: props.guardBack })}
        {...(props.onClose === undefined ? {} : { onClose: props.onClose })}
        actions={props.actions}
        confirm={props.confirm}
      />
      <ScreenContent surface="screen">
        <AvalonScrollView
          automaticallyAdjustKeyboardInsets
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
          {props.children}
        </AvalonScrollView>
      </ScreenContent>
      {props.over}
    </View>
  );
}

function Missing(props: {
  readonly loading: boolean;
  readonly hasList?: boolean;
  readonly failed: boolean;
  readonly offline?: boolean;
  readonly cause?: unknown;
  readonly onRetry?: () => void;
  readonly sheet?: boolean;
}) {
  const m = useMessages();
  const state = avalonMissingEntityState({
    hasList: props.hasList ?? !props.loading,
    failed: props.failed,
    link: props.offline === true ? "offline" : "connected",
  });
  if (state === "failed" && props.onRetry !== undefined) {
    return (
      <AvalonLoadFailed
        variant={props.sheet ? "sheet" : "plain"}
        title={AVALON_PROFILE_COPY.loadFailed}
        cause={props.cause ?? null}
        onRetry={props.onRetry}
      />
    );
  }
  if (state === "offline") {
    return (
      <EmptyState
        variant="plain"
        title={m(AVALON_OFFLINE_PAGE.title)}
        detail={m(AVALON_OFFLINE_PAGE.detail)}
      />
    );
  }
  return state === "loading" ? (
    <View className="items-center py-6">
      <AppActivityIndicator />
    </View>
  ) : (
    <EmptyState
      variant="plain"
      title={props.failed ? AVALON_PROFILE_COPY.loadFailed : "This person isn't here"}
      detail="Close this and open them again from the Team list or a chat."
    />
  );
}

/** A teammate's profile opens your chat with them, made the first time. */
function AvalonMessageButton(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly personId: AvalonPersonId;
}) {
  const open = useOpenAvalonPeopleChat();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <View className="items-center gap-2">
      <Button
        tone="primary"
        icon="bubble.left"
        label={AVALON_PEOPLE_CHAT.message}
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
export function AvalonProfileScreen({ route }: StaticScreenProps<AvalonProfileParams>) {
  const navigation = useNavigation();
  const target = useTarget(route.params);
  const { profile } = target;
  const back = () => navigation.goBack();
  const title = target.mine ? AVALON_PROFILE_COPY.mine : AVALON_PROFILE_COPY.title;
  const checkGithub =
    target.mine &&
    target.environmentId !== null &&
    target.orgId !== null &&
    profile?.githubLogin === null;
  const githubStatus = Option.getOrNull(
    AsyncResult.value(
      useAtomValue(
        checkGithub
          ? avalonClient.github({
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
        <Missing
          loading={target.loading}
          hasList={target.hasList}
          failed={target.failed}
          offline={target.link === "offline"}
          cause={target.result}
          onRetry={target.refresh}
        />
      </Frame>
    );
  const editActions = target.mayEdit
    ? [
        {
          accessibilityLabel: AVALON_PROFILE_COPY.edit,
          icon: "pencil" as const,
          onPress: () => navigation.navigate("AvalonProfileEdit", route.params),
        },
      ]
    : undefined;
  return (
    <Frame
      title={title}
      onBack={back}
      actions={editActions}
      over={
        <EngineDoneToast target={{ environmentId: target.environmentId, orgId: target.orgId }} />
      }
    >
      {target.stale ? (
        <AvalonWorkStaleNotice environmentId={target.environmentId} onRetry={target.refresh} />
      ) : null}
      <View className="items-center gap-3 pt-2">
        <AvalonAvatar
          avatar={{ kind: "person", seed: avalonPersonSeed(profile.personId) }}
          size="profile"
        />
        <View className="items-center gap-1">
          <Text textRole="title" className="text-center font-t3-bold text-foreground">
            {profile.displayName}
          </Text>
          {target.runsWorkspace ? (
            <Text textRole="footnote" className="text-center text-foreground-muted">
              {AVALON_PROFILE_COPY.runsWorkspace}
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
        {!avalonProfileOffersMessage({ mine: target.mine, profile }) ? null : (
          <AvalonMessageButton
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
      {target.mine || target.mayEdit ? (
        <EngineHeldSection
          target={{ environmentId: target.environmentId, orgId: target.orgId }}
          person={profile.personId}
          name={target.mine ? null : profile.displayName}
        />
      ) : null}
      {!showGithub ? null : (
        <AvalonPageFold
          title={AVALON_GITHUB_LOGIN.label}
          summary={profile.githubLogin ?? AVALON_GITHUB_LOGIN.none}
        >
          <AvalonGithubUsername
            environmentId={target.environmentId}
            orgId={target.orgId}
            profile={profile}
            mayEdit={target.mayEdit}
          />
        </AvalonPageFold>
      )}
      {target.mine ? null : (
        <EnginePersonSpaces
          target={{ environmentId: target.environmentId, orgId: target.orgId }}
          person={profile.personId}
          name={profile.displayName}
        />
      )}
      {target.mine || target.mayEdit ? (
        <AvalonTasksKeysSection
          environmentId={target.environmentId}
          orgId={target.orgId}
          personId={profile.personId}
          holder={target.mine ? null : profile.displayName}
        />
      ) : null}
      {profile.skills === "" && !profile.talkStyle ? null : (
        <AvalonPageFold
          title={target.mine ? AVALON_PROFILE_COPY.aboutYou : AVALON_PROFILE_COPY.moreAboutThem}
          summary={null}
        >
          <AboutSections profile={profile} />
        </AvalonPageFold>
      )}
    </Frame>
  );
}

function AvalonGithubUsername(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly profile: AvalonPersonProfile;
  readonly mayEdit: boolean;
}) {
  const gt = useGT();
  const cancel = gt`Cancel`;
  const allowed = useAtomValue(
    avalonClient.personSetGithubLogin.permissionAtom(props.environmentId),
  );
  const setLogin = useAtomCommand(avalonClient.personSetGithubLogin, { reportFailure: false });
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const copy = AVALON_GITHUB_LOGIN;
  const login = props.profile.githubLogin ?? null;
  const canEdit = allowed && props.mayEdit;
  const editing = canEdit && draft !== null;
  const save = async (typed: string) => {
    const checked = avalonGithubLoginInput(typed);
    if (!checked.ok) return setProblem(checked.problem);
    setBusy(true);
    setProblem(null);
    const outcome = await setLogin({
      environmentId: props.environmentId,
      input: { orgId: props.orgId, personId: props.profile.personId, githubLogin: checked.login },
    });
    setBusy(false);
    if (AsyncResult.isSuccess(outcome)) setDraft(null);
    else setProblem(avalonGithubLoginFailure(squashAtomCommandFailure(outcome)));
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
                  Dialog.alert(
                    copy.removeTitle,
                    copy.removeDetail(true),
                    [
                      { text: cancel, style: "cancel" },
                      {
                        text: copy.remove,
                        style: "destructive",
                        onPress: () => {
                          void save("");
                        },
                      },
                    ],
                    { cancelable: true },
                  )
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

function AboutSections(props: { readonly profile: AvalonPersonProfile }) {
  return (
    <>
      <TextSection
        title={AVALON_PROFILE_COPY.skillsLabel}
        text={props.profile.skills}
        empty={AVALON_PROFILE_COPY.noSkills}
      />
      <TextSection
        title={AVALON_PROFILE_COPY.talkLabel}
        text={props.profile.talkStyle ?? ""}
        empty={AVALON_PROFILE_COPY.noTalk}
      />
    </>
  );
}

/** Compact grouped Availability card: Away and Working hours together in one block. */
function AvailabilitySection(
  props: AvalonWorkTarget & {
    readonly profile: AvalonPersonProfile;
    readonly mine: boolean;
    readonly mayEdit: boolean;
    readonly holding: AvalonProfileHolding;
  },
) {
  const locale = useLocale();
  const m = useMessages();
  const { profile } = props;
  const [hoursOpen, setHoursOpen] = useState(false);
  const { zone } = useAvalonWorkZone(
    props,
    !props.mine && (props.holding.isOwner || profile.timeZone === null),
  );
  const hoursSummary = avalonHoursLine(profile.workHours, locale) ?? AVALON_PROFILE_COPY.noHours;
  const showAway = props.mayEdit || profile.awayUntil != null;
  const hasHoursDetails = profile.timeZone !== null || !props.mine;
  return (
    <ListSection>
      <AvalonAwayCompactRow
        environmentId={props.environmentId}
        orgId={props.orgId}
        profile={profile}
        mine={props.mine}
        mayEdit={props.mayEdit}
      />
      <View className={showAway ? "border-t border-border-subtle" : undefined}>
        {hasHoursDetails ? (
          <RowPressable
            accessibilityRole="button"
            accessibilityLabel={`${AVALON_PROFILE_COPY.hoursLabel}: ${hoursSummary}`}
            accessibilityState={{ expanded: hoursOpen }}
            onPress={() => setHoursOpen((open) => !open)}
            className="bg-grouped-card"
          >
            <ListRowLayout
              icon="clock"
              label={AVALON_PROFILE_COPY.hoursLabel}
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
        ) : (
          <ListRowLayout
            icon="clock"
            label={AVALON_PROFILE_COPY.hoursLabel}
            detail={hoursSummary}
          />
        )}
      </View>
      {hasHoursDetails && hoursOpen ? (
        <>
          {profile.timeZone === null ? null : (
            <View className="border-t border-border-subtle">
              <ListRowLayout
                label={AVALON_PROFILE_COPY.timeZoneLabel}
                description={avalonZoneLabel(profile.timeZone)}
              />
            </View>
          )}
          {props.mine ? null : (
            <View className="border-t border-border-subtle">
              <ListRowLayout
                label={AVALON_PROFILE_COPY.quietLabel}
                description={avalonQuietLine(
                  profile,
                  { ...props.holding, companyZone: zone },
                  locale,
                  m,
                )}
              />
            </View>
          )}
        </>
      ) : null}
    </ListSection>
  );
}

/** The profile form: a full sheet, saved with the bar's Save. Pictures save as soon as picked. */
export function AvalonProfileEditScreen({ route }: StaticScreenProps<AvalonProfileParams>) {
  const gt = useGT();
  const navigation = useNavigation();
  const target = useTarget(route.params);
  const { profile, environmentId, orgId } = target;
  const quietOnly = route.params.section === "quietHours";
  const key = `${route.params.environmentId}:${route.params.orgId}:${route.params.personId}:${quietOnly ? "quiet" : "full"}`;
  // Wait for `viewerKnown` before latching so a cold open with cached `profile.canEdit === true`
  // never latches `mine: false` and hides "How to talk to me".
  const liveReady = avalonProfileEditReady({
    viewerKnown: target.viewerKnown,
    environmentId,
    orgId,
    profile,
    mayEdit: target.mayEdit,
    mine: target.mine,
    quietOnly,
    holding: target.holding,
  });
  // Once loaded, keep the form mounted across background refreshes and reconnects so typed fields
  // are never unmounted or overwritten.
  const latched = useAvalonFormLatch(key, liveReady);
  const latest = useAvalonFormLatest(key, liveReady);
  if (latched !== null) {
    return (
      <ProfileForm
        key={key}
        environmentId={latched.environmentId}
        orgId={latched.orgId}
        profile={latched.profile}
        liveProfile={latest?.profile ?? latched.profile}
        mine={target.viewerKnown ? target.mine : latched.mine}
        quietOnly={quietOnly}
        holding={latched.holding}
      />
    );
  }
  const title = quietOnly ? AVALON_PROFILE_COPY.quietLabel : AVALON_PROFILE_COPY.edit;
  return (
    <Frame title={title} onClose={() => navigation.goBack()}>
      {environmentId === null || orgId === null ? (
        <Missing loading={false} failed={false} />
      ) : target.permissionGate === "refused" ? (
        <AvalonGateView
          gate="refused"
          refused={{
            title: gt`You can't edit this profile`,
            detail: gt`This phone isn't allowed to change profile details.`,
          }}
          label={title}
        />
      ) : profile === null && target.failed ? (
        <Missing loading={false} failed sheet cause={target.result} onRetry={target.refresh} />
      ) : target.permissionGate !== null ? (
        <AvalonGateView
          gate={target.permissionGate}
          refused={{
            title: gt`You can't edit this profile`,
            detail: gt`This phone isn't allowed to change profile details.`,
          }}
          label={title}
        />
      ) : (
        <Missing
          loading={target.loading || !target.viewerKnown}
          hasList={target.hasList && target.viewerKnown}
          failed={target.failed}
          offline={target.link === "offline"}
          sheet
          cause={target.result}
          onRetry={target.refresh}
        />
      )}
    </Frame>
  );
}

function ProfileForm(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly profile: AvalonPersonProfile;
  readonly liveProfile: AvalonPersonProfile;
  /** Only the person sets how they like to be spoken to and when alerts stay silent. */
  readonly mine: boolean;
  readonly quietOnly: boolean;
  readonly holding: AvalonProfileHolding;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const is24Hour = avalonClockText("13:00", locale).includes("13");
  const formatTime = (time: string) => (time ? avalonClockText(time, locale) : gt`Not set`);
  const navigation = useNavigation();
  const { environmentId, orgId, profile } = props;
  const update = useAtomCommand(avalonClient.profileUpdate, { reportFailure: false });
  // Compare the draft to what this sheet opened with, not a later update from another device.
  const [opened] = useState({ profile, holding: props.holding });
  const [initial, setInitial] = useState(() => avalonProfileDraft(opened.profile));
  const [draft, setDraft] = useState<AvalonProfileDraft>(initial);
  const { zone } = useAvalonWorkZone(
    props,
    props.quietOnly && props.mine && (props.holding.isOwner || draft.timeZone === ""),
  );
  const holding = { ...opened.holding, companyZone: zone };
  const [busy, setBusy] = useState<"saving" | "picture" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // The picture saves the moment it is chosen; this says so, and lets Save close the sheet.
  const [pictureDone, setPictureDone] = useState<string | null>(null);
  const saved = useRef(false);
  const dirty = props.quietOnly
    ? JSON.stringify(avalonDraftQuietHours(draft)) !==
      JSON.stringify(avalonDraftQuietHours(initial))
    : JSON.stringify(draft) !== JSON.stringify(initial);
  const set = (change: Partial<AvalonProfileDraft>) => {
    setDraft((current) => ({ ...current, ...change }));
    setProblem(null);
  };
  const setQuietOn = (on: boolean) => {
    setDraft((current) => avalonSetQuietOn(current, on));
    setProblem(null);
  };

  useAvalonPreventRemove(dirty || busy !== null, ({ data }) => {
    if (saved.current) return navigation.dispatch(data.action);
    if (busy !== null) return;
    Dialog.alert(
      "Discard changes?",
      "What you typed will be lost.",
      [
        { text: "Keep editing", style: "cancel" },
        { text: "Discard", style: "destructive", onPress: () => navigation.dispatch(data.action) },
      ],
      { cancelable: true },
    );
  });

  const send = (changes: Omit<AvalonPeopleUpdateProfileInput, "orgId" | "personId">) =>
    update({ environmentId, input: { orgId, personId: profile.personId, ...changes } });

  const save = async () => {
    let base = opened.profile;
    let next = draft;
    let merged = false;
    if (!props.quietOnly) {
      if (!dirty) {
        saved.current = true;
        return navigation.goBack();
      }
      const live = avalonProfileDraft(props.liveProfile);
      const moved = rebaseAvalonDraft(initial, draft, live, avalonProfileKeys(props.mine));
      if (moved.changed && moved.clashes.length > 0) {
        setInitial(moved.opened);
        setDraft(moved.draft);
        return setProblem(avalonDraftClash(live, moved.clashes, avalonProfileLabels(m), m));
      }
      merged = moved.changed;
      base = props.liveProfile;
      const typed = moved.changed ? moved.draft : draft;
      next = props.mine ? typed : { ...typed, talkStyle: live.talkStyle };
    }
    const checked = avalonProfileChanges(
      base,
      next,
      props.quietOnly ? { ...opened.holding, mine: props.mine } : undefined,
    );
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
        avalonFailureText(
          squashAtomCommandFailure(outcome),
          AVALON_PROFILE_COPY.failed,
          undefined,
          m,
        ),
      );
    saved.current = true;
    if (merged) sayAvalonEngineDone({ environmentId, orgId }, m(AVALON_FORM_MERGED), null);
    navigation.goBack();
  };

  const changePicture = async () => {
    setBusy("picture");
    setProblem(null);
    try {
      const picture = await pickAvalonPicture(environmentId);
      if (picture !== null) {
        const outcome = await send({ picture });
        if (AsyncResult.isSuccess(outcome)) setPictureDone(AVALON_PROFILE_COPY.pictureSaved);
        else setProblem(AVALON_PROFILE_COPY.pictureFailed);
      }
    } catch {
      setProblem(AVALON_PROFILE_COPY.pictureFailed);
    }
    setBusy(null);
  };

  const removePicture = async () => {
    setBusy("picture");
    setProblem(null);
    const outcome = await send({ picture: null });
    if (AsyncResult.isSuccess(outcome)) setPictureDone(AVALON_PROFILE_COPY.pictureRemoved);
    else
      setProblem(
        avalonFailureText(
          squashAtomCommandFailure(outcome),
          AVALON_PROFILE_COPY.failed,
          undefined,
          m,
        ),
      );
    setBusy(null);
  };

  const confirm = {
    label: AVALON_PROFILE_COPY.save,
    onPress: () => void save(),
    loading: busy === "saving",
    disabled: busy !== null || (!dirty && pictureDone === null),
  };
  const error = problem === null ? null : <ErrorBanner message={problem} />;
  if (props.quietOnly)
    return (
      <Frame
        title={AVALON_PROFILE_COPY.quietLabel}
        onClose={() => navigation.goBack()}
        guardBack={dirty || busy !== null}
        confirm={confirm}
      >
        {error}
        <ListSection footer={m(AVALON_PROFILE_COPY.quietHint)}>
          <AvalonWorkToggleRow
            label={AVALON_PROFILE_COPY.quietLabel}
            value={draft.quietOn}
            disabled={busy !== null}
            onValueChange={setQuietOn}
          />
        </ListSection>
        {draft.quietOn ? (
          <ListSection
            separated
            title={avalonQuietSource(opened.profile, holding, locale, m, draft)}
          >
            <TimeField
              icon="clock"
              label={gt`From`}
              time={draft.quietFrom || null}
              shown={formatTime(draft.quietFrom)}
              is24Hour={is24Hour}
              disabled={busy !== null}
              onPick={(quietFrom) => set({ quietFrom })}
            />
            <TimeField
              icon="clock"
              label={gt`Until`}
              time={draft.quietTo || null}
              shown={formatTime(draft.quietTo)}
              is24Hour={is24Hour}
              disabled={busy !== null}
              onPick={(quietTo) => set({ quietTo })}
            />
          </ListSection>
        ) : null}
      </Frame>
    );
  return (
    <AvalonWorkFrame
      form
      showTop={problem}
      title={AVALON_PROFILE_COPY.edit}
      onClose={() => navigation.goBack()}
      guardBack={dirty || busy !== null}
      confirm={confirm}
    >
      {error}
      <View className="items-center gap-2">
        <AvalonAvatar
          avatar={{ kind: "person", seed: avalonPersonSeed(profile.personId) }}
          size="profile"
        />
      </View>
      <ListSection>
        <ListActionRow
          label={
            props.liveProfile.pictureId === null
              ? AVALON_PROFILE_COPY.pictureAdd
              : AVALON_PROFILE_COPY.pictureChange
          }
          icon="photo"
          loading={busy === "picture"}
          disabled={busy !== null}
          onPress={() => void changePicture()}
        />
        {props.liveProfile.pictureId === null ? null : (
          <View className="border-t border-border-subtle">
            <ListActionRow
              label={AVALON_PROFILE_COPY.pictureRemove}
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
          label={AVALON_PROFILE_COPY.nameLabel}
          value={draft.displayName}
          maxLength={AVALON_PROFILE_NAME_MAX}
          editable={busy === null}
          autoCapitalize="words"
          onChange={(displayName) => set({ displayName })}
        />
      </ListSection>
      <AvalonTimeZonePicker
        value={draft.timeZone}
        disabled={busy !== null}
        onChange={(timeZone) => set({ timeZone })}
      />
      <AvalonFoldSection
        title={AVALON_PROFILE_COPY.hoursLabel}
        summary={avalonHoursLine(draft, locale) ?? AVALON_PROFILE_COPY.noHours}
      >
        <AvalonWeekdayStrip
          days={draft.days}
          disabled={busy !== null}
          onChange={(days) => set({ days })}
        />
        <View className="border-t border-border-subtle">
          <TimeField
            icon="clock"
            label={gt`Starts`}
            time={draft.start || null}
            shown={formatTime(draft.start)}
            is24Hour={is24Hour}
            disabled={busy !== null}
            onPick={(start) => set({ start })}
          />
        </View>
        <View className="border-t border-border-subtle">
          <TimeField
            icon="clock"
            label={gt`Ends`}
            time={draft.end || null}
            shown={formatTime(draft.end)}
            is24Hour={is24Hour}
            disabled={busy !== null}
            onPick={(end) => set({ end })}
          />
        </View>
        <Text textRole="footnote" className="px-4 py-3 text-foreground-muted">
          {m(props.mine ? AVALON_PROFILE_COPY.hoursMine : AVALON_PROFILE_COPY.hoursTheirs)}
        </Text>
      </AvalonFoldSection>
      <AvalonPageFold
        title={props.mine ? AVALON_PROFILE_COPY.moreAboutYou : AVALON_PROFILE_COPY.moreAboutThem}
        summary={null}
      >
        <View className="gap-2">
          <ListSection>
            <Field
              label={AVALON_PROFILE_COPY.tagsLabel}
              value={draft.tags}
              maxLength={200}
              editable={busy === null}
              autoCapitalize="none"
              onChange={(tags) => set({ tags })}
            />
          </ListSection>
          <Text textRole="footnote" className="px-4 text-foreground-muted">
            {AVALON_PROFILE_COPY.tagsHint}
          </Text>
        </View>
        <ListSection
          title={AVALON_PROFILE_COPY.skillsLabel}
          footer={AVALON_PROFILE_COPY.skillsHint}
        >
          <TextInput
            multiline
            accessibilityLabel={AVALON_PROFILE_COPY.skillsLabel}
            value={draft.skills}
            editable={busy === null}
            maxLength={AVALON_PROFILE_SKILLS_MAX}
            onChangeText={(skills) => set({ skills })}
            placeholder={AVALON_PROFILE_COPY.skillsExample}
            placeholderTextColorClassName="accent-placeholder"
            textAlignVertical="top"
            className="min-h-24 px-4 py-3 font-sans text-base leading-normal text-foreground"
          />
        </ListSection>
        {props.mine ? (
          <ListSection title={AVALON_PROFILE_COPY.talkLabel} footer={AVALON_PROFILE_COPY.talkHint}>
            <TextInput
              multiline
              accessibilityLabel={AVALON_PROFILE_COPY.talkLabel}
              value={draft.talkStyle}
              editable={busy === null}
              maxLength={AVALON_PROFILE_TALK_MAX}
              onChangeText={(talkStyle) => set({ talkStyle })}
              placeholderTextColorClassName="accent-placeholder"
              textAlignVertical="top"
              className="min-h-20 px-4 py-3 font-sans text-base leading-normal text-foreground"
            />
          </ListSection>
        ) : null}
      </AvalonPageFold>
    </AvalonWorkFrame>
  );
}

function Field(props: {
  readonly label: string;
  readonly value: string;
  readonly placeholder?: string;
  readonly maxLength: number;
  readonly editable?: boolean;
  readonly autoCapitalize: "words" | "sentences" | "none";
  readonly borderTop?: boolean;
  readonly onChange: (value: string) => void;
}) {
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  return (
    <AvalonWorkFieldBox
      label={props.label}
      input={input}
      disabled={props.editable === false}
      className={props.borderTop ? "border-t border-border-subtle" : undefined}
    >
      <TextInput
        ref={input}
        accessibilityLabel={props.label}
        value={props.value}
        editable={props.editable ?? true}
        autoCapitalize={props.autoCapitalize}
        autoCorrect={false}
        maxLength={props.maxLength}
        onChangeText={props.onChange}
        placeholder={props.placeholder}
        placeholderTextColorClassName="accent-placeholder"
        className="min-h-8 font-sans text-base text-foreground"
      />
    </AvalonWorkFieldBox>
  );
}
