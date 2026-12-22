import { useMessages } from "gt-react";
import { useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_DAY_LABELS,
  AVALON_PROFILE_COPY,
  AVALON_PROFILE_NAME_MAX,
  AVALON_PROFILE_SKILLS_MAX,
  AVALON_PROFILE_TALK_MAX,
  AVALON_GITHUB_LOGIN,
  avalonHoursLine,
  avalonMayEditProfile,
  avalonPersonSeed,
  avalonProfileChanges,
  avalonProfileDraft,
  avalonProfileOffersMessage,
  avalonProfileShowsTasks,
  avalonQuietLine,
  avalonQuietSource,
  type AvalonProfileDraft,
  type AvalonProfileHolding,
} from "@t3tools/client-runtime/avalon/avalonProfiles";
import { avalonFormTyped } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { avalonFeedViewer } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import { avalonZoneLabel } from "@t3tools/client-runtime/avalon/avalonTimeZone";
import type {
  EnvironmentId,
  AvalonAttachment,
  AvalonOrgId,
  AvalonPersonId,
  AvalonPersonProfile,
} from "@t3tools/contracts";
import { AVALON_PEOPLE_CHAT } from "@t3tools/client-runtime/avalon/avalonPeopleChat";
import { AVALON_PERSON_TASKS } from "@t3tools/client-runtime/avalon/avalonTasksList";
import { MessageSquareIcon } from "lucide-react";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { avalonAwayLine } from "@t3tools/client-runtime/avalon/avalonAway";
import { useRef, useState, type ReactNode } from "react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Textarea } from "../components/ui/textarea";
import { Toggle } from "../components/ui/toggle";
import { type ComposerImageAttachment } from "../composerDraftStore";
import {
  awaitAttachmentUploads,
  getUploadedAttachments,
  releaseAttachmentUpload,
  startAttachmentUpload,
} from "../lib/attachmentUploadQueue";
import { prepareImageForAttachment } from "../lib/imageCompression";
import { randomUUID } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAtomCommand } from "../state/use-atom-command";
import { AvalonAvatar, AvalonInitials } from "./AvalonAvatar";
import { AvalonAwayRow } from "./AvalonAway";
import { AvalonGithubLoginRow } from "./AvalonGithubLogin";
import { useOpenAvalonPeopleChat } from "./useOpenAvalonPeopleChat";
import { avalonSettingsSectionIn } from "./avalonSettingsAddress";
import type { AVALON_PROFILE_SETTINGS_SEARCH_ITEMS } from "./avalonSettingsSearch";

type AvalonProfileSearchId = (typeof AVALON_PROFILE_SETTINGS_SEARCH_ITEMS)[number]["id"];
import { AvalonTasksKeysSection } from "./AvalonTasksKeys";
import { AvalonTimeZoneCombobox } from "./AvalonTimeZoneCombobox";
import { useAvalonOwnerLevelKnown } from "./useAvalonOwnerLevel";
import { AVALON_DIALOG_PARTS, AVALON_SHEET_PARTS } from "./avalonOverlayParts";
import { AvalonMyDevices } from "./AvalonDevices";
import { AvalonRecoveryCode } from "./AvalonRecoveryCode";
import { AvalonPersonTasks } from "./AvalonPersonTasks";
import { AVALON_PLACE_PATH } from "./avalonPlaces";
import { avalonClient } from "./avalonClient";
import { avalonGroupFormAtom } from "./avalonGroupForm";
import { avalonLeadFormAtom } from "./avalonLeadForm";
import { useAvalonProfiles } from "./avalonPictures";
import { useAvalonHostAt } from "./useAvalonHost";
import { useAvalonWorkZone } from "./useAvalonWork";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AvalonSettingsField, AvalonSettingsFormDialog } from "./settings/AvalonSettingsControls";
import {
  AvalonSettingsLoadFailed,
  AvalonSettingsLoading,
  AvalonSettingsRow,
  AvalonSettingsSection,
} from "./settings/AvalonSettingsLayout";

import {
  avalonProfileSheetAtom,
  openAvalonProfile,
  PROFILE_PARAM,
  type AvalonProfileTarget,
} from "./avalonProfileState";

export { openAvalonProfile, type AvalonProfileTarget };

export function AvalonProfileSheetHost() {
  const target = useAtomValue(avalonProfileSheetAtom);
  const router = useRouter();
  const shown = useLocation({
    select: (location) => new URLSearchParams(location.searchStr).get(PROFILE_PARAM),
  });
  const overSettings = useLocation({
    select: (location) => avalonSettingsSectionIn(location.searchStr) !== null,
  });
  // A New group or New lead form, kept outside the URL, stays on top alone; the profile comes after.
  const groupForm = useAtomValue(avalonGroupFormAtom);
  const leadForm = useAtomValue(avalonLeadFormAtom);
  if (target === null || shown !== target.personId || groupForm !== null || leadForm !== null)
    return null;
  const close = () => {
    const { history } = router;
    if (history.location.state.avalonProfilePushed === true) return history.back();
    const params = new URLSearchParams(history.location.search);
    params.delete(PROFILE_PARAM);
    const rest = params.toString();
    history.replace(
      `${history.location.pathname}${rest === "" ? "" : `?${rest}`}${history.location.hash}`,
      {
        ...history.location.state,
      },
    );
  };
  return (
    <AvalonProfileSheet
      key={`${target.environmentId}:${target.personId}`}
      target={target}
      inDialog={overSettings}
      onClose={close}
    />
  );
}

const PICTURE_EDGE = 512;
const PICTURE_MAX_BYTES = 2 * 1024 * 1024;

/** A square-ish picture no larger than 512 px on its long edge, as a JPEG. */
async function pictureFile(file: File): Promise<File | null> {
  const prepared = await prepareImageForAttachment(file, PICTURE_MAX_BYTES * 4).catch(() => null);
  if (prepared === null || !prepared.ok) return null;
  const bitmap = await createImageBitmap(prepared.file).catch(() => null);
  if (bitmap === null) return prepared.file.size <= PICTURE_MAX_BYTES ? prepared.file : null;
  const scale = Math.min(1, PICTURE_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", 0.86),
  );
  return blob === null || blob.size > PICTURE_MAX_BYTES
    ? null
    : new File([blob], "picture.jpg", { type: "image/jpeg" });
}

/** Uploads through the composer's upload path; the host claims it when the profile saves. */
async function uploadPicture(
  environmentId: EnvironmentId,
  file: File,
): Promise<{ readonly attachment: AvalonAttachment; readonly release: () => void } | null> {
  const image: ComposerImageAttachment = {
    type: "image",
    id: randomUUID(),
    name: file.name,
    mimeType: file.type,
    sizeBytes: file.size,
    previewUrl: "",
    file,
  };
  startAttachmentUpload({ environmentId, image });
  await awaitAttachmentUploads([image.id]);
  const [uploaded] = getUploadedAttachments({ environmentId, images: [image] }) ?? [];
  if (uploaded === undefined || uploaded.type !== "image") {
    releaseAttachmentUpload(image.id);
    return null;
  }
  const attachment: AvalonAttachment = {
    type: "image",
    id: uploaded.id,
    name: uploaded.name,
    mimeType: uploaded.mimeType,
    sizeBytes: uploaded.sizeBytes,
  };
  return { attachment, release: () => releaseAttachmentUpload(image.id) };
}

/** A sheet over an Avalon page; over Settings, a dialog, since a sheet would open under the modal. */
function AvalonProfileSheet(props: {
  readonly target: AvalonProfileTarget;
  readonly inDialog: boolean;
  readonly onClose: () => void;
}) {
  const { environmentId, orgId, personId } = props.target;
  const profile = useAvalonProfileOf(environmentId, orgId, personId);
  const navigate = useNavigate();
  const Parts = props.inDialog ? AVALON_DIALOG_PARTS : AVALON_SHEET_PARTS;
  const params = { environmentId, orgId };
  return (
    <Parts.Root
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <Parts.Popup>
        <Parts.Header>
          <Parts.Title>
            {profile.mine
              ? AVALON_PROFILE_COPY.mine
              : (profile.profile?.displayName ?? AVALON_PROFILE_COPY.title)}
          </Parts.Title>
          {profile.runsWorkspace ? (
            <Parts.Description>{AVALON_PROFILE_COPY.runsWorkspace}</Parts.Description>
          ) : null}
          {!avalonProfileOffersMessage(profile) ? null : (
            <AvalonMessageButton target={props.target} />
          )}
        </Parts.Header>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 pb-5">
          <AvalonProfileBody {...props.target} />
          {/* Over Settings, the Team page behind it already lists what they hold. Leaving the
              sheet's address closes it. */}
          {profile.profile === null ||
          !avalonProfileShowsTasks({
            mine: profile.mine,
            overTheirTasks: props.inDialog,
          }) ? null : (
            <Field label={AVALON_PERSON_TASKS.title}>
              <AvalonPersonTasks
                environmentId={environmentId}
                orgId={orgId}
                personId={personId}
                onOpenTask={(task) =>
                  void navigate({ to: AVALON_PLACE_PATH.tasks, params, search: { task } })
                }
                onSeeAll={() =>
                  void navigate({
                    to: AVALON_PLACE_PATH.tasks,
                    params,
                    search: { person: personId },
                  })
                }
              />
            </Field>
          )}
        </div>
      </Parts.Popup>
    </Parts.Root>
  );
}

/** A teammate's profile opens your chat with them; going there leaves the sheet's address. */
function AvalonMessageButton(props: { readonly target: AvalonProfileTarget }) {
  const open = useOpenAvalonPeopleChat();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <div className="flex flex-col items-start gap-1 pt-2">
      <Button
        size="sm"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setProblem(null);
          const failed = await open(props.target);
          setBusy(false);
          setProblem(failed);
        }}
      >
        <MessageSquareIcon />
        {AVALON_PEOPLE_CHAT.message}
      </Button>
      {problem === null ? null : (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}
    </div>
  );
}

function useAvalonProfileOf(
  environmentId: EnvironmentId,
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  const host = useAvalonHostAt(environmentId);
  const viewer = avalonFeedViewer(
    host._tag === "host" && host.probe._tag === "ready" ? host.probe.orgs : null,
    orgId,
  ).personId;
  const result = useAvalonProfiles(environmentId, orgId);
  const held = result === null ? null : Option.getOrNull(AsyncResult.value(result));
  const profile = held?.profiles.find((entry) => entry.personId === personId) ?? null;
  const { zone } = useAvalonWorkZone({ environmentId, orgId }, profile !== null);
  const holding: AvalonProfileHolding = {
    companyQuiet: held?.quietHours,
    companyZone: zone,
    isOwner: held?.ownerPersonId === personId,
  };
  return {
    result,
    profile,
    viewer,
    holding,
    mine: viewer === personId,
    runsWorkspace: held?.ownerPersonId === personId,
    mayEdit: avalonMayEditProfile({
      viewerPersonId: viewer,
      ownerPersonId: held?.ownerPersonId ?? null,
      personId,
      canEdit: profile?.canEdit,
    }),
  };
}

/** Where a row opens the profile's form: the field it lands on. */
type AvalonProfileFocus = "name" | "tags" | "skills" | "talk" | "hours" | "quiet";

/**
 * Someone's profile as rows, each opening the one form at its field: in the sheet, and as
 * Settings → Profile for your own, where `afterProfile` (your briefs) follows the rows.
 */
export function AvalonProfileBody(
  props: AvalonProfileTarget & { readonly afterProfile?: ReactNode },
) {
  const { environmentId, orgId, personId } = props;
  const { result, profile, mine, mayEdit, holding } = useAvalonProfileOf(
    environmentId,
    orgId,
    personId,
  );
  const ownerLevel = useAvalonOwnerLevelKnown(environmentId);
  const mayManagePeople = useAtomValue(avalonClient.inviteCreate.permissionAtom(environmentId));
  const [editing, setEditing] = useState<AvalonProfileFocus | null>(null);
  if (profile === null)
    return (
      <AvalonSettingsSection>
        {result !== null && AsyncResult.isFailure(result) ? (
          <AvalonSettingsLoadFailed
            onRetry={() =>
              appAtomRegistry.refresh(avalonClient.profiles({ environmentId, input: { orgId } }))
            }
          >
            {AVALON_PROFILE_COPY.loadFailed}
          </AvalonSettingsLoadFailed>
        ) : (
          <AvalonSettingsLoading rows={6} />
        )}
      </AvalonSettingsSection>
    );
  return (
    <>
      <AvalonProfileRows
        environmentId={environmentId}
        orgId={orgId}
        profile={profile}
        holding={holding}
        mine={mine}
        mayEdit={mayEdit}
        ownerLevel={ownerLevel === true}
        onEdit={setEditing}
      />
      {editing === null ? null : (
        <AvalonProfileForm
          environmentId={environmentId}
          orgId={orgId}
          profile={profile}
          mine={mine}
          holding={holding}
          focus={editing}
          onDone={() => setEditing(null)}
        />
      )}
      {props.afterProfile}
      {mine ? (
        <AvalonMyDevices
          environmentId={environmentId}
          orgId={orgId}
          personId={personId}
          owner={holding.isOwner}
        />
      ) : null}
      {mine ? <AvalonRecoveryCode environmentId={environmentId} orgId={orgId} /> : null}
      {/* Hide GitHub username unless already set or the workspace has GitHub connected. */}
      {profile.githubLogin === undefined ? null : (
        <AvalonGithubProfileSection
          environmentId={environmentId}
          orgId={orgId}
          profile={profile}
          mine={mine}
          mayEdit={mayEdit}
        />
      )}
      {mine || ownerLevel === true || (mayManagePeople && mayEdit) ? (
        <AvalonTasksKeysSection
          environmentId={environmentId}
          orgId={orgId}
          personId={profile.personId}
          holder={mine ? null : profile.displayName}
          {...(mine ? { searchId: "avalon-coding-agent-keys" } : {})}
        />
      ) : null}
    </>
  );
}

const NO_GITHUB_ATOM = Atom.make(AsyncResult.initial());

function AvalonGithubProfileSection(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly profile: AvalonPersonProfile;
  readonly mine: boolean;
  readonly mayEdit: boolean;
}) {
  const { environmentId, orgId, profile, mine, mayEdit } = props;
  const hasLogin = typeof profile.githubLogin === "string" && profile.githubLogin !== "";
  const github = useAtomValue(
    hasLogin ? NO_GITHUB_ATOM : avalonClient.github({ environmentId, input: { orgId } }),
  );
  const githubConnected = Option.getOrNull(AsyncResult.value(github))?.account != null;
  if (!hasLogin && !githubConnected) return null;
  return (
    <AvalonSettingsSection description={AVALON_GITHUB_LOGIN.who}>
      <AvalonGithubLoginRow
        environmentId={environmentId}
        orgId={orgId}
        profile={profile}
        mine={mine}
        editable={mayEdit}
        {...(mine ? { searchId: "avalon-github-username" } : {})}
      />
    </AvalonSettingsSection>
  );
}

function Field(props: { readonly label: string; readonly children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-1">
      <h3 className="text-xs font-medium text-muted-foreground">{props.label}</h3>
      {props.children}
    </section>
  );
}

function AvalonProfileRows(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly mine: boolean;
  readonly profile: AvalonPersonProfile;
  readonly holding: AvalonProfileHolding;
  readonly mayEdit: boolean;
  readonly ownerLevel: boolean;
  readonly onEdit: (focus: AvalonProfileFocus) => void;
}) {
  const { profile, mine, mayEdit } = props;
  const m = useMessages();
  const hours = avalonHoursLine(profile.workHours);
  // Your own settings are where the app's settings search lands.
  const found = (id: AvalonProfileSearchId) => (mine ? { searchId: id } : {});
  // Only you can change how you're spoken to and when alerts stay silent.
  const opens = (focus: AvalonProfileFocus, what: string, value: string) =>
    mayEdit && (mine || (focus !== "talk" && focus !== "quiet"))
      ? {
          openLabel: `${AVALON_PROFILE_COPY.editOf(what)}: ${value}`,
          onOpen: () => props.onEdit(focus),
        }
      : {};
  const row = (
    focus: AvalonProfileFocus,
    title: string,
    value: string,
    searchId?: AvalonProfileSearchId,
  ) => {
    const open = opens(focus, title, value);
    // An empty value this reader can fill says how, so the values that are set stand out.
    const shown =
      value === AVALON_PROFILE_COPY.rowEmpty && "onOpen" in open
        ? AVALON_PROFILE_COPY.addOf(title)
        : value;
    return (
      <AvalonSettingsRow
        title={title}
        wrap={focus === "quiet"}
        detail={shown}
        {...(searchId === undefined ? {} : found(searchId))}
        {...open}
      />
    );
  };
  const awayShows = mayEdit || avalonAwayLine(profile, { mine }) !== null;
  return (
    <AvalonSettingsSection>
      <AvalonSettingsRow
        leading={
          <AvalonAvatar
            avatar={{ kind: "person", seed: avalonPersonSeed(profile.personId) }}
            size="sm"
          />
        }
        title={profile.displayName}
        {...opens("name", AVALON_PROFILE_COPY.nameLabel, profile.displayName)}
      />
      {row(
        "tags",
        AVALON_PROFILE_COPY.tagsLabel,
        profile.roleTags.length === 0 ? AVALON_PROFILE_COPY.rowEmpty : profile.roleTags.join(", "),
      )}
      {awayShows ? (
        <AvalonAwayRow
          environmentId={props.environmentId}
          orgId={props.orgId}
          profile={profile}
          mine={mine}
          mayEdit={mayEdit}
          {...found("avalon-away")}
        />
      ) : null}
      {row(
        "skills",
        AVALON_PROFILE_COPY.skillsLabel,
        profile.skills === "" ? AVALON_PROFILE_COPY.rowEmpty : profile.skills,
      )}
      {row(
        "talk",
        AVALON_PROFILE_COPY.talkLabel,
        (profile.talkStyle ?? "") === "" ? AVALON_PROFILE_COPY.rowEmpty : (profile.talkStyle ?? ""),
      )}
      {row(
        "hours",
        AVALON_PROFILE_COPY.hoursLabel,
        hours === null
          ? AVALON_PROFILE_COPY.rowEmpty
          : `${hours}${profile.timeZone === null ? "" : `, ${avalonZoneLabel(profile.timeZone)}`}`,
        "avalon-working-hours",
      )}
      {row(
        "quiet",
        AVALON_PROFILE_COPY.quietLabel,
        avalonQuietLine(profile, props.holding, undefined, m),
        "avalon-quiet-hours",
      )}
    </AvalonSettingsSection>
  );
}

/** A picture picked in the form: uploaded already, claimed by the host only when the form saves. */
interface PickedPicture {
  readonly attachment: AvalonAttachment;
  readonly release: () => void;
  readonly preview: string;
}

function AvalonProfileForm(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly profile: AvalonPersonProfile;
  /** Only the person sets how they like to be spoken to and when alerts stay silent. */
  readonly mine: boolean;
  readonly holding: AvalonProfileHolding;
  readonly focus: AvalonProfileFocus;
  readonly onDone: () => void;
}) {
  const m = useMessages();
  const { environmentId, orgId, profile } = props;
  const update = useAtomCommand(avalonClient.profileUpdate, { reportFailure: false });
  const [opened] = useState<AvalonProfileDraft>(() => avalonProfileDraft(profile, props.holding));
  const [draft, setDraft] = useState(opened);
  const [busy, setBusy] = useState<"saving" | "picture" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // Undefined keeps the picture; null takes it away.
  const [picture, setPicture] = useState<PickedPicture | null | undefined>(undefined);
  const picker = useRef<HTMLInputElement>(null);
  const set = (change: Partial<AvalonProfileDraft>) =>
    setDraft((current) => ({ ...current, ...change }));
  const drop = (kept: PickedPicture | null | undefined) => {
    if (kept == null) return;
    kept.release();
    URL.revokeObjectURL(kept.preview);
  };

  const save = async () => {
    const changes = avalonProfileChanges(profile, draft, { ...props.holding, mine: props.mine });
    if (!changes.ok) return setProblem(changes.problem);
    const input = {
      orgId,
      personId: profile.personId,
      ...changes.changes,
      ...(picture === undefined ? {} : { picture: picture?.attachment ?? null }),
    };
    if (Object.keys(input).length === 2) return props.onDone();
    setBusy("saving");
    setProblem(null);
    const outcome = await update({ environmentId, input });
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
    if (picture != null) URL.revokeObjectURL(picture.preview);
    props.onDone();
  };

  const choosePicture = async (file: File | undefined) => {
    if (file === undefined) return;
    setBusy("picture");
    setProblem(null);
    const resized = await pictureFile(file);
    const uploaded = resized === null ? null : await uploadPicture(environmentId, resized);
    setBusy(null);
    if (resized === null || uploaded === null) return setProblem(AVALON_PROFILE_COPY.pictureFailed);
    drop(picture);
    setPicture({ ...uploaded, preview: URL.createObjectURL(resized) });
  };

  const shownPicture = picture === undefined ? profile.pictureId !== null : picture !== null;
  return (
    <AvalonSettingsFormDialog
      title={AVALON_PROFILE_COPY.edit}
      submitLabel={AVALON_PROFILE_COPY.saveProfile}
      openAt={props.focus}
      busy={busy !== null}
      problem={problem}
      typed={picture !== undefined || avalonFormTyped(opened, draft)}
      onSubmit={() => void save()}
      onClose={() => {
        drop(picture);
        props.onDone();
      }}
    >
      <AvalonSettingsField label={AVALON_PROFILE_COPY.pictureLabel}>
        {(ids) => (
          <div role="group" aria-labelledby={ids.label} className="flex items-center gap-4">
            {picture == null ? (
              picture === null ? (
                <AvalonInitials
                  seed={avalonPersonSeed(profile.personId)}
                  name={profile.displayName}
                  size={72}
                />
              ) : (
                <AvalonAvatar
                  avatar={{ kind: "person", seed: avalonPersonSeed(profile.personId) }}
                  size="lg"
                />
              )
            ) : (
              <img
                src={picture.preview}
                alt=""
                width={72}
                height={72}
                className="size-18 rounded-full object-cover"
              />
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy !== null}
                aria-busy={busy === "picture"}
                onClick={() => picker.current?.click()}
              >
                {busy === "picture"
                  ? "Uploading…"
                  : shownPicture
                    ? AVALON_PROFILE_COPY.pictureChange
                    : AVALON_PROFILE_COPY.pictureAdd}
              </Button>
              {shownPicture ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={busy !== null}
                  onClick={() => {
                    drop(picture);
                    setPicture(null);
                  }}
                >
                  {AVALON_PROFILE_COPY.pictureRemove}
                </Button>
              ) : null}
              <input
                ref={picker}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(event) => {
                  void choosePicture(event.target.files?.[0]);
                  event.target.value = "";
                }}
              />
            </div>
          </div>
        )}
      </AvalonSettingsField>
      <AvalonSettingsField name="name" label={AVALON_PROFILE_COPY.nameLabel}>
        {(ids) => (
          <Input
            id={ids.control}
            value={draft.displayName}
            maxLength={AVALON_PROFILE_NAME_MAX}
            onChange={(event) => set({ displayName: event.target.value })}
          />
        )}
      </AvalonSettingsField>
      <AvalonSettingsField
        name="tags"
        label={AVALON_PROFILE_COPY.tagsLabel}
        help={AVALON_PROFILE_COPY.tagsHint}
      >
        {(ids) => (
          <Input
            id={ids.control}
            value={draft.tags}
            onChange={(event) => set({ tags: event.target.value })}
          />
        )}
      </AvalonSettingsField>
      <AvalonSettingsField
        name="skills"
        label={AVALON_PROFILE_COPY.skillsLabel}
        help={AVALON_PROFILE_COPY.skillsHint}
      >
        {(ids) => (
          <Textarea
            id={ids.control}
            value={draft.skills}
            maxLength={AVALON_PROFILE_SKILLS_MAX}
            placeholder={AVALON_PROFILE_COPY.skillsExample}
            onChange={(event) => set({ skills: event.target.value })}
          />
        )}
      </AvalonSettingsField>
      {props.mine ? (
        <AvalonSettingsField
          name="talk"
          label={AVALON_PROFILE_COPY.talkLabel}
          help={AVALON_PROFILE_COPY.talkHint}
        >
          {(ids) => (
            <Textarea
              id={ids.control}
              value={draft.talkStyle}
              maxLength={AVALON_PROFILE_TALK_MAX}
              onChange={(event) => set({ talkStyle: event.target.value })}
            />
          )}
        </AvalonSettingsField>
      ) : null}
      <AvalonSettingsField name="hours" label={AVALON_PROFILE_COPY.hoursLabel}>
        {(ids) => (
          <div role="group" aria-labelledby={ids.label} className="flex flex-col gap-2">
            <div className="flex flex-wrap gap-1">
              {AVALON_DAY_LABELS.map((label, day) => (
                <Toggle
                  key={label}
                  size="sm"
                  variant="outline"
                  pressed={draft.days.includes(day)}
                  onPressedChange={(pressed) =>
                    set({
                      days: pressed
                        ? [...draft.days, day]
                        : draft.days.filter((held) => held !== day),
                    })
                  }
                >
                  {label}
                </Toggle>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <Input
                id={ids.control}
                type="time"
                aria-label="Starts"
                value={draft.start}
                disabled={draft.days.length === 0}
                onChange={(event) => set({ start: event.target.value })}
              />
              <span className="text-sm text-muted-foreground">to</span>
              <Input
                type="time"
                aria-label="Ends"
                value={draft.end}
                disabled={draft.days.length === 0}
                onChange={(event) => set({ end: event.target.value })}
              />
            </div>
          </div>
        )}
      </AvalonSettingsField>
      <AvalonSettingsField label={AVALON_PROFILE_COPY.timeZoneLabel}>
        {(ids) => (
          <AvalonTimeZoneCombobox
            id={ids.control}
            value={draft.timeZone}
            onChange={(timeZone) => set({ timeZone })}
          />
        )}
      </AvalonSettingsField>
      {props.mine ? (
        <AvalonSettingsField
          name="quiet"
          label={AVALON_PROFILE_COPY.quietLabel}
          help={`${avalonQuietSource(profile, props.holding, undefined, m, draft)}. ${m(AVALON_PROFILE_COPY.quietHint)}`}
        >
          {(ids) => (
            <div role="group" aria-labelledby={ids.label} className="flex items-center gap-2">
              <Input
                id={ids.control}
                type="time"
                aria-label="Quiet from"
                value={draft.quietFrom}
                onChange={(event) => set({ quietFrom: event.target.value })}
              />
              <span className="text-sm text-muted-foreground">to</span>
              <Input
                type="time"
                aria-label="Quiet until"
                value={draft.quietTo}
                onChange={(event) => set({ quietTo: event.target.value })}
              />
            </div>
          )}
        </AvalonSettingsField>
      ) : null}
    </AvalonSettingsFormDialog>
  );
}
