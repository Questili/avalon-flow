import { useMessages } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_THIS_PHONE_COPY } from "@t3tools/client-runtime/avalon/avalonDevice";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import {
  AVALON_RULES_COPY,
  AVALON_RULES_NO_EDITS,
  createAvalonRulesEditor,
  avalonRulesProblem,
  avalonRulesRead,
  avalonRulesView,
  avalonRuleAdd,
  avalonRuleRemove,
  avalonRuleLine,
  avalonRuleRows,
  avalonRuleSearch,
  avalonRuleSet,
  avalonRuleText,
  type AvalonRuleEditing,
  type AvalonRuleRow,
  type AvalonRulesEditor,
  type AvalonRulesView,
} from "@t3tools/client-runtime/avalon/avalonRules";
import { AVALON_FORM_DISCARD } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonMemoryRules } from "@t3tools/contracts/avalonMemory";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useEffect, useState } from "react";
import { AccessibilityInfo, Platform, Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { SymbolView } from "../../components/ui/AppSymbol";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { RowPressable } from "../../components/ui/RowPressable";
import { useNowMinuteMs } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsRow } from "../settings/components/SettingsRow";
import { AvalonGuideLink } from "./components/AvalonGuideLink";
import {
  AvalonGateView,
  AvalonFoldSection,
  AvalonWorkFrame,
  AvalonWorkStaleNotice,
  AvalonWorkTextField,
  useAvalonAskBeforeDiscard,
} from "./components/AvalonWorkPieces";
import { avalonClient } from "./state/avalonClient";
import { avalonReadDisplay } from "./state/avalonFormLatch";
import { useAvalonListPull } from "./components/useAvalonListPull";
import { useAvalonGate, useAvalonHostAt } from "./state/useAvalonHost";

export type AvalonRulesParams = { readonly environmentId: string; readonly orgId: string };

interface AvalonRulesTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
}

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);

type RulesResult = AsyncResult.AsyncResult<AvalonMemoryRules, unknown>;
// Read only by an owner or co-owner's session; anyone else asks the host nothing.
const noRulesAtom: Atom.Atom<RulesResult> = Atom.make(AsyncResult.initial());

/** Settings' way in, for the owner and co-owners: absent for everyone else. */
export function AvalonRulesSettingsRow(props: AvalonRulesTarget) {
  const navigation = useNavigation();
  const allowed = useAtomValue(avalonClient.memorySaveRules.permissionAtom(props.environmentId));
  if (!allowed) return null;
  return (
    <SettingsRow
      labelWholeWords
      icon="list.bullet"
      label={AVALON_RULES_COPY.title}
      onPress={() => navigation.navigate("AvalonRules", props)}
    />
  );
}

/** The standing rules every agent follows: the owner and co-owners read and change them. */
export function AvalonRulesScreen({ route }: StaticScreenProps<AvalonRulesParams>) {
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  if (environmentId === null || orgId === null)
    return (
      <AvalonWorkFrame title={AVALON_RULES_COPY.title} onBack={() => navigation.goBack()}>
        <EmptyState
          variant="plain"
          title="This link doesn't open anything"
          detail="Open Standing rules from Settings."
        />
      </AvalonWorkFrame>
    );
  return <AvalonRulesBody environmentId={environmentId} orgId={orgId} />;
}

function AvalonRulesBody({ environmentId, orgId }: AvalonRulesTarget) {
  const navigation = useNavigation();
  const gate = useAvalonGate(
    avalonClient.memorySaveRules.permissionStateAtom(environmentId),
    environmentId,
  );
  const rulesAtom = avalonClient.memoryRules({ environmentId, input: { orgId } });
  const result = useAtomValue(gate === null ? rulesAtom : noRulesAtom);
  const refresh = () => appAtomRegistry.refresh(rulesAtom);
  const pull = useAvalonListPull(result.waiting, refresh);
  const saveRules = useAtomCommand(avalonClient.memorySaveRules, { reportFailure: false });
  const [edits, setEdits] = useState(AVALON_RULES_NO_EDITS);
  const [editing, setEditing] = useState<AvalonRuleEditing | null>(null);
  const [query, setQuery] = useState("");
  const [editor] = useState(() =>
    createAvalonRulesEditor({
      orgId,
      device: "phone",
      save: (input) => saveRules({ environmentId, input }),
      update: setEdits,
      refresh,
    }),
  );
  // What was last read stays up while it is read again, and the draft stays over it.
  const read = avalonRulesRead(result);
  // The minute clock moves "Changed just now" on while the screen sits, one render a minute.
  const now = new Date(useNowMinuteMs());
  const host = useAvalonHostAt(environmentId);
  // The name the host signs the owner's own changes with; a host too old to say keeps the name.
  const myName =
    host._tag === "host" && host.probe._tag === "ready"
      ? (host.probe.orgs.me.find((entry) => entry.orgId === orgId)?.displayName ?? null)
      : null;
  const view = read === null ? null : avalonRulesView(read, edits, { now, me: myName });
  const link = avalonHostLink(host);
  const display = avalonReadDisplay({
    hasData: read !== null && view !== null,
    failed: AsyncResult.isFailure(result) && (view === null || view.replacing === null),
    link,
  });
  // Kept while saving too: a save that fails or finds the rules changed leaves the draft here.
  const guarded = view !== null && view.dirty;
  const searchable = view !== null && (view.searchable || query.trim() !== "");
  useAvalonAskBeforeDiscard(guarded);

  const save = async (confirmed = false) => {
    if (read === null || view === null) return;
    setEditing(null);
    const ask = view.ask;
    if ((await editor.save(read, edits, confirmed)) !== "ask" || ask === null) return;
    Dialog.alert(
      ask.title,
      ask.detail,
      [
        { text: AVALON_FORM_DISCARD.keep, style: "cancel" },
        {
          text: ask.action,
          style: "destructive",
          onPress: () => void save(true),
        },
      ],
      { cancelable: true },
    );
  };

  return (
    <AvalonWorkFrame
      title={AVALON_RULES_COPY.title}
      form
      guardBack={guarded}
      showTop={
        view?.problem?.text ??
        view?.replacing?.detail ??
        (view?.changed === null ? null : AVALON_RULES_COPY.stale.title)
      }
      onBack={() => navigation.goBack()}
      {...(gate === null ? { pull } : {})}
      {...(searchable
        ? {
            search: {
              placement: "top",
              compactToolbar: false,
              value: query,
              onChangeText: setQuery,
              placeholder: AVALON_RULES_COPY.search,
              closeAccessibilityLabel: "Close search",
              clearAccessibilityLabel: "Clear search",
            },
          }
        : {})}
      {...(view === null || !(view.canSave || view.saving)
        ? {}
        : {
            confirm: {
              label: view.saving ? AVALON_RULES_COPY.saving : view.saveLabel,
              onPress: () => void save(),
              loading: view.saving,
            },
          })}
    >
      {gate !== null ? (
        <AvalonGateView
          gate={gate}
          refused={{
            title: AVALON_RULES_COPY.ownerOnly,
            detail: AVALON_RULES_COPY.ownerOnlyDetail,
          }}
          label={AVALON_RULES_COPY.title}
        />
      ) : read === null || view === null ? (
        AsyncResult.isFailure(result) ? (
          <AvalonRulesLoadFailed result={result} onRetry={refresh} />
        ) : display.kind === "offline" ? (
          <AvalonGateView
            gate="offline"
            refused={{
              title: AVALON_RULES_COPY.ownerOnly,
              detail: AVALON_RULES_COPY.ownerOnlyDetail,
            }}
            label={AVALON_RULES_COPY.title}
          />
        ) : (
          <View
            className="items-center py-6"
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel={AVALON_RULES_COPY.loading}
          >
            <AppActivityIndicator />
          </View>
        )
      ) : (
        <>
          {display.kind === "ready" && display.stale ? (
            <AvalonWorkStaleNotice environmentId={environmentId} onRetry={refresh} />
          ) : null}
          <View className="px-2">
            <AvalonGuideLink context="rules" environmentId={environmentId} orgId={orgId} />
          </View>
          <Text textRole="footnote" className="px-2 text-foreground-muted">
            {view.empty
              ? `${AVALON_RULES_COPY.scope} ${AVALON_RULES_COPY.empty}`
              : AVALON_RULES_COPY.scope}
          </Text>
          {view.replacing === null ? null : (
            <Notice message={`${view.replacing.title}. ${view.replacing.detail}`} />
          )}
          {view.problem === null ? null : (
            <Notice
              message={view.problem.text}
              tone="danger"
              onDismiss={editor.dismissProblem}
              {...(view.problem.kind === "pair_again"
                ? {
                    action: {
                      label: AVALON_THIS_PHONE_COPY.title,
                      onPress: () => navigation.navigate("AvalonThisPhone"),
                    },
                  }
                : {})}
            />
          )}
          {view.changed === null ? null : (
            <AvalonRulesCurrent
              changed={view.changed}
              onTakeCurrent={() => {
                setEditing(null);
                editor.takeCurrent(read);
              }}
            />
          )}
          <AvalonRulesList
            view={view}
            editor={editor}
            editing={editing}
            onEditing={setEditing}
            query={query}
            searchable={searchable}
          />
          {view.tooLarge !== null ? (
            <AvalonRulesSaid key="too-large" message={view.tooLarge} danger />
          ) : view.status === null ? null : (
            <AvalonRulesSaid key={view.status} message={view.status} />
          )}
          {view.facts.length === 0 ? null : (
            <Text textRole="footnote" className="px-2 text-foreground-muted">
              {view.facts.join("\n")}
            </Text>
          )}
        </>
      )}
    </AvalonWorkFrame>
  );
}

/**
 * The rules, one per row: a tap writes one in place, its × puts back what was there. Add rule
 * comes first once the list is long enough to search; examples show while nothing is saved.
 */
function AvalonRulesList(props: {
  readonly view: AvalonRulesView;
  readonly editor: AvalonRulesEditor;
  readonly editing: AvalonRuleEditing | null;
  readonly onEditing: (next: AvalonRuleEditing | null) => void;
  readonly query: string;
  readonly searchable: boolean;
}) {
  const { view, editor, editing, onEditing: setEditing, searchable } = props;
  const held = view.held;
  // Rules added on this visit: until saved, each has a × to take it out again.
  const [added, setAdded] = useState<ReadonlySet<string>>(new Set());
  // While a rule is written, the list stands as it was, so emptying the field never drops its row.
  const rows = editing === null ? view.rows : avalonRuleRows(editing.before, editing.from.text);
  const shown = searchable ? avalonRuleSearch(rows, props.query) : rows;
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
      next.from,
      next.line === "new"
        ? avalonRuleAdd(next.before, next.value)
        : avalonRuleSet(next.before, next.line, next.value),
    );
  };
  const discard = () => {
    if (editing === null) return;
    editor.type(editing.from, editing.before);
    setEditing(null);
  };
  const field = (line: number | "new") =>
    editing === null || editing.line !== line ? null : (
      <AvalonWorkTextField
        key={`field-${line}`}
        label={AVALON_RULES_COPY.field}
        value={editing.value}
        placeholder={AVALON_RULES_COPY.placeholder}
        wraps
        autoFocus
        disabled={view.saving}
        remove={{ label: AVALON_RULES_COPY.discardEdit, onPress: discard }}
        onChangeText={(value) => write({ ...editing, value })}
      />
    );
  const addRow =
    editing?.line === "new" ? (
      field("new")
    ) : (
      <ListActionRow
        key="add"
        icon="plus"
        tone="accent"
        label={AVALON_RULES_COPY.add}
        disabled={view.saving}
        onPress={() => setEditing({ line: "new", value: "", before: view.text, from: held })}
      />
    );
  const addFirst = searchable;
  return (
    <>
      <ListSection
        {...(view.editorLabel === AVALON_RULES_COPY.title ? {} : { title: view.editorLabel })}
        {...(searchable
          ? {
              footer:
                props.query.trim() === ""
                  ? AVALON_RULES_COPY.all(rows.length)
                  : shown.length === 0
                    ? AVALON_RULES_COPY.noMatch
                    : AVALON_RULES_COPY.matching(shown.length, rows.length),
            }
          : {})}
      >
        {addFirst ? addRow : null}
        {shown.map((row) =>
          editing !== null && editing.line === row.line ? (
            <View key={row.line}>
              {field(row.line)}
              <ListActionRow
                icon="trash"
                tone="danger"
                label={AVALON_RULES_COPY.remove}
                disabled={view.saving}
                onPress={() => {
                  editor.type(editing.from, avalonRuleRemove(editing.before, row.line));
                  setEditing(null);
                }}
              />
            </View>
          ) : (
            <AvalonRuleRowView
              key={row.line}
              row={row}
              disabled={view.saving}
              onEdit={() =>
                setEditing({
                  line: avalonRuleLine(view.rows, row),
                  value: row.text,
                  before: view.text,
                  from: held,
                })
              }
              {...(row.fresh && added.has(row.text)
                ? {
                    onDrop: () => {
                      setEditing(null);
                      editor.type(
                        held,
                        avalonRuleRemove(view.text, avalonRuleLine(view.rows, row)),
                      );
                    },
                  }
                : {})}
            />
          ),
        )}
        {addFirst ? null : addRow}
      </ListSection>
      {view.examples.length === 0 ? null : (
        <AvalonFoldSection
          title={AVALON_RULES_COPY.examples}
          summary={String(view.examples.length)}
        >
          {view.examples.map((example) => (
            <ListActionRow
              key={example}
              icon="plus"
              label={example}
              labelWholeWords
              accessibilityLabel={AVALON_RULES_COPY.addExample(example)}
              disabled={view.saving}
              onPress={() => {
                setEditing(null);
                setAdded(new Set(added).add(example));
                editor.type(held, avalonRuleAdd(view.text, example));
              }}
            />
          ))}
        </AvalonFoldSection>
      )}
    </>
  );
}

/** A rule at rest: a tap writes it; one added since the last save has a × to take it out. */
function AvalonRuleRowView(props: {
  readonly row: AvalonRuleRow;
  readonly disabled: boolean;
  readonly onEdit: () => void;
  readonly onDrop?: () => void;
}) {
  const { onDrop } = props;
  return (
    <RowPressable
      accessibilityRole="button"
      accessibilityLabel={AVALON_RULES_COPY.edit(props.row.text)}
      disabled={props.disabled}
      onPress={props.onEdit}
      className="bg-grouped-card"
    >
      <ListRowLayout
        label={props.row.text}
        labelWholeWords
        disabled={props.disabled}
        accessory={
          onDrop === undefined ? (
            <SymbolView name="pencil" size={16} tintColorClassName="accent-icon-muted" />
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={AVALON_RULES_COPY.drop(props.row.text)}
              hitSlop={12}
              onPress={onDrop}
            >
              <SymbolView
                name="xmark.circle.fill"
                size={18}
                tintColorClassName="accent-icon-muted"
                type="monochrome"
              />
            </Pressable>
          )
        }
      />
    </RowPressable>
  );
}

/**
 * What the editor's last change or save came to, said aloud as it appears: TalkBack hears the live
 * region, VoiceOver the announcement. Keyed by what it says, so a too-large line that only moves
 * by a few bytes while typing is not read again on every key.
 */
function AvalonRulesSaid(props: { readonly message: string; readonly danger?: boolean }) {
  const [said] = useState(props.message);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- announces the line to VoiceOver through AccessibilityInfo when it appears
  useEffect(() => {
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(said);
  }, [said]);
  return (
    <Text
      textRole="footnote"
      accessibilityLiveRegion="polite"
      {...(props.danger === true ? { accessibilityRole: "alert" as const } : {})}
      className={cn(
        "px-2",
        props.danger === true ? "text-danger-foreground" : "text-foreground-muted",
      )}
    >
      {props.message}
    </Text>
  );
}

function AvalonRulesLoadFailed(props: {
  readonly result: AsyncResult.Failure<AvalonMemoryRules, unknown>;
  readonly onRetry: () => void;
}) {
  const m = useMessages();
  const navigation = useNavigation();
  const problem = avalonRulesProblem(squashAtomCommandFailure(props.result), "", "phone");
  return (
    <EmptyState
      variant="plain"
      title={AVALON_RULES_COPY.loadFailed}
      detail={problem.text.trim()}
      {...(problem.retry
        ? { action: <Button tone="secondary" label={m(AVALON_RETRY)} onPress={props.onRetry} /> }
        : problem.kind === "pair_again"
          ? {
              action: (
                <Button
                  tone="secondary"
                  label={AVALON_THIS_PHONE_COPY.title}
                  onPress={() => navigation.navigate("AvalonThisPhone")}
                />
              ),
            }
          : {})}
    />
  );
}

/** After a save found the rules changed: the current rules, to copy from or take. */
function AvalonRulesCurrent(props: {
  readonly changed: NonNullable<AvalonRulesView["changed"]>;
  readonly onTakeCurrent: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const empty = props.changed.text.trim() === "";
  return (
    <View className="gap-3">
      <Notice
        message={`${AVALON_RULES_COPY.stale.title}. ${AVALON_RULES_COPY.stale.detail(props.changed.who)}`}
      />
      <ListSection>
        <View className="gap-1 px-4 py-3">
          <Text textRole="footnote" className="text-foreground-muted">
            {AVALON_RULES_COPY.stale.current}
          </Text>
          <Text selectable className="font-sans text-base text-foreground">
            {empty ? AVALON_RULES_COPY.stale.emptyCurrent : props.changed.text}
          </Text>
        </View>
      </ListSection>
      <View className="flex-row flex-wrap gap-2 px-2">
        {empty ? null : (
          <Button
            tone="secondary"
            size="compact"
            label={copied ? AVALON_RULES_COPY.stale.copied : AVALON_RULES_COPY.stale.copy}
            onPress={() =>
              void tryCopyTextWithHaptic(props.changed.text, { target: "rules" }).then(setCopied)
            }
          />
        )}
        <Button
          tone="secondary"
          size="compact"
          label={AVALON_RULES_COPY.stale.discard}
          onPress={() =>
            Dialog.alert(
              AVALON_FORM_DISCARD.title,
              AVALON_RULES_COPY.stale.discardDetail,
              [
                { text: AVALON_FORM_DISCARD.keep, style: "cancel" },
                {
                  text: AVALON_FORM_DISCARD.discard,
                  style: "destructive",
                  onPress: props.onTakeCurrent,
                },
              ],
              { cancelable: true },
            )
          }
        />
      </View>
    </View>
  );
}
