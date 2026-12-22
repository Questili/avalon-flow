import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_RULES_COPY,
  AVALON_RULES_NO_EDITS,
  createAvalonRulesEditor,
  avalonRulesProblem,
  avalonRulesRead,
  avalonRulesView,
  avalonRuleAdd,
  avalonRuleRemove,
  avalonRuleRows,
  avalonRuleSearch,
  avalonRuleSet,
  avalonRuleText,
  type AvalonRulesEditor,
  type AvalonRulesView,
} from "@t3tools/client-runtime/avalon/avalonRules";
import { AVALON_FORM_DISCARD } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AvalonMemoryRules } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { ChevronRightIcon, PencilIcon, PlusIcon, Trash2Icon, XIcon } from "lucide-react";
import { useId, useState, type KeyboardEvent } from "react";

import { Button } from "../../components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../../components/ui/collapsible";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import { namedClipboardTarget, useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { isMacPlatform } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useAtomCommand } from "../../state/use-atom-command";
import { AvalonConfirm } from "../AvalonConfirm";
import { AvalonGuideLink } from "../AvalonGuideLink";
import { useAvalonLeaveGuard } from "../AvalonFormDiscard";
import { useNowMinuteMs } from "../useAvalonClock";
import { avalonClient } from "../avalonClient";
import { AvalonGateView } from "../AvalonWorkParts";
import { useAvalonGate, useAvalonHostAt } from "../useAvalonHost";
import {
  AvalonSettingsEmpty,
  AvalonSettingsLoadFailed,
  AvalonSettingsLoading,
  AvalonSettingsPage,
  AvalonSettingsRow,
  AvalonSettingsSection,
} from "./AvalonSettingsLayout";
import type { AvalonSettingsTarget } from "./avalonSettingsTarget";

/** The standing rules every agent follows: the owner and co-owners read and change them. */
export function AvalonRulesPage(props: AvalonSettingsTarget) {
  const gate = useAvalonGate(
    avalonClient.memorySaveRules.permissionStateAtom(props.environmentId),
    props.environmentId,
  );
  return gate === null ? (
    <AvalonRulesBody {...props} />
  ) : (
    <AvalonGateView
      gate={gate}
      refused={{ title: AVALON_RULES_COPY.ownerOnly, detail: AVALON_RULES_COPY.ownerOnlyDetail }}
      label={AVALON_RULES_COPY.title}
    />
  );
}

function AvalonRulesBody({ environmentId, orgId }: AvalonSettingsTarget) {
  const rulesAtom = avalonClient.memoryRules({ environmentId, input: { orgId } });
  const result = useAtomValue(rulesAtom);
  const saveRules = useAtomCommand(avalonClient.memorySaveRules, { reportFailure: false });
  const [edits, setEdits] = useState(AVALON_RULES_NO_EDITS);
  const [editor] = useState(() =>
    createAvalonRulesEditor({
      orgId,
      device: "browser",
      save: (input) => saveRules({ environmentId, input }),
      update: setEdits,
      refresh: () => appAtomRegistry.refresh(rulesAtom),
    }),
  );
  // The question Save asked, until the owner answers it.
  const [asking, setAsking] = useState<AvalonRulesView["ask"]>(null);
  // What was last read stays up while it is read again, and the draft stays over it.
  const read = avalonRulesRead(result);
  // The minute clock moves "Changed just now" on while the page sits, one render a minute.
  const now = new Date(useNowMinuteMs());
  const host = useAvalonHostAt(environmentId);
  // The name the host signs the owner's own changes with; a host too old to say keeps the name.
  const myName =
    host._tag === "host" && host.probe._tag === "ready"
      ? (host.probe.orgs.me.find((entry) => entry.orgId === orgId)?.displayName ?? null)
      : null;
  const view = read === null ? null : avalonRulesView(read, edits, { now, me: myName });
  const dirty = view?.dirty === true;
  // Leaving with unsaved rules, by Settings' own menu, its close, a link or the tab, asks first.
  const leaveAsk = useAvalonLeaveGuard(dirty);

  if (read === null || view === null) {
    const problem = AsyncResult.isFailure(result)
      ? avalonRulesProblem(
          squashAtomCommandFailure(result),
          AVALON_RULES_COPY.loadFailed,
          "browser",
        )
      : null;
    return (
      <AvalonSettingsPage
        purpose={
          <>
            {AVALON_RULES_COPY.purpose} <AvalonGuideLink context="rules" />
          </>
        }
      >
        <AvalonSettingsSection>
          {problem === null ? (
            <AvalonSettingsLoading rows={4} />
          ) : problem.retry ? (
            <AvalonSettingsLoadFailed onRetry={() => appAtomRegistry.refresh(rulesAtom)}>
              {problem.text}
            </AvalonSettingsLoadFailed>
          ) : (
            <AvalonSettingsEmpty>
              <span role="alert">{problem.text}</span>
            </AvalonSettingsEmpty>
          )}
        </AvalonSettingsSection>
      </AvalonSettingsPage>
    );
  }

  const save = async (confirmed = false) => {
    if ((await editor.save(read, edits, confirmed)) === "ask") setAsking(view.ask);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const mac = isMacPlatform(navigator.platform);
    if (event.key.toLowerCase() !== "s" || !(mac ? event.metaKey : event.ctrlKey)) return;
    event.preventDefault();
    // A held key repeats; only a fresh press is the owner's Save, never one over unseen rules.
    if (event.repeat) return;
    void save();
  };
  return (
    <div className="contents" onKeyDown={onKeyDown}>
      <AvalonSettingsPage
        purpose={
          <>
            {AVALON_RULES_COPY.purpose} <AvalonGuideLink context="rules" />
          </>
        }
      >
        {view.changed === null ? null : (
          <AvalonRulesCurrent
            changed={view.changed}
            onTakeCurrent={() => editor.takeCurrent(read)}
          />
        )}
        <AvalonRulesEditorSection
          view={view}
          editor={editor}
          held={view.held}
          onSave={() => void save()}
        />
      </AvalonSettingsPage>
      <AvalonConfirm
        ask={asking === null ? null : { ...asking, destructive: true }}
        onConfirm={() => void save(true)}
        onClose={() => setAsking(null)}
      />
      {leaveAsk}
    </div>
  );
}

/** A rule being written: an existing one by its line, or a new one, over the text it started from. */
type AvalonRuleEditing = {
  readonly line: number | "new";
  readonly value: string;
  readonly before: string;
};

/** The rules, one per row, what is known about them, and Save pinned at the foot. */
function AvalonRulesEditorSection(props: {
  readonly view: AvalonRulesView;
  readonly editor: AvalonRulesEditor;
  readonly held: AvalonMemoryRules;
  readonly onSave: () => void;
}) {
  const { view, editor, held } = props;
  const statusId = useId();
  const [editing, setEditing] = useState<AvalonRuleEditing | null>(null);
  const [query, setQuery] = useState("");
  // Rules added on this visit: until saved, each has a × to take it out again.
  const [added, setAdded] = useState<ReadonlySet<string>>(new Set());
  const named = view.editorLabel !== AVALON_RULES_COPY.title;
  // While a rule is written, the list stands as it was, so emptying the field never drops its row.
  const rows = editing === null ? view.rows : avalonRuleRows(editing.before, held.text);
  const shown = view.searchable ? avalonRuleSearch(rows, query) : rows;
  const write = (next: AvalonRuleEditing) => {
    const was = avalonRuleText(editing?.value ?? "");
    if (next.line === "new" || added.has(was)) {
      const now = new Set(added);
      now.delete(was);
      now.add(avalonRuleText(next.value));
      setAdded(now);
    }
    setEditing(next);
    editor.type(
      held,
      next.line === "new"
        ? avalonRuleAdd(next.before, next.value)
        : avalonRuleSet(next.before, next.line, next.value),
    );
  };
  const discard = () => {
    if (editing === null) return;
    editor.type(held, editing.before);
    setEditing(null);
  };
  const adding =
    editing?.line === "new" ? (
      <AvalonRuleField
        editing={editing}
        onWrite={write}
        onDone={() => setEditing(null)}
        onDiscard={discard}
      />
    ) : null;
  const addRow =
    editing?.line === "new" || view.saving ? null : (
      <div className="flex min-h-10 items-center px-2 py-1">
        <Button
          size="xs"
          variant="ghost"
          onClick={() => setEditing({ line: "new", value: "", before: view.text })}
        >
          <PlusIcon />
          {AVALON_RULES_COPY.add}
        </Button>
      </div>
    );
  // A long list puts Add rule first, so adding never means scrolling to the end.
  const addFirst = view.searchable;
  return (
    <>
      {view.searchable ? (
        <Input
          type="search"
          aria-label={AVALON_RULES_COPY.search}
          placeholder={AVALON_RULES_COPY.search}
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
      ) : null}
      <AvalonSettingsSection
        {...(view.replacing !== null
          ? { title: view.replacing.title }
          : named
            ? { title: view.editorLabel }
            : {})}
        description={
          view.replacing !== null ? (
            <span role="alert">{view.replacing.detail}</span>
          ) : view.empty && editing === null ? (
            AVALON_RULES_COPY.empty
          ) : undefined
        }
        problem={view.tooLarge ?? view.problem?.text ?? null}
      >
        {addFirst ? (adding ?? addRow) : null}
        {shown.length === 0 && rows.length > 0 ? (
          <AvalonSettingsEmpty>{AVALON_RULES_COPY.noMatch}</AvalonSettingsEmpty>
        ) : null}
        {shown.map((row) =>
          editing !== null && editing.line === row.line ? (
            <AvalonRuleField
              key={row.line}
              editing={editing}
              onWrite={write}
              onDone={() => setEditing(null)}
              onDiscard={discard}
              onRemove={() => {
                editor.type(held, avalonRuleRemove(editing.before, row.line));
                setEditing(null);
              }}
            />
          ) : (
            <AvalonSettingsRow
              key={row.line}
              title={row.text}
              wrap
              control={
                view.saving ? null : (
                  <>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={AVALON_RULES_COPY.edit(row.text)}
                      onClick={() =>
                        setEditing({ line: row.line, value: row.text, before: view.text })
                      }
                    >
                      <PencilIcon />
                    </Button>
                    {row.fresh && added.has(row.text) ? (
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={AVALON_RULES_COPY.drop(row.text)}
                        onClick={() => editor.type(held, avalonRuleRemove(view.text, row.line))}
                      >
                        <XIcon />
                      </Button>
                    ) : null}
                  </>
                )
              }
            />
          ),
        )}
        {addFirst ? null : (adding ?? addRow)}
      </AvalonSettingsSection>
      {view.searchable ? (
        <p className="px-1 text-xs text-muted-foreground">
          {query.trim() === ""
            ? AVALON_RULES_COPY.all(rows.length)
            : AVALON_RULES_COPY.matching(shown.length, rows.length)}
        </p>
      ) : null}
      {view.examples.length === 0 || view.saving ? null : (
        <Collapsible>
          <CollapsibleTrigger className="group flex w-full items-center gap-2 rounded-md px-1 py-1 text-start text-sm font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
            <ChevronRightIcon
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground transition-transform group-data-panel-open:rotate-90 motion-reduce:transition-none"
            />
            {AVALON_RULES_COPY.examples}
            <span className="text-muted-foreground">{view.examples.length}</span>
          </CollapsibleTrigger>
          <CollapsiblePanel>
            <div className="pt-2">
              <AvalonSettingsSection>
                {view.examples.map((example) => (
                  <AvalonSettingsRow
                    key={example}
                    title={example}
                    wrap
                    control={
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={AVALON_RULES_COPY.addExample(example)}
                        onClick={() => {
                          setAdded(new Set(added).add(example));
                          editor.type(held, avalonRuleAdd(view.text, example));
                        }}
                      >
                        <PlusIcon />
                      </Button>
                    }
                  />
                ))}
              </AvalonSettingsSection>
            </div>
          </CollapsiblePanel>
        </Collapsible>
      )}
      {/* Held at the foot of Settings' scroller, so Save stays in reach however long the list. */}
      <div className="sticky bottom-0 z-10 -mt-6 flex min-h-8 items-center justify-end gap-3 border-t bg-background py-2">
        <p id={statusId} role="status" className="min-w-0 flex-1 text-xs text-muted-foreground">
          {view.status ?? view.facts[0] ?? null}
        </p>
        {/* Shown only with something to save, so an untouched page offers no dead button. */}
        {view.canSave || view.saving ? (
          <Button
            size="sm"
            disabled={view.saving}
            aria-describedby={statusId}
            onClick={() => {
              setEditing(null);
              props.onSave();
            }}
          >
            {view.saving ? AVALON_RULES_COPY.saving : view.saveLabel}
          </Button>
        ) : null}
      </div>
    </>
  );
}

/** One rule's field, in its row: Enter keeps it, Esc or × puts back what was there. */
function AvalonRuleField(props: {
  readonly editing: AvalonRuleEditing;
  readonly onWrite: (next: AvalonRuleEditing) => void;
  readonly onDone: () => void;
  readonly onDiscard: () => void;
  readonly onRemove?: () => void;
}) {
  const { editing } = props;
  return (
    <div className="flex min-h-12 items-center gap-2 px-3 py-2">
      <div className="min-w-0 flex-1">
        <Input
          autoFocus
          aria-label={AVALON_RULES_COPY.field}
          placeholder={AVALON_RULES_COPY.placeholder}
          value={editing.value}
          onChange={(event) => props.onWrite({ ...editing, value: event.currentTarget.value })}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              props.onDone();
            } else if (event.key === "Escape") {
              // The field's own Esc: Settings stays open.
              event.preventDefault();
              event.stopPropagation();
              props.onDiscard();
            }
          }}
        />
      </div>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={AVALON_RULES_COPY.discardEdit}
        onClick={props.onDiscard}
      >
        <XIcon />
      </Button>
      {props.onRemove === undefined ? null : (
        <Button
          size="icon-sm"
          variant="ghost-destructive"
          aria-label={AVALON_RULES_COPY.remove}
          onClick={props.onRemove}
        >
          <Trash2Icon />
        </Button>
      )}
    </div>
  );
}

/** After a save found the rules changed: the current rules, read-only, to copy from or take. */
function AvalonRulesCurrent(props: {
  readonly changed: NonNullable<AvalonRulesView["changed"]>;
  readonly onTakeCurrent: () => void;
}) {
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: namedClipboardTarget(AVALON_RULES_COPY.stale.current),
  });
  const [discarding, setDiscarding] = useState(false);
  const empty = props.changed.text.trim() === "";
  return (
    <AvalonSettingsSection
      plain
      title={AVALON_RULES_COPY.stale.title}
      description={<span role="alert">{AVALON_RULES_COPY.stale.detail(props.changed.who)}</span>}
    >
      {empty ? (
        <p className="px-1 text-sm text-muted-foreground">{AVALON_RULES_COPY.stale.emptyCurrent}</p>
      ) : (
        <Textarea
          aria-label={AVALON_RULES_COPY.stale.current}
          readOnly
          rows={8}
          value={props.changed.text}
        />
      )}
      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
        {empty ? null : (
          <Button size="sm" variant="outline" onClick={() => copyToClipboard(props.changed.text)}>
            {isCopied ? AVALON_RULES_COPY.stale.copied : AVALON_RULES_COPY.stale.copy}
          </Button>
        )}
        <Button size="sm" variant="outline" onClick={() => setDiscarding(true)}>
          {AVALON_RULES_COPY.stale.discard}
        </Button>
      </div>
      <AvalonConfirm
        ask={
          discarding
            ? {
                title: AVALON_FORM_DISCARD.title,
                detail: AVALON_RULES_COPY.stale.discardDetail,
                action: AVALON_FORM_DISCARD.discard,
                cancel: AVALON_FORM_DISCARD.keep,
                destructive: true,
              }
            : null
        }
        onConfirm={props.onTakeCurrent}
        onClose={() => setDiscarding(false)}
      />
    </AvalonSettingsSection>
  );
}
