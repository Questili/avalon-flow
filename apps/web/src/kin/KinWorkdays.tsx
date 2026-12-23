import {
  KIN_WORKDAYS,
  kinWorkdaysDraftOf,
  kinWorkdaysInput,
  kinWorkdaysRead,
} from "@t3tools/client-runtime/kin/kinWorkdays";
import { KIN_COMPANY } from "@t3tools/client-runtime/kin/kinCompanyProfile";
import { KIN_WEEKDAYS } from "@t3tools/client-runtime/kin/kinCheckIns";
import { kinListSend } from "@t3tools/client-runtime/kin/kinLists";
import { KIN_SETTINGS_COPY } from "@t3tools/client-runtime/kin/kinSettingsSpread";
import { kinFormTyped } from "@t3tools/client-runtime/kin/kinWorkForms";
import type { KinCompanyProfile } from "@t3tools/contracts";
import { kinNow } from "@t3tools/client-runtime/kin/kinNow";
import { useLocale, useMessages } from "gt-react";
import { useState } from "react";

import { useSearchableSetting } from "../components/settings/settingsSearch";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Textarea } from "../components/ui/textarea";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { useAtomCommand } from "../state/use-atom-command";
import { kinClient } from "./kinClient";
import { KinSettingsField, KinSettingsFormDialog } from "./settings/KinSettingsControls";
import { KinSettingsFacts, KinSettingsSection } from "./settings/KinSettingsLayout";
import { kinHostConnected } from "./useKinHost";
import type { KinWorkTarget } from "./useKinWork";

type Props = KinWorkTarget & {
  readonly profile: KinCompanyProfile;
  readonly onRefresh: () => void;
};

/** Which days the company works, as Spaces count them. */
export function KinWorkdaysSection(props: Props & { readonly canEdit: boolean }) {
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const [editing, setEditing] = useState(false);
  const [now] = useState(kinNow);
  const read = kinWorkdaysRead(props.profile, now, m, useLocale());
  return (
    <>
      <KinSettingsSection
        title={m(KIN_WORKDAYS.title)}
        description={m(KIN_WORKDAYS.detail)}
        searchId={searchableSetting("kin-working-days").id}
        action={
          props.canEdit ? (
            <Button
              size="xs"
              variant="outline"
              aria-label={m(KIN_WORKDAYS.edit)}
              onClick={() => setEditing(true)}
            >
              {KIN_SETTINGS_COPY.edit}
            </Button>
          ) : undefined
        }
      >
        <KinSettingsFacts
          facts={[
            { label: m(KIN_WORKDAYS.off), value: read.off },
            { label: m(KIN_WORKDAYS.hours), value: read.hours },
            { label: m(KIN_WORKDAYS.holidays), value: read.holidays },
          ]}
        />
      </KinSettingsSection>
      {editing ? <WorkdaysDialog {...props} onClose={() => setEditing(false)} /> : null}
    </>
  );
}

function WorkdaysDialog(props: Props & { readonly onClose: () => void }) {
  const m = useMessages();
  const { environmentId, orgId, profile } = props;
  const set = useAtomCommand(kinClient.companyProfileSet, { reportFailure: false });
  const [opened] = useState(() => kinWorkdaysDraftOf(profile));
  const [draft, setDraft] = useState(opened);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const change = (typed: Partial<typeof draft>) => {
    setDraft({ ...draft, ...typed });
    setProblem(null);
  };
  const save = async () => {
    const checked = kinWorkdaysInput(orgId, profile, draft, m);
    setProblem(checked.ok ? null : checked.problem);
    if (!checked.ok) return;
    const { input } = checked;
    if (input === null) return props.onClose();
    setSaving(true);
    const outcome = await kinListSend({
      online: () => kinHostConnected(environmentId),
      send: () => set({ environmentId, input }),
    });
    setSaving(false);
    props.onRefresh();
    if (!outcome.ok) return setProblem(outcome.changed ? KIN_COMPANY.changed : outcome.problem);
    props.onClose();
  };
  return (
    <KinSettingsFormDialog
      title={m(KIN_WORKDAYS.edit)}
      description={m(KIN_WORKDAYS.later)}
      submitLabel={m(KIN_WORKDAYS.save)}
      busy={saving}
      problem={problem}
      typed={kinFormTyped(opened, draft)}
      onSubmit={() => void save()}
      onClose={props.onClose}
    >
      <KinSettingsField label={m(KIN_WORKDAYS.off)}>
        {(ids) => (
          <ToggleGroup
            multiple
            variant="outline"
            size="sm"
            className="flex-wrap"
            aria-labelledby={ids.label}
            disabled={saving}
            value={draft.daysOff.map(String)}
            onValueChange={(values) =>
              change({ daysOff: values.map(Number).toSorted((a, b) => a - b) })
            }
          >
            {KIN_WEEKDAYS.map(({ day, short, long }) => (
              <Toggle key={day} value={String(day)} aria-label={long}>
                {short}
              </Toggle>
            ))}
          </ToggleGroup>
        )}
      </KinSettingsField>
      <div className="grid grid-cols-2 gap-3">
        {(
          [
            ["from", KIN_WORKDAYS.opens],
            ["to", KIN_WORKDAYS.closes],
          ] as const
        ).map(([name, label]) => (
          <KinSettingsField key={name} label={m(label)}>
            {(ids) => (
              <Input
                id={ids.control}
                type="time"
                required
                value={draft[name]}
                disabled={saving}
                onChange={(event) => change({ [name]: event.target.value })}
              />
            )}
          </KinSettingsField>
        ))}
      </div>
      <KinSettingsField
        label={m(KIN_WORKDAYS.holidays)}
        help={`${m(KIN_WORKDAYS.holidaysHelp)} ${m(KIN_WORKDAYS.past)}`}
      >
        {(ids) => (
          <Textarea
            id={ids.control}
            rows={10}
            value={draft.holidays}
            placeholder={m(KIN_WORKDAYS.example)}
            disabled={saving}
            spellCheck={false}
            onChange={(event) => change({ holidays: event.target.value })}
          />
        )}
      </KinSettingsField>
    </KinSettingsFormDialog>
  );
}
