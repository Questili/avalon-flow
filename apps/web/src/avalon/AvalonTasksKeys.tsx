import { useMessages } from "gt-react";
import { useAtomValue } from "@effect/atom-react";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_TASKS_KEY_LABEL_MAX,
  AVALON_TASKS_KEY_REACHES,
  AVALON_TASKS_KEYS_COPY,
  avalonTasksKeyGuide,
  avalonTasksKeyLabelCheck,
  avalonTasksKeyMade,
  avalonTasksKeyRemoveCopy,
  avalonTasksKeyRows,
  type AvalonTasksKeyRow,
} from "@t3tools/client-runtime/avalon/avalonTasksKeys";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonTasksKeyReach,
  AvalonTasksKeysIssueResult,
} from "@t3tools/contracts/avalonTasksKey";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CheckIcon, CopyIcon, PlusIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { Alert, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Radio, RadioGroup } from "../components/ui/radio-group";
import { Textarea } from "../components/ui/textarea";
import { namedClipboardTarget, useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { usePreparedConnection } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import { AvalonConfirm } from "./AvalonConfirm";
import { avalonClient } from "./avalonClient";
import { useAvalonHeldConnection, useAvalonShownOnce } from "./useAvalonShownOnce";
import {
  AvalonSettingsEmpty,
  AvalonSettingsLoadFailed,
  AvalonSettingsLoading,
  AvalonSettingsRow,
  AvalonSettingsSection,
  AvalonSettingsStatus,
} from "./settings/AvalonSettingsLayout";

interface AvalonTasksKeysTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly personId: AvalonPersonId;
}

/**
 * A person's MCP keys on their profile. Their own: list, make one, remove. The owner
 * level on someone else's: list and remove only. The host decides both.
 */
export function AvalonTasksKeysSection(
  props: AvalonTasksKeysTarget & {
    /** Null on your own profile; the holder's name on someone else's. */
    readonly holder: string | null;
    readonly searchId?: string;
  },
) {
  const m = useMessages();
  const { environmentId, orgId, personId, holder } = props;
  const query = avalonClient.tasksKeys({ environmentId, input: { orgId, personId } });
  const result = useAtomValue(query);
  const canMake = useAtomValue(avalonClient.tasksKeyIssue.permissionAtom(environmentId));
  const canRemove = useAtomValue(avalonClient.tasksKeyRevoke.permissionAtom(environmentId));
  const revoke = useAtomCommand(avalonClient.tasksKeyRevoke, { reportFailure: false });
  // Shown gone at once; the host's next read is the authority.
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const [asking, setAsking] = useState<AvalonTasksKeyRow | null>(null);
  const [making, setMaking] = useState(false);
  const [shown, setShown] = useState(false);
  const [guiding, setGuiding] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const connection = Option.getOrNull(usePreparedConnection(environmentId));
  const listed = Option.getOrNull(AsyncResult.value(result));
  const keys = listed?.keys ?? null;
  const live = keys?.filter((key) => !removed.has(key.sessionId)) ?? null;
  const rows = live === null ? null : avalonTasksKeyRows(live, undefined, m);
  const refresh = () => appAtomRegistry.refresh(query);
  const removal = asking === null ? null : avalonTasksKeyRemoveCopy(asking.label, holder);
  const guide =
    holder === null && listed !== null
      ? avalonTasksKeyGuide({
          origin: listed.origin,
          httpBaseUrl: connection?.httpBaseUrl ?? null,
          device: "browser",
        })
      : undefined;

  const remove = async (row: AvalonTasksKeyRow) => {
    setProblem(null);
    setRemoved((held) => new Set(held).add(row.sessionId));
    const outcome = await revoke({ environmentId, input: { orgId, sessionId: row.sessionId } });
    if (!AsyncResult.isSuccess(outcome)) {
      setRemoved((held) => {
        const next = new Set(held);
        next.delete(row.sessionId);
        return next;
      });
      setProblem(
        avalonFailureText(
          squashAtomCommandFailure(outcome),
          AVALON_TASKS_KEYS_COPY.removeFailed,
          {
            gone: AVALON_TASKS_KEYS_COPY.removeGone,
          },
          m,
        ),
      );
    }
    refresh();
  };

  const hasKeys = rows !== null && rows.length > 0;
  // Someone else's keys show only once they have some.
  if (holder !== null && !hasKeys) return null;
  // Most people never use one, so your own section stays folded until you have a key or ask.
  const folded = holder === null && !hasKeys && !shown;
  const mayMake = holder === null && canMake;

  return (
    <AvalonSettingsSection
      {...(folded ? {} : { title: AVALON_TASKS_KEYS_COPY.title })}
      {...(props.searchId === undefined ? {} : { searchId: props.searchId })}
      description={
        folded
          ? undefined
          : holder === null
            ? AVALON_TASKS_KEYS_COPY.intro
            : AVALON_TASKS_KEYS_COPY.theirsIntro(holder)
      }
      action={
        folded || !mayMake ? undefined : (
          <Button
            size="xs"
            variant="outline"
            disabled={rows === null}
            onClick={() => setMaking(true)}
          >
            <PlusIcon />
            {AVALON_TASKS_KEYS_COPY.make}
          </Button>
        )
      }
      problem={problem}
    >
      {folded ? (
        <AvalonSettingsRow
          title={AVALON_TASKS_KEYS_COPY.title}
          wrap
          detail={AVALON_TASKS_KEYS_COPY.foldedDetail}
          control={
            <Button size="xs" variant="outline" onClick={() => setShown(true)}>
              {AVALON_TASKS_KEYS_COPY.show}
            </Button>
          }
        />
      ) : (
        <>
          {guide === undefined ? null : (
            <AvalonSettingsRow
              title={AVALON_TASKS_KEYS_COPY.setupHow}
              wrap
              detail={AVALON_TASKS_KEYS_COPY.setupDetail}
              status={
                guide === null ? (
                  <AvalonSettingsStatus tone="attention">
                    {AVALON_TASKS_KEYS_COPY.addressMissing}
                  </AvalonSettingsStatus>
                ) : null
              }
              onOpen={() => setGuiding(true)}
            />
          )}
          {rows === null ? (
            AsyncResult.isFailure(result) ? (
              <AvalonSettingsLoadFailed onRetry={refresh}>
                {AVALON_TASKS_KEYS_COPY.loadFailed}
              </AvalonSettingsLoadFailed>
            ) : (
              <AvalonSettingsLoading rows={1} />
            )
          ) : rows.length === 0 ? (
            <AvalonSettingsEmpty>{AVALON_TASKS_KEYS_COPY.none}</AvalonSettingsEmpty>
          ) : (
            rows.map((row) => (
              <AvalonSettingsRow
                key={row.sessionId}
                title={row.label}
                wrap
                detail={`${row.reach} · ${row.line}`}
                control={
                  canRemove && row.canRemove ? (
                    <Button
                      size="xs"
                      variant="ghost"
                      aria-label={`${AVALON_TASKS_KEYS_COPY.remove} ${row.label}`}
                      onClick={() => setAsking(row)}
                    >
                      {AVALON_TASKS_KEYS_COPY.remove}
                    </Button>
                  ) : null
                }
              />
            ))
          )}
        </>
      )}
      {guiding && guide !== undefined ? (
        <AvalonTasksKeyGuide
          guide={guide}
          onMake={
            mayMake && rows?.length === 0
              ? () => {
                  setGuiding(false);
                  setMaking(true);
                }
              : null
          }
          onClose={() => setGuiding(false)}
        />
      ) : null}
      {making ? (
        <AvalonTasksKeyDialog
          environmentId={environmentId}
          orgId={orgId}
          onMade={refresh}
          onClose={() => setMaking(false)}
        />
      ) : null}
      <AvalonConfirm
        ask={
          asking === null || removal === null
            ? null
            : {
                title: removal.title,
                detail: removal.detail,
                action: removal.confirm,
                destructive: true,
              }
        }
        onConfirm={() => {
          if (asking !== null) void remove(asking);
        }}
        onClose={() => setAsking(null)}
      />
    </AvalonSettingsSection>
  );
}

const choiceRow = "flex min-h-11 cursor-pointer gap-3 rounded-md px-2 py-2 hover:bg-accent";

/** Asks for the key's name, then shows the key once. The secret lives in this dialog's state only. */
function AvalonTasksKeyDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly onMade: () => void;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const issue = useAtomCommand(avalonClient.tasksKeyIssue, { reportFailure: false });
  const [made, setMade] = useState<AvalonTasksKeysIssueResult | null>(null);
  const [label, setLabel] = useState("");
  const [reach, setReach] = useState<AvalonTasksKeyReach>("spaces");
  const [answerCards, setAnswerCards] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const labelId = useId();
  const reachId = useId();
  const checked = avalonTasksKeyLabelCheck(label);
  const once = useAvalonShownOnce({
    what: "key",
    id: made?.key.sessionId ?? null,
    receipt:
      made?.unseenUntil === undefined
        ? null
        : {
            environmentId: props.environmentId,
            input: { orgId: props.orgId, what: { _tag: "key", sessionId: made.key.sessionId } },
            until: made.unseenUntil,
          },
    onClose: props.onClose,
  });

  const make = async () => {
    if (!checked.ok || busy) return;
    setBusy(true);
    setProblem(null);
    const outcome = await issue({
      environmentId: props.environmentId,
      input: {
        orgId: props.orgId,
        label: checked.label,
        reach,
        ...(reach === "everything" && answerCards ? { answerCards: true } : {}),
        untilSeen: true,
      },
    });
    setBusy(false);
    if (AsyncResult.isSuccess(outcome)) {
      setMade(outcome.value);
      props.onMade();
    } else
      setProblem(
        avalonFailureText(
          squashAtomCommandFailure(outcome),
          AVALON_TASKS_KEYS_COPY.makeFailed,
          undefined,
          m,
        ),
      );
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) once.close();
      }}
    >
      <DialogPopup className="max-w-lg">
        {made === null ? (
          <form
            className="contents"
            onSubmit={(event) => {
              event.preventDefault();
              void make();
            }}
          >
            <DialogHeader>
              <DialogTitle>{AVALON_TASKS_KEYS_COPY.makeTitle}</DialogTitle>
              <DialogDescription>{AVALON_TASKS_KEYS_COPY.intro}</DialogDescription>
            </DialogHeader>
            <DialogPanel>
              <div className="flex flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={labelId}>{AVALON_TASKS_KEYS_COPY.labelLabel}</Label>
                  <Input
                    id={labelId}
                    value={label}
                    maxLength={AVALON_TASKS_KEY_LABEL_MAX}
                    autoComplete="off"
                    autoFocus
                    onChange={(event) => setLabel(event.target.value)}
                  />
                  <p className="text-xs text-muted-foreground">
                    {AVALON_TASKS_KEYS_COPY.labelHint}
                  </p>
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label id={reachId} render={<span />}>
                    {AVALON_TASKS_KEYS_COPY.reachTitle}
                  </Label>
                  <RadioGroup
                    aria-labelledby={reachId}
                    value={reach}
                    disabled={busy}
                    onValueChange={(value) => {
                      setReach(value === "everything" ? "everything" : "spaces");
                      setAnswerCards(false);
                    }}
                  >
                    {AVALON_TASKS_KEY_REACHES.map((choice) => (
                      <label key={choice.reach} className={`${choiceRow} items-start`}>
                        <span className="mt-0.5 flex">
                          <Radio value={choice.reach} />
                        </span>
                        <span className="flex flex-col gap-0.5">
                          <span className="text-sm text-foreground">{choice.label}</span>
                          <span className="text-xs text-muted-foreground">{choice.hint}</span>
                        </span>
                      </label>
                    ))}
                  </RadioGroup>
                  {reach === "everything" ? (
                    <label className={`${choiceRow} items-center text-sm`}>
                      <Checkbox
                        checked={answerCards}
                        disabled={busy}
                        onCheckedChange={setAnswerCards}
                      />
                      <span>{m(AVALON_TASKS_KEYS_COPY.answerCards)}</span>
                    </label>
                  ) : null}
                  <p className="text-xs text-muted-foreground">
                    {AVALON_TASKS_KEYS_COPY.reachFixed}
                  </p>
                </div>
                {problem === null ? null : (
                  <Alert variant="error">
                    <AlertDescription>{problem}</AlertDescription>
                  </Alert>
                )}
              </div>
            </DialogPanel>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={props.onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={!checked.ok || busy} aria-busy={busy}>
                {AVALON_TASKS_KEYS_COPY.create}
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <AvalonTasksKeyOnce
            made={made}
            environmentId={props.environmentId}
            notice={once.notice}
            onTaken={once.take}
            onClose={once.close}
          />
        )}
        {once.ask}
      </DialogPopup>
    </Dialog>
  );
}

function AvalonTasksKeyOnce(props: {
  readonly made: AvalonTasksKeysIssueResult;
  readonly environmentId: EnvironmentId;
  /** What to know when the connection dropped while the key is on screen. */
  readonly notice: ReactNode;
  /** The key was copied, alone or inside a set-up line. */
  readonly onTaken: () => void;
  readonly onClose: () => void;
}) {
  const connection = useAvalonHeldConnection(props.environmentId);
  const panel =
    connection === null
      ? null
      : avalonTasksKeyMade({
          key: props.made.key,
          secret: props.made.secret,
          origin: props.made.origin,
          httpBaseUrl: connection.httpBaseUrl,
          device: "browser",
        });
  return (
    <>
      <DialogHeader>
        <DialogTitle>{AVALON_TASKS_KEYS_COPY.madeTitle(props.made.key.label)}</DialogTitle>
        <DialogDescription>{AVALON_TASKS_KEYS_COPY.once}</DialogDescription>
      </DialogHeader>
      <DialogPanel>
        {panel === null ? (
          <div className="flex flex-col gap-4">
            {props.notice}
            <CopyField
              label={AVALON_TASKS_KEYS_COPY.keyLabel}
              value={props.made.secret}
              rows={2}
              onCopied={props.onTaken}
            />
            <Alert variant="warning">
              <AlertDescription>{AVALON_TASKS_KEYS_COPY.addressUnknown}</AlertDescription>
            </Alert>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {props.notice}
            <p className="text-sm font-medium text-foreground">{panel.reach}</p>
            {panel.lines.slice(1).map((line) => (
              <p key={line} className="text-sm text-muted-foreground">
                {line}
              </p>
            ))}
            <CopyField
              label={AVALON_TASKS_KEYS_COPY.keyLabel}
              value={panel.secret}
              rows={2}
              onCopied={props.onTaken}
            />
            <CopyField label={AVALON_TASKS_KEYS_COPY.addressLabel} value={panel.address} rows={1} />
            {panel.addressNote === null ? null : (
              <Alert variant="warning">
                <AlertDescription>{panel.addressNote}</AlertDescription>
              </Alert>
            )}
            <h3 className="text-sm font-medium text-foreground">
              {AVALON_TASKS_KEYS_COPY.setupTitle}
            </h3>
            {panel.setups.map((setup) => (
              <CopyField
                key={setup.agent}
                label={setup.agent}
                hint={setup.where}
                value={setup.text}
                rows={Math.min(10, setup.text.split("\n").length + 1)}
                onCopied={props.onTaken}
              />
            ))}
          </div>
        )}
      </DialogPanel>
      <DialogFooter>
        <Button variant="outline" onClick={props.onClose}>
          {AVALON_TASKS_KEYS_COPY.done}
        </Button>
      </DialogFooter>
    </>
  );
}

/** Where a key goes and what to paste, opened from your own section. */
function AvalonTasksKeyGuide(props: {
  readonly guide: ReturnType<typeof avalonTasksKeyGuide>;
  /** The next step for someone with no key yet; null when they have one or can't make one. */
  readonly onMake: (() => void) | null;
  readonly onClose: () => void;
}) {
  const { guide } = props;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{AVALON_TASKS_KEYS_COPY.setupTitle}</DialogTitle>
          <DialogDescription>{AVALON_TASKS_KEYS_COPY.standIn}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {guide === null ? (
            <Alert variant="error">
              <AlertDescription>{AVALON_TASKS_KEYS_COPY.addressUnknown}</AlertDescription>
            </Alert>
          ) : (
            <div className="flex flex-col gap-4">
              <CopyField
                label={AVALON_TASKS_KEYS_COPY.addressLabel}
                value={guide.address}
                rows={1}
              />
              {guide.addressNote === null ? null : (
                <Alert variant="warning">
                  <AlertDescription>{guide.addressNote}</AlertDescription>
                </Alert>
              )}
              {guide.setups.map((setup) => (
                <CopyField
                  key={setup.agent}
                  label={setup.agent}
                  hint={setup.where}
                  value={setup.text}
                  rows={Math.min(10, setup.text.split("\n").length + 1)}
                />
              ))}
              <p className="text-sm text-muted-foreground">{AVALON_TASKS_KEYS_COPY.check}</p>
            </div>
          )}
        </DialogPanel>
        <DialogFooter>
          {props.onMake === null ? null : (
            <Button variant="outline" onClick={props.onMake}>
              {AVALON_TASKS_KEYS_COPY.makeTitle}
            </Button>
          )}
          <Button onClick={props.onClose}>{AVALON_TASKS_KEYS_COPY.done}</Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function CopyField(props: {
  readonly label: string;
  readonly hint?: string;
  readonly value: string;
  readonly rows: number;
  readonly onCopied?: () => void;
}) {
  const id = useId();
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: namedClipboardTarget(props.label),
    ...(props.onCopied === undefined ? {} : { onCopy: props.onCopied }),
  });
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={id}>{props.label}</Label>
        <Button
          size="xs"
          variant="outline"
          aria-label={`${AVALON_TASKS_KEYS_COPY.copy} ${props.label}`}
          onClick={() => copyToClipboard(props.value, undefined)}
        >
          {isCopied ? <CheckIcon /> : <CopyIcon />}
          {isCopied ? AVALON_TASKS_KEYS_COPY.copied : AVALON_TASKS_KEYS_COPY.copy}
        </Button>
      </div>
      {props.hint === undefined ? null : (
        <p className="text-xs text-muted-foreground">{props.hint}</p>
      )}
      <Textarea
        id={id}
        readOnly
        rows={props.rows}
        value={props.value}
        onFocus={(event) => event.currentTarget.select()}
        onCopy={props.onCopied}
      />
    </div>
  );
}
