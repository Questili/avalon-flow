import { useMessages } from "gt-react";
import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_COMPANY,
  AVALON_COMPANY_SETTINGS,
  avalonCompanyCountrySuggestion,
  avalonCompanyEditSections,
  avalonCompanyFirstFields,
  avalonCompanyNamed,
  avalonCompanyClash,
  avalonCompanyDraftEdit,
  avalonCompanyDraftOf,
  avalonCountryName,
  avalonDeviceRegion,
  avalonCompanyGroups,
  avalonCompanyInput,
  avalonCompanyRead,
  type AvalonCompanyDraft,
  type AvalonCompanyFieldId,
} from "@t3tools/client-runtime/avalon/avalonCompanyProfile";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_SETTINGS_COPY } from "@t3tools/client-runtime/avalon/avalonSettingsSpread";
import { avalonFormTyped } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { useAvalonOfflinePage } from "@t3tools/client-runtime/avalon/react/useAvalonConnectionWords";
import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AvalonCompanyProfile } from "@t3tools/contracts/avalonFinance";
import { PlusIcon } from "lucide-react";
import { useId, useRef, useState } from "react";

import { useSearchableSetting } from "../components/settings/settingsSearch";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import { Input } from "../components/ui/input";
import { Textarea } from "../components/ui/textarea";
import { toastManager } from "../components/ui/toast";
import { useAtomCommand } from "../state/use-atom-command";
import { readPreparedConnection } from "../state/session";
import { AvalonBrandSection } from "./AvalonBrand";
import { AvalonCompanyChangesRow } from "./AvalonCompanyChanges";
import { AvalonPromisesRow } from "./AvalonPromisesRow";
import { AvalonCompanyTextRow } from "./AvalonCompanyText";
import { AvalonCountryCombobox } from "./AvalonCountryCombobox";
import { AvalonTemplatesSection } from "./AvalonTemplates";
import { AvalonWorkdaysSection } from "./AvalonWorkdays";
import { avalonClient } from "./avalonClient";
import { AvalonSettingsField, AvalonSettingsFormDialog } from "./settings/AvalonSettingsControls";
import {
  AvalonSettingsEmpty,
  AvalonSettingsFacts,
  AvalonSettingsLoadFailed,
  AvalonSettingsLoading,
  AvalonSettingsRow,
  AvalonSettingsSection,
} from "./settings/AvalonSettingsLayout";
import { AvalonGateFailed } from "./AvalonWorkParts";
import { avalonHostKeptTarget, useAvalonGate, useAvalonHost } from "./useAvalonHost";
import {
  useAvalonCompanyProfile,
  useAvalonCompanySave,
  useAvalonCountryNeeded,
} from "./useAvalonCompany";
import type { AvalonWorkTarget } from "./useAvalonWork";

/**
 * The company's legal, tax and bank details, its brand, templates and data, as sections of
 * Settings → Company details, for whoever runs this Avalon and nobody else.
 */
export function AvalonCompanyProfileSettings() {
  const target = avalonHostKeptTarget(useAvalonHost());
  if (target === null) return <Notice>{AVALON_COMPANY.noAvalon.detail}</Notice>;
  return <Permitted environmentId={target.environmentId} orgId={target.orgId} />;
}

function Notice(props: { readonly children: string; readonly onRetry?: () => void }) {
  const searchableSetting = useSearchableSetting();
  return (
    <AvalonSettingsSection
      title={AVALON_COMPANY_SETTINGS.company}
      searchId={searchableSetting("company-details").id}
    >
      {props.onRetry === undefined ? (
        <AvalonSettingsEmpty>{props.children}</AvalonSettingsEmpty>
      ) : (
        <AvalonSettingsLoadFailed onRetry={props.onRetry}>
          {props.children}
        </AvalonSettingsLoadFailed>
      )}
    </AvalonSettingsSection>
  );
}

function Permitted(props: AvalonWorkTarget) {
  const m = useMessages();
  const offlinePage = useAvalonOfflinePage();
  const gate = useAvalonGate(
    avalonClient.companyRead.permissionStateAtom(props.environmentId),
    props.environmentId,
  );
  const { state, refresh } = useAvalonCompanyProfile(props, gate === null);
  const searchableSetting = useSearchableSetting();
  if (gate === "refused" || state._tag === "refused")
    return <Notice>{AVALON_COMPANY.onlyOwner.detail}</Notice>;
  if (gate === "offline") return <Notice>{m(offlinePage.detail)}</Notice>;
  if (gate === "failed")
    return (
      <AvalonSettingsSection
        title={AVALON_COMPANY_SETTINGS.company}
        searchId={searchableSetting("company-details").id}
      >
        <AvalonGateFailed className="px-4 py-3" />
      </AvalonSettingsSection>
    );
  if (state._tag === "loading") {
    return (
      <AvalonSettingsSection
        title={AVALON_COMPANY_SETTINGS.company}
        searchId={searchableSetting("company-details").id}
      >
        <AvalonSettingsLoading rows={4} />
      </AvalonSettingsSection>
    );
  }
  if (state._tag !== "ready") {
    const text =
      state._tag === "failed"
        ? avalonFailureText(state.cause, `${AVALON_COMPANY.loadFailed}.`, undefined, m)
        : `${AVALON_COMPANY.loadFailed}.`;
    return <Notice onRetry={refresh}>{text}</Notice>;
  }
  return <Profile {...props} profile={state.value} onRefresh={refresh} />;
}

function Profile(
  props: AvalonWorkTarget & {
    readonly profile: AvalonCompanyProfile;
    readonly onRefresh: () => void;
  },
) {
  const { environmentId, orgId, profile } = props;
  const canEdit = useAtomValue(avalonClient.companyProfileSet.permissionAtom(environmentId));
  const searchableSetting = useSearchableSetting();
  const [editing, setEditing] = useState(false);
  const m = useMessages();
  const waiting = useAvalonCountryNeeded(props);
  const [company, tax, bank] = avalonCompanyRead(profile);
  const facts = (section: typeof company) =>
    (section?.rows ?? []).map((row) => ({
      label: m(row.label),
      ...(row.missing && row.id === "country" && waiting
        ? { attention: m(AVALON_COMPANY.countryRequired) }
        : row.missing && row.id === "legalName" && !avalonCompanyNamed(profile)
          ? { attention: m(AVALON_COMPANY.nameNeeded) }
          : {}),
      value: row.missing ? (
        <span className="text-muted-foreground">{row.value}</span>
      ) : row.id === "country" ? (
        avalonCountryName(row.value)
      ) : (
        row.value
      ),
    }));
  const companyFacts = [...facts(company), ...facts(tax)];
  // No way to be paid at all reads as one "Bank account" fact, not a Not set per field.
  const bankFacts = (bank?.rows ?? []).every((row) => row.missing) ? [] : facts(bank);
  // No legal name yet: the one job here is to fill these in.
  const blank = (company?.rows ?? []).every((row) => row.id !== "legalName" || row.missing);
  return (
    <>
      <AvalonSettingsSection
        title={AVALON_COMPANY_SETTINGS.company}
        description={AVALON_COMPANY_SETTINGS.companyDetail}
        searchId={searchableSetting("company-details").id}
        action={
          canEdit ? (
            <Button
              size="xs"
              variant={blank ? "default" : "outline"}
              onClick={() => setEditing(true)}
            >
              {blank ? AVALON_COMPANY_SETTINGS.add : AVALON_SETTINGS_COPY.edit}
            </Button>
          ) : undefined
        }
      >
        <AvalonSettingsFacts
          facts={[
            ...(companyFacts.length === 0
              ? [
                  {
                    label: AVALON_COMPANY_SETTINGS.legalName,
                    value: (
                      <span className="text-muted-foreground">
                        {AVALON_COMPANY_SETTINGS.notSet}
                      </span>
                    ),
                  },
                ]
              : companyFacts),
            ...(bankFacts.length === 0
              ? [
                  {
                    label: AVALON_COMPANY_SETTINGS.bank,
                    value: (
                      <span className="text-muted-foreground">
                        {AVALON_COMPANY_SETTINGS.notSet}
                      </span>
                    ),
                  },
                ]
              : bankFacts),
          ]}
        />
      </AvalonSettingsSection>
      <AvalonWorkdaysSection {...props} canEdit={canEdit} />
      <AvalonBrandSection {...props} profile={profile} onRefresh={props.onRefresh} />
      <AvalonTemplatesSection environmentId={environmentId} orgId={orgId} />
      {editing ? <ProfileDialog {...props} onClose={() => setEditing(false)} /> : null}
    </>
  );
}

/** The same form over whatever needs a detail, such as a page about to go out. */
export function AvalonCompanyDetailsDialog(
  props: AvalonWorkTarget & {
    /** `saved` once something was sent, so what stands under it can be read again. */
    readonly onClose: (saved: boolean) => void;
  },
) {
  const { environmentId, orgId, onClose } = props;
  const { state, refresh } = useAvalonCompanyProfile(props, true);
  const saved = useRef(false);
  if (state._tag !== "ready") return null;
  return (
    <ProfileDialog
      environmentId={environmentId}
      orgId={orgId}
      profile={state.value}
      onRefresh={() => {
        saved.current = true;
        refresh();
      }}
      onClose={() => onClose(saved.current)}
    />
  );
}

/** Every detail in one form, in the order an invoice needs them. */
function ProfileDialog(
  props: AvalonWorkTarget & {
    readonly profile: AvalonCompanyProfile;
    readonly onRefresh: () => void;
    readonly onClose: () => void;
  },
) {
  const { orgId, profile } = props;
  const saveOver = useAvalonCompanySave(props);
  const waiting = useAvalonCountryNeeded(props);
  const region = avalonDeviceRegion();
  const [base, setBase] = useState(profile);
  const [draft, setDraft] = useState<AvalonCompanyDraft>(() =>
    avalonCompanyDraftOf(profile, region, waiting),
  );
  const [dirtyFrom, setDirtyFrom] = useState(draft);
  const [problems, setProblems] = useState<Readonly<Partial<Record<AvalonCompanyFieldId, string>>>>(
    {},
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [all, setAll] = useState(false);
  const m = useMessages();
  const first = all ? null : avalonCompanyFirstFields(profile, draft, m);
  const save = async () => {
    if (!avalonFormTyped(avalonCompanyDraftOf(base), draft)) return props.onClose();
    setProblem(null);
    setProblems({});
    setSaving(true);
    const done = await saveOver({
      base,
      draft,
      live: profile,
      draftOf: avalonCompanyDraftOf,
      groups: avalonCompanyGroups,
      check: (latest, typed) => avalonCompanyInput(orgId, latest, typed),
      saved: (one) => avalonCompanyClash(one, m),
      m,
    });
    setSaving(false);
    if (done._tag === "invalid") {
      const { problems } = done.checked;
      // A problem is never left behind the fold.
      if (first?.some((field) => problems[field.id] !== undefined) !== true) setAll(true);
      return setProblems(problems);
    }
    props.onRefresh();
    if (done._tag === "clash") {
      setBase(done.base);
      setDirtyFrom(avalonCompanyDraftOf(done.base));
      setDraft(done.draft);
      setAll(true);
    }
    if (done._tag !== "saved") return setProblem(done.problem);
    if (done.note !== null) toastManager.add({ type: "info", title: m(done.note) });
    props.onClose();
  };
  const suggestion = avalonCompanyCountrySuggestion(draft, region, waiting);
  return (
    <AvalonSettingsFormDialog
      title={
        avalonCompanyNamed(profile)
          ? AVALON_COMPANY_SETTINGS.editTitle
          : m(AVALON_COMPANY.firstTitle)
      }
      submitLabel={AVALON_COMPANY_SETTINGS.save}
      busy={saving}
      problem={problem}
      typed={avalonFormTyped(dirtyFrom, draft)}
      onSubmit={() => void save()}
      onClose={props.onClose}
    >
      {(first === null
        ? avalonCompanyEditSections(profile, draft)
        : [{ title: null, fields: first }]
      ).map((section) => (
        <fieldset key={section.title} className="flex flex-col gap-3">
          {section.title === null ? null : (
            <legend className="pb-2 text-xs font-medium text-muted-foreground">
              {section.title}
            </legend>
          )}
          {section.fields.map((field) => {
            if (field.choice)
              return (
                <AvalonCompanyChoice
                  key={field.id}
                  label={m(field.label)}
                  checked={draft[field.id] !== ""}
                  disabled={saving}
                  onChange={(checked) => setDraft(avalonCompanyDraftEdit(draft, field.id, checked))}
                />
              );
            const fieldProblem = problems[field.id];
            const help =
              fieldProblem === undefined ? (
                field.id === "country" && first === null ? (
                  waiting ? (
                    m(AVALON_COMPANY.countryRequired)
                  ) : (
                    AVALON_COMPANY_SETTINGS.countryHelp
                  )
                ) : undefined
              ) : (
                <span className="text-destructive-foreground">{fieldProblem}</span>
              );
            return (
              <AvalonSettingsField key={field.id} label={m(field.label)} help={help}>
                {(ids) => {
                  const shared = {
                    id: ids.control,
                    value: draft[field.id],
                    placeholder: field.placeholder,
                    disabled: saving || (field.id === "taxNumber" && draft.notRegistered !== ""),
                    "aria-invalid": fieldProblem !== undefined,
                  };
                  return (
                    <>
                      {field.id === "country" ? (
                        <AvalonCountryCombobox
                          id={ids.control}
                          value={draft.country}
                          placeholder={field.placeholder}
                          disabled={saving}
                          invalid={fieldProblem !== undefined}
                          onChange={(country) =>
                            setDraft(avalonCompanyDraftEdit(draft, "country", country))
                          }
                        />
                      ) : field.multiline ? (
                        <Textarea
                          {...shared}
                          rows={3}
                          onChange={(event) =>
                            setDraft(avalonCompanyDraftEdit(draft, field.id, event.target.value))
                          }
                        />
                      ) : (
                        <Input
                          {...shared}
                          type={field.day ? "date" : undefined}
                          autoComplete="off"
                          spellCheck={false}
                          autoCapitalize={field.code ? "characters" : undefined}
                          onChange={(event) =>
                            setDraft(avalonCompanyDraftEdit(draft, field.id, event.target.value))
                          }
                        />
                      )}
                      {field.id === "country" && suggestion !== null ? (
                        <div>
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            disabled={saving}
                            onClick={() => setDraft(suggestion.accept())}
                          >
                            {suggestion.label}
                          </Button>
                        </div>
                      ) : null}
                    </>
                  );
                }}
              </AvalonSettingsField>
            );
          })}
        </fieldset>
      ))}
      {first === null ? null : (
        <Button
          type="button"
          size="xs"
          variant="ghost"
          className="self-start"
          disabled={saving}
          onClick={() => setAll(true)}
        >
          <PlusIcon />
          {m(AVALON_COMPANY.moreDetails)}
        </Button>
      )}
    </AvalonSettingsFormDialog>
  );
}

function AvalonCompanyChoice(props: {
  readonly label: string;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <Checkbox
        id={id}
        checked={props.checked}
        disabled={props.disabled}
        onCheckedChange={(checked) => props.onChange(checked === true)}
      />
      <label htmlFor={id} className="cursor-pointer text-sm text-foreground">
        {props.label}
      </label>
    </div>
  );
}

/** Download everything: the owner and co-owners. The zip streams over HTTP straight to disk. */
export function AvalonCompanyExportSection(props: AvalonWorkTarget) {
  const m = useMessages();
  const { environmentId, orgId } = props;
  const allowed = useAtomValue(avalonClient.exportLink.permissionAtom(environmentId));
  const link = useAtomCommand(avalonClient.exportLink, { reportFailure: false });
  const [state, setState] = useState<"idle" | "preparing" | "started">("idle");
  const [problem, setProblem] = useState<string | null>(null);
  const readable = useAtomValue(avalonClient.companyRead.permissionAtom(environmentId));
  if (!allowed && !readable) return null;
  const download = async () => {
    setState("preparing");
    setProblem(null);
    const failed = (cause: unknown) => {
      setState("idle");
      setProblem(avalonFailureText(cause, AVALON_COMPANY.export.failed, undefined, m));
    };
    const connection = readPreparedConnection(environmentId);
    if (connection === null) return failed(null);
    const result = await link({ environmentId, input: { orgId } });
    if (result._tag === "Failure") return failed(squashAtomCommandFailure(result));
    const url = resolveAssetUrl(connection.httpBaseUrl, result.value.url);
    if (url === null) return failed(null);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.rel = "noreferrer";
    anchor.click();
    setState("started");
  };
  return (
    <AvalonSettingsSection title={AVALON_COMPANY.export.title} problem={problem}>
      {readable ? (
        <>
          <AvalonPromisesRow {...props} />
          <AvalonCompanyChangesRow {...props} />
          <AvalonCompanyTextRow {...props} />
        </>
      ) : null}
      {allowed ? (
        <AvalonSettingsRow
          title={AVALON_COMPANY_SETTINGS.exportRow}
          wrap
          detail={
            <>
              {state === "started" ? (
                <span role="status">{AVALON_COMPANY.export.started}</span>
              ) : (
                `${AVALON_COMPANY_SETTINGS.exportDetail} ${m(AVALON_COMPANY.export.leaves)}`
              )}
              <span className="mt-1 block">{m(AVALON_COMPANY.export.closing)}</span>
            </>
          }
          control={
            <Button
              size="sm"
              variant="outline"
              disabled={state === "preparing"}
              onClick={() => void download()}
            >
              {state === "preparing"
                ? AVALON_COMPANY.export.preparing
                : AVALON_COMPANY.export.action}
            </Button>
          }
        />
      ) : null}
    </AvalonSettingsSection>
  );
}
