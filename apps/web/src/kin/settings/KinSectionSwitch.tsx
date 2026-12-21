import { useMessages } from "gt-react";
import {
  KIN_SECTION_SWITCHES,
  KIN_SECTIONS_PAGE,
  KIN_SWITCHABLE_SECTIONS,
  kinSectionHeldOffLine,
  kinSectionName,
  kinSectionNamed,
  kinSectionNameProblem,
  kinSectionNamePreview,
  kinSectionNoun,
  kinSectionOn,
  kinSectionRenamed,
  kinSectionSwitchOn,
  type KinSectionChange,
  type KinSwitchableSection,
} from "@t3tools/client-runtime/kin/kinShell";
import { kinFailureText, kinRetryText } from "@t3tools/client-runtime/kin/kinAnswers";
import { KIN_SET_UP, kinSetUpChief } from "@t3tools/client-runtime/kin/kinSetUp";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { KIN_SET_UP_MESSAGE_PREFIX, type EnvironmentId, type KinShell } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useRouter } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { PencilIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Switch } from "../../components/ui/switch";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { kinClient } from "../kinClient";
import { deliverKinOutbox, kinOutbox } from "../kinOutbox";
import { openKinSettings } from "../kinSettingsAddress";
import { useKinOpenChat } from "../useKinOpenChat";
import { useKinSectionCanSet, useKinSectionSet, useKinShell } from "../useKinShell";
import type { KinWorkTarget } from "../useKinWork";
import { KinSettingsField, KinSettingsFormDialog } from "./KinSettingsControls";
import { KinSettingsLoading, KinSettingsRow, KinSettingsSection } from "./KinSettingsLayout";
import { runKinCommand } from "@t3tools/client-runtime/kin/kinRunCommand";
import {
  useKinHeldShell,
  type KinHeldShell,
} from "@t3tools/client-runtime/kin/react/kinShellHooks";

function useHeldShell(target: KinWorkTarget) {
  return useKinHeldShell(useKinShell(target.environmentId), useKinSectionSet(target));
}

/** One space's switch row in its own card, with its failure said under it, in place. */
function KinSectionRow(props: {
  readonly id: KinSwitchableSection;
  readonly held: KinHeldShell;
  readonly shell: KinShell;
  readonly children?: ReactNode;
}) {
  const m = useMessages();
  const words = KIN_SECTION_SWITCHES[props.id];
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const title = kinSectionName(props.shell, props.id);
  const heldOff = kinSectionHeldOffLine(props.shell, props.id);
  const on = kinSectionOn(props.shell, props.id);
  const detail = kinSectionNamed(props.shell, heldOff ?? m(words.detail));
  const send = async (change: KinSectionChange) => {
    setBusy(true);
    setProblem(null);
    setProblem(await props.held.change(props.shell, change));
    setBusy(false);
  };
  return (
    <KinSettingsSection problem={problem}>
      <KinSettingsRow
        title={title}
        wrap
        detail={detail}
        control={
          <Switch
            aria-label={title}
            aria-busy={busy}
            aria-description={heldOff ?? undefined}
            checked={on}
            // Held off by another section: the line says which; nothing to send from here.
            disabled={busy || heldOff !== null}
            onCheckedChange={(next) => void send({ id: props.id, on: next })}
          />
        }
      />
      {props.children}
    </KinSettingsSection>
  );
}

/** Clients' own name, as it reads now, with Rename and the way back to Kin's. */
function KinSectionRenameRow(props: { readonly held: KinHeldShell; readonly shell: KinShell }) {
  const words = KIN_SECTIONS_PAGE.rename;
  const renamed = kinSectionRenamed(props.shell);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async (name: string, noun: string) => {
    setBusy(true);
    setProblem(null);
    const failed = await props.held.change(props.shell, { id: "clients", name, noun });
    setBusy(false);
    setProblem(failed);
    if (failed === null) setEditing(false);
  };
  return (
    <>
      <KinSettingsRow
        title={words.title}
        stack
        detail={`${kinSectionName(props.shell, "clients")}, one ${kinSectionNoun(props.shell, "clients")}`}
        control={
          <>
            {renamed ? (
              <Button size="xs" variant="ghost" disabled={busy} onClick={() => save("", "")}>
                {words.backToKins}
              </Button>
            ) : null}
            <Button
              size="icon-xs"
              variant="ghost"
              disabled={busy}
              aria-label={words.rename}
              title={words.rename}
              onClick={() => {
                setProblem(null);
                setEditing(true);
              }}
            >
              <PencilIcon />
            </Button>
          </>
        }
      />
      {problem === null || editing ? null : (
        <p role="alert" className="px-4 pb-3 text-pretty text-xs text-destructive-foreground">
          {problem}
        </p>
      )}
      {editing ? (
        <KinSectionRenameDialog
          shell={props.shell}
          busy={busy}
          problem={problem}
          onSave={save}
          onClose={() => {
            setEditing(false);
            setProblem(null);
          }}
        />
      ) : null}
    </>
  );
}

function KinSectionRenameDialog(props: {
  readonly shell: KinShell;
  readonly busy: boolean;
  readonly problem: string | null;
  readonly onSave: (name: string, noun: string) => void;
  readonly onClose: () => void;
}) {
  const words = KIN_SECTIONS_PAGE.rename;
  const renamed = kinSectionRenamed(props.shell);
  const [name, setName] = useState(renamed ? kinSectionName(props.shell, "clients") : "");
  const [noun, setNoun] = useState(renamed ? kinSectionNoun(props.shell, "clients") : "");
  const notReady = kinSectionNameProblem(name, noun);
  const preview = kinSectionNamePreview(name, noun, useMessages());
  const unchanged =
    renamed &&
    name.trim() === kinSectionName(props.shell, "clients") &&
    noun.trim() === kinSectionNoun(props.shell, "clients");
  return (
    <KinSettingsFormDialog
      title={words.title}
      description={words.detail}
      submitLabel={words.save}
      busy={props.busy}
      notReady={name.trim() === "" || unchanged ? "" : notReady}
      problem={props.problem}
      typed={!unchanged && (name !== "" || noun !== "")}
      onSubmit={() => props.onSave(name, noun)}
      onClose={props.onClose}
    >
      <KinSettingsField label={words.name}>
        {({ control }) => (
          <Input
            id={control}
            value={name}
            maxLength={40}
            placeholder={words.namePlaceholder}
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </KinSettingsField>
      <KinSettingsField label={words.noun}>
        {({ control }) => (
          <Input
            id={control}
            value={noun}
            maxLength={40}
            placeholder={words.nounPlaceholder}
            onChange={(event) => setNoun(event.target.value)}
          />
        )}
      </KinSettingsField>
      {preview === null ? null : (
        <p role="status" className="text-sm wrap-anywhere text-muted-foreground">
          {preview}
        </p>
      )}
    </KinSettingsFormDialog>
  );
}

/**
 * Settings › Spaces: each space the company can switch, with Clients' own name and Prospects'
 * pipeline stages. The owner level only. The phone’s bottom bar is configured separately from
 * space access.
 */
export function KinSectionsSettings(props: KinWorkTarget) {
  const m = useMessages();
  const router = useRouter();
  const may = useKinSectionCanSet(props.environmentId);
  const held = useHeldShell(props);
  // The host sets sections for the owner level only; anyone else reaching the address sees none.
  if (!may) return null;
  if (held.held === undefined)
    return (
      <p className="text-pretty px-1 text-sm text-muted-foreground">
        {KIN_SECTIONS_PAGE.olderHost}
      </p>
    );
  const shell = held.held;
  return shell === null ? (
    <KinSettingsSection>
      <KinSettingsLoading rows={4} />
    </KinSettingsSection>
  ) : (
    <>
      {KIN_SWITCHABLE_SECTIONS.map((id) => (
        <KinSectionRow key={id} id={id} held={held} shell={shell}>
          {id === "clients" ? <KinSectionRenameRow held={held} shell={shell} /> : null}
          {id === "deals" ? (
            <KinSettingsRow
              title={m(KIN_SECTIONS_PAGE.pipelineStages.title)}
              detail={m(KIN_SECTIONS_PAGE.pipelineStages.detail)}
              openLabel={m(KIN_SECTIONS_PAGE.pipelineStages.openLabel)}
              onOpen={() => openKinSettings(router.history, "deals")}
            />
          ) : null}
        </KinSectionRow>
      ))}
    </>
  );
}

/**
 * "Set up for my kind of company…": sends the owner's own ask to their Chief of staff and opens
 * that chat. Nothing changes here; the Chief of staff proposes each change on its own card.
 */
export function KinSetUpRow(props: KinWorkTarget) {
  const m = useMessages();
  const { environmentId, orgId } = props;
  const leads = useAtomValue(kinClient.leads({ environmentId, input: { orgId } }));
  const openChat = useKinOpenChat();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const chief = AsyncResult.isSuccess(leads) ? kinSetUpChief(leads.value.leads) : undefined;
  const ask = async () => {
    if (chief === undefined || chief === null) return;
    setBusy(true);
    setProblem(null);
    const chat = await runKinCommand(appAtomRegistry, kinClient.chatWithAgent, {
      environmentId,
      input: { orgId, agentId: chief.agentId },
    });
    const queued =
      chat._tag === "Success"
        ? await kinOutbox.enqueue({
            environmentId,
            chatId: chat.value.chatId,
            body: KIN_SET_UP.ask,
            idPrefix: KIN_SET_UP_MESSAGE_PREFIX,
          })
        : null;
    setBusy(false);
    if (chat._tag !== "Success") {
      setProblem(kinFailureText(squashAtomCommandFailure(chat), KIN_SET_UP.failed, undefined, m));
      return;
    }
    if (queued?._tag !== "queued") {
      setProblem(kinRetryText(KIN_SET_UP.failed, m));
      return;
    }
    void deliverKinOutbox();
    openChat(environmentId, orgId, chat.value.chatId);
  };
  return (
    <KinSettingsSection problem={problem}>
      <KinSettingsRow
        title={KIN_SET_UP.action}
        wrap
        detail={chief === null ? KIN_SET_UP.noChief : KIN_SET_UP.detail}
        {...(chief === undefined || chief === null || busy ? {} : { onOpen: () => void ask() })}
      />
    </KinSettingsSection>
  );
}

/** A section's other settings while it is off: still there to change, and said to be unused. */
export function KinSectionInactive(props: {
  readonly environmentId: EnvironmentId;
  readonly id: KinSwitchableSection;
  readonly children: ReactNode;
}) {
  const shell = useKinShell(props.environmentId);
  if (kinSectionOn(shell, props.id)) return props.children;
  return (
    <>
      <p role="note" className="-mb-4 text-pretty px-1 text-sm text-muted-foreground">
        {kinSectionSwitchOn(shell, props.id)
          ? kinSectionHeldOffLine(shell, props.id)
          : KIN_SECTION_SWITCHES[props.id].inactive}
      </p>
      <div data-kin-section-off="" className="contents [&>section]:opacity-64">
        {props.children}
      </div>
    </>
  );
}
