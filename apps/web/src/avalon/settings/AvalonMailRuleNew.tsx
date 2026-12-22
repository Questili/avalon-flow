import {
  AVALON_MAIL_RULE_DRAFT as COPY,
  AVALON_MAIL_RULE_KINDS,
  avalonMailRuleDraftCheck,
  avalonMailRuleDraftOf,
  avalonMailRuleEmptyDraft,
  avalonMailRuleNewOffered,
  type AvalonMailRuleMailbox,
  type AvalonMailRuleDraft,
  type AvalonMailRuleDraftField,
} from "@t3tools/client-runtime/avalon/avalonMailRuleDraft";
import { avalonMailRuleListsAfterTurnOn } from "@t3tools/client-runtime/avalon/avalonMailRules";
import { makeAvalonMailRulesHooks } from "@t3tools/client-runtime/avalon/react/avalonMailRulesHooks";
import { avalonFormTyped } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import type { EnvironmentId, AvalonMailRule, AvalonOrgId } from "@t3tools/contracts";
import { useMessages } from "gt-react";
import { useState, type ReactNode } from "react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Textarea } from "../../components/ui/textarea";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { avalonClient } from "../avalonClient";
import { avalonHookApp } from "../avalonHookApp";
import { AvalonSettingsField, AvalonSettingsFormDialog } from "./AvalonSettingsControls";

type Target = { readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId };

const { useMailRulePermissions, useMailRuleLeads, useMailRuleSends } =
  makeAvalonMailRulesHooks(avalonHookApp);

/**
 * Settings' New rule: the button and its form, for the owner level only. On a mailbox's page the
 * mailbox is fixed; on the list of every mailbox's rules the form asks which one.
 */
export function AvalonMailRuleNew(
  props: Target & {
    readonly connectionId?: string;
    /** The company mailboxes to choose from when `connectionId` isn't given. */
    readonly mailboxes?: ReadonlyArray<AvalonMailRuleMailbox>;
    readonly size?: "xs" | "sm";
  },
) {
  const m = useMessages();
  const { can } = useMailRulePermissions(props.environmentId);
  const [open, setOpen] = useState(false);
  if (!can.create || !avalonMailRuleNewOffered(props)) return null;
  return (
    <>
      <Button size={props.size ?? "xs"} variant="outline" onClick={() => setOpen(true)}>
        {m(COPY.newRule)}
      </Button>
      {open ? <RuleDialog {...props} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** A rule's Edit: the New rule form filled in, keeping the rule's mailbox and lead. */
export function AvalonMailRuleEdit(
  props: Target & {
    readonly rule: AvalonMailRule;
    readonly disabled?: boolean;
    readonly size?: "xs" | "sm";
  },
) {
  const m = useMessages();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        size={props.size ?? "xs"}
        variant="outline"
        disabled={props.disabled}
        onClick={() => setOpen(true)}
      >
        {m(COPY.edit)}
      </Button>
      {open ? (
        <RuleDialog
          environmentId={props.environmentId}
          orgId={props.orgId}
          editing={props.rule}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

function RuleDialog(
  props: Target & {
    readonly connectionId?: string;
    readonly mailboxes?: ReadonlyArray<{ readonly connectionId: string; readonly name: string }>;
    /** Set for Edit: the rule whose filters, instruction and limit the form changes. */
    readonly editing?: AvalonMailRule;
    readonly onClose: () => void;
  },
) {
  const { environmentId, orgId, editing } = props;
  const m = useMessages();
  const leads = useMailRuleLeads(props, editing === undefined).filter(
    (lead) => lead.retired === undefined,
  );
  const sends = useMailRuleSends(props);
  const mailboxes = props.mailboxes ?? [];
  const [tapId] = useState(() => sends.newId());
  const [initial] = useState<AvalonMailRuleDraft>(() =>
    editing === undefined
      ? avalonMailRuleEmptyDraft(
          props.connectionId ?? (mailboxes.length === 1 ? mailboxes[0]!.connectionId : null),
        )
      : avalonMailRuleDraftOf(editing),
  );
  const [draft, setDraft] = useState(initial);
  const [problems, setProblems] = useState<
    Readonly<Partial<Record<AvalonMailRuleDraftField, string>>>
  >({});
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // One active lead needs no choosing.
  const agentId = draft.agentId ?? (leads.length === 1 ? leads[0]!.agentId : null);

  const edit = <K extends keyof AvalonMailRuleDraft>(field: K, value: AvalonMailRuleDraft[K]) => {
    setDraft((current) => ({ ...current, [field]: value }));
    if (field in problems)
      setProblems((current) => {
        const next = { ...current };
        delete next[field as AvalonMailRuleDraftField];
        return next;
      });
  };

  const submit = async () => {
    setProblem(null);
    const checked = avalonMailRuleDraftCheck(orgId, { ...draft, agentId }, m);
    if (!checked.ok) return setProblems(checked.problems);
    setProblems({});
    setSaving(true);
    const outcome =
      editing === undefined
        ? await sends.create(checked.input, tapId, m)
        : await sends.update(editing.ruleId, checked.input, m);
    setSaving(false);
    if (!outcome.ok) return setProblem(outcome.problem);
    for (const input of avalonMailRuleListsAfterTurnOn(outcome.rule))
      appAtomRegistry.refresh(avalonClient.mailRules({ environmentId, input }));
    props.onClose();
  };

  const help = (field: AvalonMailRuleDraftField, quiet: ReactNode) =>
    problems[field] === undefined ? (
      quiet
    ) : (
      <span className="text-destructive-foreground">{problems[field]}</span>
    );

  return (
    <AvalonSettingsFormDialog
      title={m(editing === undefined ? COPY.title : COPY.editTitle)}
      description={m(editing === undefined ? COPY.description : COPY.editDescription)}
      submitLabel={m(editing === undefined ? COPY.submit : COPY.editSubmit)}
      busy={saving}
      notReady={editing === undefined && leads.length === 0 ? m(COPY.noLeads) : null}
      problem={problem}
      typed={avalonFormTyped(initial, draft)}
      onSubmit={() => void submit()}
      onClose={props.onClose}
    >
      {draft.retired === true ? (
        <Alert variant="warning">
          <AlertDescription>{m(COPY.retired)}</AlertDescription>
        </Alert>
      ) : null}
      {editing === undefined && props.connectionId === undefined ? (
        <AvalonSettingsField
          name="connectionId"
          label={m(COPY.mailbox)}
          help={help("connectionId", undefined)}
        >
          {(ids) => (
            <Select
              items={mailboxes.map((one) => ({ value: one.connectionId, label: one.name }))}
              value={draft.connectionId}
              onValueChange={(value) => edit("connectionId", value as string | null)}
            >
              <SelectTrigger
                id={ids.control}
                disabled={saving}
                aria-invalid={problems.connectionId !== undefined}
              >
                <SelectValue placeholder={m(COPY.mailboxChoose)} />
              </SelectTrigger>
              <SelectPopup>
                {mailboxes.map((one) => (
                  <SelectItem key={one.connectionId} value={one.connectionId}>
                    {one.name}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          )}
        </AvalonSettingsField>
      ) : null}
      {editing !== undefined || leads.length === 0 ? null : (
        <AvalonSettingsField
          name="agentId"
          label={m(COPY.lead)}
          help={help("agentId", m(COPY.leadHelp))}
        >
          {(ids) => (
            <Select
              items={leads.map((lead) => ({ value: lead.agentId, label: lead.name }))}
              value={agentId}
              onValueChange={(value) => edit("agentId", value as string | null)}
            >
              <SelectTrigger
                id={ids.control}
                disabled={saving}
                aria-invalid={problems.agentId !== undefined}
              >
                <SelectValue placeholder={m(COPY.leadChoose)} />
              </SelectTrigger>
              <SelectPopup>
                {leads.map((lead) => (
                  <SelectItem key={lead.agentId} value={lead.agentId}>
                    {lead.name}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          )}
        </AvalonSettingsField>
      )}
      <AvalonSettingsField name="from" label={m(COPY.from)} help={help("from", m(COPY.fromHelp))}>
        {(ids) => (
          <Input
            id={ids.control}
            value={draft.from}
            placeholder={m(COPY.fromPlaceholder)}
            disabled={saving}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={problems.from !== undefined}
            onChange={(event) => edit("from", event.target.value)}
          />
        )}
      </AvalonSettingsField>
      <AvalonSettingsField
        name="subjectHas"
        label={m(COPY.subject)}
        help={help("subjectHas", m(COPY.subjectHelp))}
      >
        {(ids) => (
          <Textarea
            id={ids.control}
            rows={2}
            value={draft.subjectHas}
            disabled={saving}
            aria-invalid={problems.subjectHas !== undefined}
            onChange={(event) => edit("subjectHas", event.target.value)}
          />
        )}
      </AvalonSettingsField>
      <label className="flex min-h-9 items-center gap-2 text-sm text-foreground">
        <Checkbox
          checked={draft.withFile}
          disabled={saving}
          onCheckedChange={(checked) => edit("withFile", checked === true)}
        />
        {m(COPY.withFile)}
      </label>
      <AvalonSettingsField
        name="kinds"
        label={m(COPY.kinds)}
        help={help("kinds", m(COPY.kindsHelp))}
      >
        {(ids) => (
          <ul aria-labelledby={ids.label} className="flex flex-col">
            {AVALON_MAIL_RULE_KINDS.map((kind) => (
              <li key={kind}>
                <label className="flex min-h-8 items-center gap-2 text-sm text-foreground">
                  <Checkbox
                    checked={draft.kinds.includes(kind)}
                    disabled={saving}
                    onCheckedChange={(checked) =>
                      edit(
                        "kinds",
                        checked === true
                          ? [...draft.kinds, kind]
                          : draft.kinds.filter((one) => one !== kind),
                      )
                    }
                  />
                  {m(COPY.kindNames[kind])}
                </label>
              </li>
            ))}
          </ul>
        )}
      </AvalonSettingsField>
      <AvalonSettingsField name="what" label={m(COPY.what)} help={help("what", m(COPY.whatHelp))}>
        {(ids) => (
          <Textarea
            id={ids.control}
            rows={3}
            value={draft.what}
            disabled={saving}
            aria-invalid={problems.what !== undefined}
            onChange={(event) => edit("what", event.target.value)}
          />
        )}
      </AvalonSettingsField>
    </AvalonSettingsFormDialog>
  );
}
