import {
  AVALON_MAIL_RULE_DRAFT as COPY,
  AVALON_MAIL_RULE_KINDS,
  avalonMailRuleNewOffered,
  type AvalonMailRuleMailbox,
  type AvalonMailRuleDraftField,
} from "@t3tools/client-runtime/avalon/avalonMailRuleDraft";
import {
  AVALON_MAIL_RULES,
  avalonMailRuleListsAfterTurnOn,
} from "@t3tools/client-runtime/avalon/avalonMailRules";
import { makeAvalonMailRulesHooks } from "@t3tools/client-runtime/avalon/react/avalonMailRulesHooks";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonMailRule } from "@t3tools/contracts/avalonMailRules";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useMessages } from "gt-react";
import { BotIcon, ChevronRightIcon, ListChecksIcon, MailIcon, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../../components/ui/collapsible";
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

const { useMailRulePermissions, useMailRuleForm } = makeAvalonMailRulesHooks(avalonHookApp);

/**
 * Settings' New rule: the button and its form, for the owner level only. On a mailbox's page the
 * mailbox is fixed; on the list of every mailbox's rules the form asks which one.
 */
export function AvalonMailRuleNew(
  props: Target & {
    readonly connectionId?: string;
    /** The company mailboxes that are on: to choose from, or with `connectionId` that one alone. */
    readonly mailboxes: ReadonlyArray<AvalonMailRuleMailbox> | undefined;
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

/** One of the form's three steps: its mark, and a line down to the next. */
function Step(props: {
  readonly icon: LucideIcon;
  readonly title: string;
  readonly last?: boolean;
  readonly children: ReactNode;
}) {
  const Icon = props.icon;
  return (
    <li className="flex gap-3">
      <span aria-hidden className="flex flex-col items-center">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
          <Icon className="size-4" />
        </span>
        {props.last === true ? null : <span className="w-px flex-1 bg-border" />}
      </span>
      <div className={`flex min-w-0 flex-1 flex-col gap-3${props.last === true ? "" : " pb-6"}`}>
        <h3 className="flex min-h-8 items-center text-sm font-semibold">{props.title}</h3>
        {props.children}
      </div>
    </li>
  );
}

/** A choice from a short list, such as the mailbox or the agent. */
function Choice(props: {
  readonly id?: string;
  readonly label?: string;
  readonly options: ReadonlyArray<{ readonly value: string; readonly label: string }>;
  readonly value: string | null;
  readonly placeholder: string;
  readonly disabled: boolean;
  readonly invalid: boolean;
  readonly onChange: (value: string | null) => void;
}) {
  return (
    <Select
      items={props.options}
      value={props.value}
      onValueChange={(value) => props.onChange(value)}
    >
      <SelectTrigger
        id={props.id}
        aria-label={props.label}
        disabled={props.disabled}
        aria-invalid={props.invalid}
      >
        <SelectValue placeholder={props.placeholder} />
      </SelectTrigger>
      <SelectPopup>
        {props.options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

function RuleDialog(
  props: Target & {
    readonly connectionId?: string;
    readonly mailboxes?: ReadonlyArray<AvalonMailRuleMailbox> | undefined;
    /** Set for Edit: the rule whose filters and instruction the form changes. */
    readonly editing?: AvalonMailRule;
    readonly onClose: () => void;
  },
) {
  const { environmentId, editing } = props;
  const m = useMessages();
  const form = useMailRuleForm(props, {
    connectionId: props.connectionId,
    mailboxes: props.mailboxes,
    editing,
    resolve: m,
  });
  const { draft, edit, problems, saving } = form;

  const submit = async () => {
    const rule = await form.submit();
    if (rule === null) return;
    for (const input of avalonMailRuleListsAfterTurnOn(rule))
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
      {...(editing === undefined ? {} : { description: m(COPY.editDescription) })}
      submitLabel={m(editing === undefined ? COPY.submit : COPY.editSubmit)}
      busy={saving}
      notReady={form.notReady}
      problem={form.problem}
      typed={form.typed}
      onSubmit={() => void submit()}
      onClose={props.onClose}
    >
      {draft.retired === true ? (
        <Alert variant="warning">
          <AlertDescription>{m(COPY.retired)}</AlertDescription>
        </Alert>
      ) : null}
      <ol className="flex flex-col">
        <Step icon={MailIcon} title={m(COPY.steps.when)}>
          {form.mailboxes === null ? null : (
            <AvalonSettingsField
              name="connectionId"
              label={m(COPY.mailbox)}
              help={help("connectionId", undefined)}
            >
              {(ids) => (
                <Choice
                  id={ids.control}
                  options={(form.mailboxes ?? []).map((one) => ({
                    value: one.connectionId,
                    label: one.name,
                  }))}
                  value={draft.connectionId}
                  placeholder={m(COPY.mailboxChoose)}
                  disabled={saving}
                  invalid={problems.connectionId !== undefined}
                  onChange={(value) => edit("connectionId", value)}
                />
              )}
            </AvalonSettingsField>
          )}
          <AvalonSettingsField
            name="from"
            label={m(COPY.from)}
            help={help("from", m(COPY.fromHelp))}
          >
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
          <Collapsible open={form.more} onOpenChange={form.setMore}>
            <CollapsibleTrigger className="group flex min-h-8 items-center gap-1.5 rounded-md text-start text-sm font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
              <ChevronRightIcon
                aria-hidden
                className="size-4 shrink-0 text-muted-foreground transition-transform group-data-panel-open:rotate-90 motion-reduce:transition-none"
              />
              {m(
                draft.kinds.length === 0
                  ? COPY.moreFilters
                  : COPY.moreFiltersOn(draft.kinds.length),
              )}
            </CollapsibleTrigger>
            <CollapsiblePanel>
              <div className="pt-2">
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
                              onCheckedChange={(checked) => form.toggleKind(kind, checked === true)}
                            />
                            {m(COPY.kindNames[kind])}
                          </label>
                        </li>
                      ))}
                    </ul>
                  )}
                </AvalonSettingsField>
              </div>
            </CollapsiblePanel>
          </Collapsible>
        </Step>
        <Step icon={BotIcon} title={m(COPY.steps.agent)}>
          {editing !== undefined ? (
            <p className="text-sm text-foreground">
              {form.keptLead?.name ?? AVALON_MAIL_RULES.goneLead}
            </p>
          ) : form.leads.length === 0 ? null : (
            <div data-avalon-field="agentId" className="flex flex-col gap-1.5">
              <Choice
                label={m(COPY.lead)}
                options={form.leads.map((lead) => ({ value: lead.agentId, label: lead.name }))}
                value={form.agentId}
                placeholder={m(COPY.leadChoose)}
                disabled={saving}
                invalid={problems.agentId !== undefined}
                onChange={(value) => edit("agentId", value)}
              />
              <p className="text-xs text-muted-foreground">{help("agentId", m(COPY.leadHelp))}</p>
            </div>
          )}
        </Step>
        <Step icon={ListChecksIcon} title={m(COPY.steps.do)} last>
          <div data-avalon-field="what" className="flex flex-col gap-1.5">
            <Textarea
              rows={3}
              aria-label={m(COPY.what)}
              value={draft.what}
              placeholder={m(COPY.whatPlaceholder)}
              disabled={saving}
              aria-invalid={problems.what !== undefined}
              onChange={(event) => edit("what", event.target.value)}
            />
            <p className="text-xs text-muted-foreground">{help("what", m(COPY.whatHelp))}</p>
          </div>
        </Step>
      </ol>
    </AvalonSettingsFormDialog>
  );
}
