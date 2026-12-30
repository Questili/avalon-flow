import { useAtomValue } from "@effect/atom-react";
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
  type AvalonProfileHolding,
} from "@t3tools/client-runtime/avalon/avalonProfiles";
import { avalonFormTyped } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import type { AvalonPersonProfile, AvalonPersonQuietHours } from "@t3tools/contracts/avalonPeople";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useSearchableSetting } from "../../components/settings/settingsSearch";
import { Input } from "../../components/ui/input";
import { Switch } from "../../components/ui/switch";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useAtomCommand } from "../../state/use-atom-command";
import { avalonClient } from "../avalonClient";
import { useAvalonFormOpen } from "../avalonOverlayParts";
import { useAvalonProfiles } from "../avalonPictures";
import { useAvalonMe } from "../useAvalonMe";
import { useAvalonWorkZone } from "../useAvalonWork";
import {
  AvalonSettingsField,
  AvalonSettingsFormDialog,
  useAvalonSettingsSave,
} from "./AvalonSettingsControls";
import {
  AvalonSettingsLoading,
  AvalonSettingsRow,
  AvalonSettingsSection,
} from "./AvalonSettingsLayout";
import type { AvalonSettingsTarget } from "./avalonSettingsTarget";

/**
 * The quiet hours that silence this person's alerts and whose they are. The switch saves at once;
 * while they are on, the row opens their times.
 */
export function AvalonQuietHoursSetting(props: AvalonSettingsTarget) {
  const { environmentId, orgId } = props;
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const [editing, setEditing] = useAvalonFormOpen();
  const saving = useAvalonSettingsSave();
  const update = useAtomCommand(avalonClient.profileUpdate, { reportFailure: false });
  // What was sent stands in for what was read until a read that began after its save comes in, so an
  // earlier save's late answer never puts back an older value.
  const [sent, setSent] = useState<{
    readonly quiet: AvalonPersonQuietHours;
    readonly saved: boolean;
  } | null>(null);
  // A form cancelled after its save failed takes that failure with it.
  const [dismissed, setDismissed] = useState(false);
  // The host keeps no times while quiet hours are off, so turning them back on brings these back.
  const [last, setLast] = useState<AvalonPersonQuietHours | null>(null);
  const { zone } = useAvalonWorkZone(props);
  const me = useAvalonMe(environmentId, orgId);
  const allowed = useAtomValue(avalonClient.profileUpdate.permissionAtom(environmentId));
  const result = useAvalonProfiles(environmentId, orgId);
  const held = result === null ? null : Option.getOrNull(AsyncResult.value(result));
  const read = held?.profiles.find((one) => one.personId === me) ?? null;
  if (me === null || held === null || read === null)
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
  if (sent?.saved === true && result?._tag === "Success" && !result.waiting) setSent(null);
  const profile = sent === null ? read : { ...read, quietHours: sent.quiet };
  const draft = avalonProfileDraft(profile, holding);
  const editable =
    allowed &&
    avalonMayEditProfile({
      viewerPersonId: me,
      ownerPersonId: held.ownerPersonId,
      personId: me,
      canEdit: read.canEdit,
    });

  const busy = saving.busy !== null;
  const save = async (quietHours: AvalonPersonQuietHours) => {
    if (busy) return false;
    setDismissed(false);
    setSent({ quiet: quietHours, saved: false });
    const ok = await saving.run("quiet", AVALON_PROFILE_COPY.failed, () =>
      update({ environmentId, input: { orgId, personId: me, quietHours } }),
    );
    if (ok) appAtomRegistry.refresh(avalonClient.profiles({ environmentId, input: { orgId } }));
    setSent(ok ? { quiet: quietHours, saved: true } : null);
    return ok;
  };
  const turn = (on: boolean) => {
    if (busy) return;
    if (!on) setLast({ from: draft.quietFrom, to: draft.quietTo });
    const from = on && last !== null ? { ...draft, quietFrom: last.from, quietTo: last.to } : draft;
    void save(avalonDraftQuietHours(avalonSetQuietOn(from, on)));
  };

  return (
    <AvalonSettingsSection
      title={AVALON_QUIET_NOTIFICATIONS.title}
      problem={editing || dismissed ? null : saving.problem}
    >
      <AvalonSettingsRow
        searchId={searchableSetting("avalon-quiet-hours").id}
        title={avalonQuietLine(profile, holding, undefined, m)}
        detail={m(AVALON_QUIET_NOTIFICATIONS.arrive)}
        wrap
        {...(editable
          ? {
              control: (
                <Switch
                  aria-label={AVALON_QUIET_NOTIFICATIONS.title}
                  checked={draft.quietOn}
                  disabled={busy}
                  onCheckedChange={turn}
                />
              ),
            }
          : {})}
        {...(editable && draft.quietOn
          ? {
              openLabel: AVALON_QUIET_NOTIFICATIONS.change,
              onOpen: () => {
                if (!busy) setEditing(true);
              },
            }
          : {})}
      />
      {editable && editing ? (
        <AvalonQuietTimesDialog
          profile={profile}
          holding={holding}
          busy={busy}
          problem={saving.problem}
          onSave={save}
          onClose={() => {
            setDismissed(true);
            setEditing(false);
          }}
        />
      ) : null}
    </AvalonSettingsSection>
  );
}

/** When quiet hours start and end; it saves on Save. */
function AvalonQuietTimesDialog(props: {
  readonly profile: AvalonPersonProfile;
  readonly holding: AvalonProfileHolding;
  readonly busy: boolean;
  readonly problem: string | null;
  readonly onSave: (quiet: AvalonPersonQuietHours) => Promise<boolean>;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { busy } = props;
  const [opened] = useState(() => ({ profile: props.profile, holding: props.holding }));
  const [initial] = useState(() => avalonProfileDraft(opened.profile, opened.holding));
  const [draft, setDraft] = useState(initial);
  const [tried, setTried] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const set = (change: { readonly quietFrom?: string; readonly quietTo?: string }) => {
    setDraft((current) => ({ ...current, ...change }));
    setProblem(null);
    setTried(false);
  };

  const save = async () => {
    const checked = avalonProfileChanges(opened.profile, draft, { ...opened.holding, mine: true });
    if (!checked.ok) return setProblem(checked.problem);
    const { quietHours } = checked.changes;
    if (quietHours === undefined) return props.onClose();
    setTried(true);
    if (await props.onSave(quietHours)) props.onClose();
  };

  return (
    <AvalonSettingsFormDialog
      title={AVALON_PROFILE_COPY.quietLabel}
      submitLabel={AVALON_PROFILE_COPY.save}
      busy={busy}
      // Equal times are how the host holds "off", which is the switch's to say.
      notReady={
        draft.quietFrom !== "" && draft.quietFrom === draft.quietTo
          ? gt`Choose two different times.`
          : null
      }
      problem={problem ?? (tried ? props.problem : null)}
      typed={avalonFormTyped(avalonDraftQuietHours(initial), avalonDraftQuietHours(draft))}
      onSubmit={() => void save()}
      onClose={props.onClose}
    >
      <AvalonSettingsField
        name="quiet"
        label={avalonQuietSource(
          opened.profile,
          { ...opened.holding, companyZone: props.holding.companyZone ?? null },
          undefined,
          m,
          draft,
        )}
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
    </AvalonSettingsFormDialog>
  );
}
