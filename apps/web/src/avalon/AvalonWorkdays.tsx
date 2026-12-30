import {
  AVALON_WORKDAYS,
  avalonWorkdaysDraftOf,
  avalonWorkdaysGroups,
  avalonWorkdaysInput,
  avalonWorkdaysLabels,
  avalonWorkdaysRead,
} from "@t3tools/client-runtime/avalon/avalonWorkdays";
import { AVALON_WEEKDAYS } from "@t3tools/client-runtime/avalon/avalonCheckIns";
import { AVALON_SETTINGS_COPY } from "@t3tools/client-runtime/avalon/avalonSettingsSpread";
import {
  AVALON_FORM_MERGED,
  avalonFormTyped,
} from "@t3tools/client-runtime/avalon/avalonWorkForms";
import type { AvalonCompanyProfile } from "@t3tools/contracts/avalonFinance";
import { avalonNow } from "@t3tools/client-runtime/avalon/avalonNow";
import { useLocale, useMessages } from "gt-react";
import { useState } from "react";

import { useSearchableSetting } from "../components/settings/settingsSearch";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Textarea } from "../components/ui/textarea";
import { toastManager } from "../components/ui/toast";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { AvalonSettingsField, AvalonSettingsFormDialog } from "./settings/AvalonSettingsControls";
import { AvalonSettingsFacts, AvalonSettingsSection } from "./settings/AvalonSettingsLayout";
import { useAvalonCompanySave } from "./useAvalonCompany";
import type { AvalonWorkTarget } from "./useAvalonWork";

type Props = AvalonWorkTarget & {
  readonly profile: AvalonCompanyProfile;
  readonly onRefresh: () => void;
};

/** Which days the company works, as Spaces count them. */
export function AvalonWorkdaysSection(props: Props & { readonly canEdit: boolean }) {
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const [editing, setEditing] = useState(false);
  const [now] = useState(avalonNow);
  const read = avalonWorkdaysRead(props.profile, now, m, useLocale());
  return (
    <>
      <AvalonSettingsSection
        title={m(AVALON_WORKDAYS.title)}
        description={m(AVALON_WORKDAYS.detail)}
        searchId={searchableSetting("avalon-working-days").id}
        action={
          props.canEdit ? (
            <Button
              size="xs"
              variant="outline"
              aria-label={m(AVALON_WORKDAYS.edit)}
              onClick={() => setEditing(true)}
            >
              {AVALON_SETTINGS_COPY.edit}
            </Button>
          ) : undefined
        }
      >
        <AvalonSettingsFacts
          facts={[
            { label: m(AVALON_WORKDAYS.off), value: read.off },
            { label: m(AVALON_WORKDAYS.hours), value: read.hours },
            { label: m(AVALON_WORKDAYS.holidays), value: read.holidays },
          ]}
        />
      </AvalonSettingsSection>
      {editing ? <WorkdaysDialog {...props} onClose={() => setEditing(false)} /> : null}
    </>
  );
}

function WorkdaysDialog(props: Props & { readonly onClose: () => void }) {
  const m = useMessages();
  const { orgId, profile } = props;
  const saveOver = useAvalonCompanySave(props);
  const [base, setBase] = useState(profile);
  const opened = avalonWorkdaysDraftOf(base);
  const [draft, setDraft] = useState(opened);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const change = (typed: Partial<typeof draft>) => {
    setDraft({ ...draft, ...typed });
    setProblem(null);
  };
  const save = async () => {
    if (!avalonFormTyped(opened, draft)) return props.onClose();
    setProblem(null);
    setSaving(true);
    const done = await saveOver({
      base,
      draft,
      live: profile,
      draftOf: avalonWorkdaysDraftOf,
      groups: avalonWorkdaysGroups,
      check: (latest, typed) => avalonWorkdaysInput(orgId, latest, typed, m),
      saved: (one) => ({ live: avalonWorkdaysDraftOf(one), labels: avalonWorkdaysLabels(m) }),
      m,
    });
    setSaving(false);
    if (done._tag === "invalid") return setProblem(done.checked.problem);
    props.onRefresh();
    if (done._tag === "clash") {
      setBase(done.base);
      setDraft(done.draft);
    }
    if (done._tag !== "saved") return setProblem(done.problem);
    if (done.merged) toastManager.add({ type: "success", title: m(AVALON_FORM_MERGED) });
    props.onClose();
  };
  return (
    <AvalonSettingsFormDialog
      title={m(AVALON_WORKDAYS.edit)}
      description={m(AVALON_WORKDAYS.later)}
      submitLabel={m(AVALON_WORKDAYS.save)}
      busy={saving}
      problem={problem}
      typed={avalonFormTyped(opened, draft)}
      onSubmit={() => void save()}
      onClose={props.onClose}
    >
      <AvalonSettingsField label={m(AVALON_WORKDAYS.off)}>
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
            {AVALON_WEEKDAYS.map(({ day, short, long }) => (
              <Toggle key={day} value={String(day)} aria-label={long}>
                {short}
              </Toggle>
            ))}
          </ToggleGroup>
        )}
      </AvalonSettingsField>
      <div className="grid grid-cols-2 gap-3">
        {(
          [
            ["from", AVALON_WORKDAYS.opens],
            ["to", AVALON_WORKDAYS.closes],
          ] as const
        ).map(([name, label]) => (
          <AvalonSettingsField key={name} label={m(label)}>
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
          </AvalonSettingsField>
        ))}
      </div>
      <AvalonSettingsField
        label={m(AVALON_WORKDAYS.holidays)}
        help={`${m(AVALON_WORKDAYS.holidaysHelp)} ${m(AVALON_WORKDAYS.past)}`}
      >
        {(ids) => (
          <Textarea
            id={ids.control}
            rows={10}
            value={draft.holidays}
            placeholder={m(AVALON_WORKDAYS.example)}
            disabled={saving}
            spellCheck={false}
            onChange={(event) => change({ holidays: event.target.value })}
          />
        )}
      </AvalonSettingsField>
    </AvalonSettingsFormDialog>
  );
}
