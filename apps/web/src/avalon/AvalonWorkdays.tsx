import {
  AVALON_WORKDAYS,
  avalonWorkdaysDraftOf,
  avalonWorkdaysInput,
  avalonWorkdaysRead,
} from "@t3tools/client-runtime/avalon/avalonWorkdays";
import { AVALON_COMPANY } from "@t3tools/client-runtime/avalon/avalonCompanyProfile";
import { AVALON_WEEKDAYS } from "@t3tools/client-runtime/avalon/avalonCheckIns";
import { avalonListSend } from "@t3tools/client-runtime/avalon/avalonLists";
import { AVALON_SETTINGS_COPY } from "@t3tools/client-runtime/avalon/avalonSettingsSpread";
import { avalonFormTyped, rebaseAvalonDraft } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import type { AvalonCompanyProfile } from "@t3tools/contracts/avalonFinance";
import { avalonNow } from "@t3tools/client-runtime/avalon/avalonNow";
import { useLocale, useMessages } from "gt-react";
import { useState } from "react";

import { useSearchableSetting } from "../components/settings/settingsSearch";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Textarea } from "../components/ui/textarea";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { useAtomCommand } from "../state/use-atom-command";
import { avalonClient } from "./avalonClient";
import { AvalonSettingsField, AvalonSettingsFormDialog } from "./settings/AvalonSettingsControls";
import { AvalonSettingsFacts, AvalonSettingsSection } from "./settings/AvalonSettingsLayout";
import { avalonHostConnected } from "./useAvalonHost";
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
  const { environmentId, orgId, profile } = props;
  const set = useAtomCommand(avalonClient.companyProfileSet, { reportFailure: false });
  const [opened, setOpened] = useState(() => avalonWorkdaysDraftOf(profile));
  const [draft, setDraft] = useState(opened);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const change = (typed: Partial<typeof draft>) => {
    setDraft({ ...draft, ...typed });
    setProblem(null);
  };
  const save = async () => {
    if (!avalonFormTyped(opened, draft)) return props.onClose();
    const moved = rebaseAvalonDraft(opened, draft, avalonWorkdaysDraftOf(profile));
    if (moved.changed) {
      setOpened(moved.opened);
      setDraft(moved.draft);
      return setProblem(AVALON_COMPANY.changed);
    }
    const checked = avalonWorkdaysInput(orgId, profile, draft, m);
    setProblem(checked.ok ? null : checked.problem);
    if (!checked.ok) return;
    const { input } = checked;
    if (input === null) return props.onClose();
    setSaving(true);
    const outcome = await avalonListSend({
      online: () => avalonHostConnected(environmentId),
      send: () => set({ environmentId, input }),
    });
    setSaving(false);
    props.onRefresh();
    if (!outcome.ok) return setProblem(outcome.changed ? AVALON_COMPANY.changed : outcome.problem);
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
