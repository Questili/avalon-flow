import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_BRIEFS,
  AVALON_CHECK_INS,
  AVALON_WEEKDAYS,
  avalonBriefHasDays,
  avalonBriefLine,
  avalonBriefTitle,
  avalonBriefTurnsOff,
  avalonCoveredLine,
  avalonCheckInTimeHelp,
  avalonBriefProblem,
  avalonBriefSave,
} from "@t3tools/client-runtime/avalon/avalonCheckIns";
import {
  avalonFormTyped,
  avalonWorkReadState,
} from "@t3tools/client-runtime/avalon/avalonWorkForms";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonBrief } from "@t3tools/contracts/avalonPulse";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import { useGT, useMessages } from "gt-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";

import { useSearchableSetting } from "../components/settings/settingsSearch";
import { Input } from "../components/ui/input";
import { Switch } from "../components/ui/switch";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { useAtomCommand } from "../state/use-atom-command";
import { avalonClient, refreshAvalonBriefs } from "./avalonClient";
import { AvalonReadProblem } from "./AvalonReadProblem";
import {
  AvalonSettingsField,
  AvalonSettingsFormDialog,
  useAvalonSettingsSave,
} from "./settings/AvalonSettingsControls";
import {
  AvalonSettingsLoading,
  AvalonSettingsRow,
  AvalonSettingsSection,
  AvalonSettingsStatus,
} from "./settings/AvalonSettingsLayout";

/**
 * The briefs this person receives, their own to set: when the morning brief comes, and whether
 * and when the afternoon check-in and evening summary do, or a teammate's own morning page.
 * Nothing shows for who receives none.
 */
export function AvalonBriefsSetting(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
}) {
  const query = { environmentId: props.environmentId, input: { orgId: props.orgId } };
  const atom = avalonClient.briefs(query);
  const result = useAtomValue(atom);
  const save = useAtomCommand(avalonClient.briefSave, { reportFailure: false });
  const saving = useAvalonSettingsSave();
  const [editing, setEditing] = useState<AvalonBrief | null>(null);
  const gt = useGT();
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const value = Option.getOrNull(AsyncResult.value(result));
  const read = avalonWorkReadState(result);
  // Try again was pressed here: the section stays, so focus it left has somewhere to be.
  const [retried, setRetried] = useState(false);
  const empty = value?.briefs.length === 0;
  // Who receives none has no section, unless Try again just found none; a refusal says so even
  // over briefs read before it.
  if (read._tag === "gone" || (empty && !retried && read._tag !== "refused")) return null;

  const change = async (opened: AvalonBrief, next: AvalonBrief) => {
    const ok = await saving.run(next.kind, AVALON_BRIEFS.failed, () =>
      save({ ...query, input: { orgId: props.orgId, ...avalonBriefSave(opened, next) } }),
    );
    refreshAvalonBriefs(props.environmentId, props.orgId);
    return ok;
  };

  return (
    <AvalonSettingsSection
      title={AVALON_BRIEFS.title}
      searchId={searchableSetting("avalon-my-check-ins").id}
      description={
        value === null
          ? AVALON_BRIEFS.detail
          : `${AVALON_BRIEFS.detail} ${AVALON_CHECK_INS.zone(value.zone)}`
      }
      problem={editing === null ? saving.problem : null}
    >
      {/* One frame from failure to rows, so focus Try again leaves there lands on the rows. */}
      <AvalonReadProblem
        environmentId={props.environmentId}
        state={value === null || read._tag === "refused" ? read : { _tag: "ready" }}
        words={{
          what: gt`Couldn't load your check-ins.`,
          loading: gt`Loading your check-ins…`,
          refused: gt`You can't see your check-ins here.`,
          help: null,
        }}
        onRetry={() => {
          setRetried(true);
          refreshAvalonBriefs(props.environmentId, props.orgId);
        }}
        placeholder={<AvalonSettingsLoading rows={2} />}
        className="gap-0"
      >
        {empty ? (
          <p className="px-2 py-1.5 text-sm text-muted-foreground">{gt`You don't get any check-ins.`}</p>
        ) : null}
        {value?.briefs.map((brief) => (
          <AvalonSettingsRow
            key={brief.kind}
            title={avalonBriefTitle(brief)}
            // The switch says on or off; the line says when.
            detail={avalonBriefLine({ ...brief, on: true }, undefined, m)}
            status={
              brief.on && avalonCoveredLine(brief) !== null ? (
                <AvalonSettingsStatus tone="quiet">
                  {AVALON_CHECK_INS.coveredToday}
                </AvalonSettingsStatus>
              ) : avalonBriefTurnsOff(brief) ? null : (
                // Yours to keep, but an owner can still switch it off in Check-ins: say so then.
                <AvalonSettingsStatus tone="quiet">
                  {brief.on ? AVALON_BRIEFS.alwaysOn : AVALON_BRIEFS.off}
                </AvalonSettingsStatus>
              )
            }
            openLabel={`${AVALON_BRIEFS.edit}: ${avalonBriefTitle(brief)}`}
            onOpen={() => setEditing(brief)}
            control={
              avalonBriefTurnsOff(brief) ? (
                <Switch
                  aria-label={`${avalonBriefTitle(brief)}: ${brief.on ? AVALON_BRIEFS.on : AVALON_BRIEFS.off}`}
                  checked={brief.on}
                  disabled={saving.busy !== null}
                  onCheckedChange={(on) => void change(brief, { ...brief, on })}
                />
              ) : null
            }
          />
        ))}
      </AvalonReadProblem>
      {editing === null || value === null ? null : (
        <BriefDialog
          brief={editing}
          zone={value.zone}
          onSave={(draft) => change(editing, draft)}
          onClose={() => setEditing(null)}
        />
      )}
    </AvalonSettingsSection>
  );
}

/** A brief's time, and the morning brief's days; it saves on Save. */
function BriefDialog(props: {
  readonly brief: AvalonBrief;
  readonly zone: string;
  readonly onSave: (brief: AvalonBrief) => Promise<boolean>;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const [opened] = useState(props.brief);
  const [draft, setDraft] = useState(props.brief);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <AvalonSettingsFormDialog
      title={avalonBriefTitle(draft)}
      description={[AVALON_CHECK_INS.zone(props.zone), avalonCoveredLine(draft)]
        .filter((line) => line !== null)
        .join(" ")}
      submitLabel={AVALON_BRIEFS.saveBrief}
      busy={busy}
      notReady={avalonBriefProblem(draft)}
      problem={failed ? AVALON_BRIEFS.failed : null}
      typed={avalonFormTyped(opened, draft)}
      onSubmit={() => {
        setBusy(true);
        setFailed(false);
        void props.onSave(draft).then((ok) => {
          setBusy(false);
          if (ok) props.onClose();
          else setFailed(true);
        });
      }}
      onClose={props.onClose}
    >
      <AvalonSettingsField
        label={AVALON_BRIEFS.time}
        help={avalonCheckInTimeHelp(
          draft,
          draft.on ? opened.at : draft.at,
          props.zone,
          undefined,
          m,
        )}
      >
        {(ids) => (
          <Input
            type="time"
            id={ids.control}
            nativeInput
            className="w-32"
            value={draft.at}
            onChange={(event) => setDraft({ ...draft, at: event.target.value })}
          />
        )}
      </AvalonSettingsField>
      {avalonBriefHasDays(draft.kind) ? (
        <AvalonSettingsField label={AVALON_BRIEFS.days}>
          {(ids) => (
            <ToggleGroup
              multiple
              variant="outline"
              size="sm"
              aria-labelledby={ids.label}
              value={draft.days.map(String)}
              onValueChange={(values) =>
                setDraft({ ...draft, days: values.map(Number).toSorted((a, b) => a - b) })
              }
            >
              {AVALON_WEEKDAYS.map(({ day, short }) => (
                <Toggle key={day} value={String(day)}>
                  {short}
                </Toggle>
              ))}
            </ToggleGroup>
          )}
        </AvalonSettingsField>
      ) : null}
    </AvalonSettingsFormDialog>
  );
}
