import { useMessages } from "gt-react";
import {
  AVALON_SECTION_SWITCHES,
  AVALON_SECTIONS_PAGE,
  AVALON_SWITCHABLE_SECTIONS,
  avalonSectionHeldOffLine,
  avalonSectionName,
  avalonSectionNamed,
  avalonSectionNameProblem,
  avalonSectionNamePreview,
  avalonSectionNoun,
  avalonSectionOn,
  avalonSectionRenamed,
  avalonSectionSwitchOn,
  type AvalonSectionChange,
  type AvalonSwitchableSection,
} from "@t3tools/client-runtime/avalon/avalonShell";
import { avalonFailureText, avalonRetryText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_SET_UP, avalonSetUpChief } from "@t3tools/client-runtime/avalon/avalonSetUp";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AVALON_SET_UP_MESSAGE_PREFIX,
  type EnvironmentId,
  type AvalonShell,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useRouter } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { PencilIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Switch } from "../../components/ui/switch";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { avalonClient } from "../avalonClient";
import { deliverAvalonOutbox, avalonOutbox } from "../avalonOutbox";
import { openAvalonSettings } from "../avalonSettingsAddress";
import { useAvalonOpenChat } from "../useAvalonOpenChat";
import { useAvalonSectionCanSet, useAvalonSectionSet, useAvalonShell } from "../useAvalonShell";
import type { AvalonWorkTarget } from "../useAvalonWork";
import { AvalonSettingsField, AvalonSettingsFormDialog } from "./AvalonSettingsControls";
import {
  AvalonSettingsLoading,
  AvalonSettingsRow,
  AvalonSettingsSection,
} from "./AvalonSettingsLayout";
import { runAvalonCommand } from "@t3tools/client-runtime/avalon/avalonRunCommand";
import {
  useAvalonHeldShell,
  type AvalonHeldShell,
} from "@t3tools/client-runtime/avalon/react/avalonShellHooks";

function useHeldShell(target: AvalonWorkTarget) {
  return useAvalonHeldShell(useAvalonShell(target.environmentId), useAvalonSectionSet(target));
}

/** One space's switch row in its own card, with its failure said under it, in place. */
function AvalonSectionRow(props: {
  readonly id: AvalonSwitchableSection;
  readonly held: AvalonHeldShell;
  readonly shell: AvalonShell;
  readonly children?: ReactNode;
}) {
  const m = useMessages();
  const words = AVALON_SECTION_SWITCHES[props.id];
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const title = avalonSectionName(props.shell, props.id);
  const heldOff = avalonSectionHeldOffLine(props.shell, props.id);
  const on = avalonSectionOn(props.shell, props.id);
  const detail = avalonSectionNamed(props.shell, heldOff ?? m(words.detail));
  const send = async (change: AvalonSectionChange) => {
    setBusy(true);
    setProblem(null);
    setProblem(await props.held.change(props.shell, change));
    setBusy(false);
  };
  return (
    <AvalonSettingsSection problem={problem}>
      <AvalonSettingsRow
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
    </AvalonSettingsSection>
  );
}

/** Clients' own name, as it reads now, with Rename and the way back to Avalon's. */
function AvalonSectionRenameRow(props: {
  readonly held: AvalonHeldShell;
  readonly shell: AvalonShell;
}) {
  const words = AVALON_SECTIONS_PAGE.rename;
  const renamed = avalonSectionRenamed(props.shell);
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
      <AvalonSettingsRow
        title={words.title}
        stack
        detail={`${avalonSectionName(props.shell, "clients")}, one ${avalonSectionNoun(props.shell, "clients")}`}
        control={
          <>
            {renamed ? (
              <Button size="xs" variant="ghost" disabled={busy} onClick={() => save("", "")}>
                {words.backToAvalons}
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
        <AvalonSectionRenameDialog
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

function AvalonSectionRenameDialog(props: {
  readonly shell: AvalonShell;
  readonly busy: boolean;
  readonly problem: string | null;
  readonly onSave: (name: string, noun: string) => void;
  readonly onClose: () => void;
}) {
  const words = AVALON_SECTIONS_PAGE.rename;
  const renamed = avalonSectionRenamed(props.shell);
  const [name, setName] = useState(renamed ? avalonSectionName(props.shell, "clients") : "");
  const [noun, setNoun] = useState(renamed ? avalonSectionNoun(props.shell, "clients") : "");
  const notReady = avalonSectionNameProblem(name, noun);
  const preview = avalonSectionNamePreview(name, noun, useMessages());
  const unchanged =
    renamed &&
    name.trim() === avalonSectionName(props.shell, "clients") &&
    noun.trim() === avalonSectionNoun(props.shell, "clients");
  return (
    <AvalonSettingsFormDialog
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
      <AvalonSettingsField label={words.name}>
        {({ control }) => (
          <Input
            id={control}
            value={name}
            maxLength={40}
            placeholder={words.namePlaceholder}
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </AvalonSettingsField>
      <AvalonSettingsField label={words.noun}>
        {({ control }) => (
          <Input
            id={control}
            value={noun}
            maxLength={40}
            placeholder={words.nounPlaceholder}
            onChange={(event) => setNoun(event.target.value)}
          />
        )}
      </AvalonSettingsField>
      {preview === null ? null : (
        <p role="status" className="text-sm wrap-anywhere text-muted-foreground">
          {preview}
        </p>
      )}
    </AvalonSettingsFormDialog>
  );
}

/**
 * Settings › Spaces: each space the company can switch, with Clients' own name and Prospects'
 * pipeline stages. The owner level only. The phone’s bottom bar is configured separately from
 * space access.
 */
export function AvalonSectionsSettings(props: AvalonWorkTarget) {
  const m = useMessages();
  const router = useRouter();
  const may = useAvalonSectionCanSet(props.environmentId);
  const held = useHeldShell(props);
  // The host sets sections for the owner level only; anyone else reaching the address sees none.
  if (!may) return null;
  if (held.held === undefined)
    return (
      <p className="text-pretty px-1 text-sm text-muted-foreground">
        {AVALON_SECTIONS_PAGE.olderHost}
      </p>
    );
  const shell = held.held;
  return shell === null ? (
    <AvalonSettingsSection>
      <AvalonSettingsLoading rows={4} />
    </AvalonSettingsSection>
  ) : (
    <>
      {AVALON_SWITCHABLE_SECTIONS.map((id) => (
        <AvalonSectionRow key={id} id={id} held={held} shell={shell}>
          {id === "clients" ? <AvalonSectionRenameRow held={held} shell={shell} /> : null}
          {id === "deals" ? (
            <AvalonSettingsRow
              title={m(AVALON_SECTIONS_PAGE.pipelineStages.title)}
              detail={m(AVALON_SECTIONS_PAGE.pipelineStages.detail)}
              openLabel={m(AVALON_SECTIONS_PAGE.pipelineStages.openLabel)}
              onOpen={() => openAvalonSettings(router.history, "deals")}
            />
          ) : null}
        </AvalonSectionRow>
      ))}
    </>
  );
}

/**
 * "Set up for my kind of company…": sends the owner's own ask to their Chief of staff and opens
 * that chat. Nothing changes here; the Chief of staff proposes each change on its own card.
 */
export function AvalonSetUpRow(props: AvalonWorkTarget) {
  const m = useMessages();
  const { environmentId, orgId } = props;
  const leads = useAtomValue(avalonClient.leads({ environmentId, input: { orgId } }));
  const openChat = useAvalonOpenChat();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const chief = AsyncResult.isSuccess(leads) ? avalonSetUpChief(leads.value.leads) : undefined;
  const ask = async () => {
    if (chief === undefined || chief === null) return;
    setBusy(true);
    setProblem(null);
    const chat = await runAvalonCommand(appAtomRegistry, avalonClient.chatWithAgent, {
      environmentId,
      input: { orgId, agentId: chief.agentId },
    });
    const queued =
      chat._tag === "Success"
        ? await avalonOutbox.enqueue({
            environmentId,
            chatId: chat.value.chatId,
            body: AVALON_SET_UP.ask,
            idPrefix: AVALON_SET_UP_MESSAGE_PREFIX,
          })
        : null;
    setBusy(false);
    if (chat._tag !== "Success") {
      setProblem(
        avalonFailureText(squashAtomCommandFailure(chat), AVALON_SET_UP.failed, undefined, m),
      );
      return;
    }
    if (queued?._tag !== "queued") {
      setProblem(avalonRetryText(AVALON_SET_UP.failed, m));
      return;
    }
    void deliverAvalonOutbox();
    openChat(environmentId, orgId, chat.value.chatId);
  };
  return (
    <AvalonSettingsSection problem={problem}>
      <AvalonSettingsRow
        title={AVALON_SET_UP.action}
        wrap
        detail={chief === null ? AVALON_SET_UP.noChief : AVALON_SET_UP.detail}
        {...(chief === undefined || chief === null || busy ? {} : { onOpen: () => void ask() })}
      />
    </AvalonSettingsSection>
  );
}

/** A section's other settings while it is off: still there to change, and said to be unused. */
export function AvalonSectionInactive(props: {
  readonly environmentId: EnvironmentId;
  readonly id: AvalonSwitchableSection;
  readonly children: ReactNode;
}) {
  const shell = useAvalonShell(props.environmentId);
  if (avalonSectionOn(shell, props.id)) return props.children;
  return (
    <>
      <p role="note" className="-mb-4 text-pretty px-1 text-sm text-muted-foreground">
        {avalonSectionSwitchOn(shell, props.id)
          ? avalonSectionHeldOffLine(shell, props.id)
          : AVALON_SECTION_SWITCHES[props.id].inactive}
      </p>
      <div data-avalon-section-off="" className="contents [&>section]:opacity-64">
        {props.children}
      </div>
    </>
  );
}
