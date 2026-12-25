import { useAtomValue } from "@effect/atom-react";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_PROFILE_COPY,
  AVALON_QUIET_NOTIFICATIONS,
  avalonDraftQuietHours,
  avalonMayEditProfile,
  avalonProfileChanges,
  avalonProfileDraft,
  avalonQuietLine,
  avalonQuietSource,
  avalonSetQuietOn,
  type AvalonProfileDraft,
  type AvalonProfileHolding,
} from "@t3tools/client-runtime/avalon/avalonProfiles";
import { avalonFormTyped } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AvalonPersonProfile } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react";
import { useId, useState } from "react";

import { useSearchableSetting } from "../../components/settings/settingsSearch";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { Switch } from "../../components/ui/switch";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useAtomCommand } from "../../state/use-atom-command";
import { avalonClient } from "../avalonClient";
import { useAvalonFormOpen } from "../avalonOverlayParts";
import { useAvalonProfiles } from "../avalonPictures";
import { useAvalonMe } from "../useAvalonMe";
import { useAvalonWorkZone } from "../useAvalonWork";
import { AvalonSettingsField, AvalonSettingsFormDialog } from "./AvalonSettingsControls";
import {
  AvalonSettingsLoading,
  AvalonSettingsRow,
  AvalonSettingsSection,
} from "./AvalonSettingsLayout";
import type { AvalonSettingsTarget } from "./avalonSettingsTarget";

/**
 * The quiet hours that silence this person's alerts and whose they are; opened in place to change.
 */
export function AvalonQuietHoursSetting(props: AvalonSettingsTarget) {
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const [editing, setEditing] = useAvalonFormOpen();
  const { zone } = useAvalonWorkZone(props);
  const me = useAvalonMe(props.environmentId, props.orgId);
  const allowed = useAtomValue(avalonClient.profileUpdate.permissionAtom(props.environmentId));
  const result = useAvalonProfiles(props.environmentId, props.orgId);
  const held = result === null ? null : Option.getOrNull(AsyncResult.value(result));
  const profile = held?.profiles.find((one) => one.personId === me) ?? null;
  if (me === null || held === null || profile === null)
    return result !== null && AsyncResult.isFailure(result) ? null : (
      <AvalonSettingsSection title={AVALON_QUIET_NOTIFICATIONS.title}>
        <AvalonSettingsLoading rows={1} />
      </AvalonSettingsSection>
    );
  const holding: AvalonProfileHolding = {
    companyQuiet: held.quietHours,
    companyZone: zone,
    isOwner: held.ownerPersonId === me,
  };
  const editable =
    allowed &&
    avalonMayEditProfile({
      viewerPersonId: me,
      ownerPersonId: held.ownerPersonId,
      personId: me,
      canEdit: profile.canEdit,
    });
  return (
    <AvalonSettingsSection title={AVALON_QUIET_NOTIFICATIONS.title}>
      <AvalonSettingsRow
        searchId={searchableSetting("avalon-quiet-hours").id}
        title={avalonQuietLine(profile, holding, undefined, m)}
        detail={m(AVALON_QUIET_NOTIFICATIONS.arrive)}
        wrap
        {...(editable
          ? {
              openLabel: AVALON_QUIET_NOTIFICATIONS.change,
              onOpen: () => setEditing(true),
            }
          : {})}
      />
      {editable && editing ? (
        <AvalonQuietHoursDialog
          {...props}
          profile={profile}
          holding={holding}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </AvalonSettingsSection>
  );
}

function AvalonQuietHoursDialog(
  props: AvalonSettingsTarget & {
    readonly profile: AvalonPersonProfile;
    readonly holding: AvalonProfileHolding;
    readonly onClose: () => void;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const switchId = useId();
  const { environmentId, orgId } = props;
  const update = useAtomCommand(avalonClient.profileUpdate, { reportFailure: false });
  const [opened] = useState(() => ({ profile: props.profile, holding: props.holding }));
  const [initial] = useState<AvalonProfileDraft>(() =>
    avalonProfileDraft(opened.profile, opened.holding),
  );
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const holding: AvalonProfileHolding = {
    ...opened.holding,
    companyZone: props.holding.companyZone ?? null,
  };

  const set = (change: Pick<Partial<AvalonProfileDraft>, "quietFrom" | "quietTo">) => {
    setDraft((current) => ({ ...current, ...change }));
    setProblem(null);
  };

  const setQuietOn = (on: boolean) => {
    setDraft((current) => avalonSetQuietOn(current, on));
    setProblem(null);
  };

  const save = async () => {
    const checked = avalonProfileChanges(opened.profile, draft, {
      ...opened.holding,
      mine: true,
    });
    if (!checked.ok) return setProblem(checked.problem);
    const { quietHours } = checked.changes;
    if (quietHours === undefined) return props.onClose();
    setBusy(true);
    setProblem(null);
    const outcome = await update({
      environmentId,
      input: { orgId, personId: opened.profile.personId, quietHours },
    });
    setBusy(false);
    if (!AsyncResult.isSuccess(outcome))
      return setProblem(
        avalonFailureText(
          squashAtomCommandFailure(outcome),
          AVALON_PROFILE_COPY.failed,
          undefined,
          m,
        ),
      );
    appAtomRegistry.refresh(avalonClient.profiles({ environmentId, input: { orgId } }));
    props.onClose();
  };

  return (
    <AvalonSettingsFormDialog
      title={AVALON_PROFILE_COPY.quietLabel}
      submitLabel={AVALON_PROFILE_COPY.save}
      busy={busy}
      problem={problem}
      typed={avalonFormTyped(avalonDraftQuietHours(initial), avalonDraftQuietHours(draft))}
      onSubmit={() => void save()}
      onClose={props.onClose}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-0.5">
          <Label htmlFor={switchId}>{m(AVALON_PROFILE_COPY.quietOn)}</Label>
          <p className="text-pretty text-xs text-muted-foreground">
            {m(AVALON_PROFILE_COPY.quietHint)}
          </p>
        </div>
        <Switch
          id={switchId}
          checked={draft.quietOn}
          disabled={busy}
          onCheckedChange={setQuietOn}
        />
      </div>
      {draft.quietOn ? (
        <AvalonSettingsField
          name="quiet"
          label={avalonQuietSource(opened.profile, holding, undefined, m, draft)}
        >
          {(ids) => (
            <div role="group" aria-labelledby={ids.label} className="flex items-center gap-2">
              <Input
                id={ids.control}
                type="time"
                aria-label={gt`Quiet from`}
                value={draft.quietFrom}
                disabled={busy}
                onChange={(event) => set({ quietFrom: event.target.value })}
              />
              <span className="text-sm text-muted-foreground">{gt`to`}</span>
              <Input
                type="time"
                aria-label={gt`Quiet until`}
                value={draft.quietTo}
                disabled={busy}
                onChange={(event) => set({ quietTo: event.target.value })}
              />
            </div>
          )}
        </AvalonSettingsField>
      ) : null}
    </AvalonSettingsFormDialog>
  );
}
