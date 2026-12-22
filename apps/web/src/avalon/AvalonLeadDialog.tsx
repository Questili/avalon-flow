import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_AGENT_PAGE,
  avalonAgentWriteCharacterStarter,
} from "@t3tools/client-runtime/avalon/avalonAgentPage";
import {
  avalonDomainLabel,
  AVALON_LEAD_CHARTER_MAX,
  AVALON_LEAD_MODELS,
  AVALON_LEAD_INTRO_MAX,
  AVALON_LEAD_NAME_MAX,
  avalonDomainSlug,
  avalonLeadChanges,
  avalonLeadDraftCheck,
  avalonLeadDraftOf,
  avalonLeadNoModel,
  avalonLeadSaveProblem,
  avalonLeadCreateModel,
  avalonLeadFormModel,
  AVALON_AGENTS_COPY,
} from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import { avalonFormTyped } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { AVALON_SET_UP } from "@t3tools/client-runtime/avalon/avalonSetUp";
import {
  AuthProvidersManageScope,
  type ModelSelection,
  ProviderInstanceId,
} from "@t3tools/contracts";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useMessages } from "gt-react";
import { useId, useState } from "react";

import { Alert, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Checkbox } from "../components/ui/checkbox";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Spinner } from "../components/ui/spinner";
import { Textarea } from "../components/ui/textarea";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import { avalonClient, refreshAvalonAgents } from "./avalonClient";
import { useAvalonFormDiscard } from "./AvalonFormDiscard";
import { AvalonAgentModelPicker, useAvalonAgentModels } from "./AvalonAgentModelPicker";
import { prefillAvalonDraft } from "./avalonDraft";
import { avalonLeadFormAtom, type AvalonLeadFormTarget } from "./avalonLeadForm";

const closeLeadForm = () => appAtomRegistry.set(avalonLeadFormAtom, null);

/** The create-or-edit lead form, wherever it was opened from. Mounted once, on Avalon's page. */
export function AvalonLeadDialogHost() {
  const target = useAtomValue(avalonLeadFormAtom);
  if (target === null) return null;
  return <AvalonLeadDialog key={target.lead?.agentId ?? "new"} target={target} />;
}

/** Agents run on Claude unless the host allows others, so sign-in starts there. */
const CLAUDE_INSTANCE = ProviderInstanceId.make("claudeAgent");

function AvalonLeadDialog(props: { readonly target: AvalonLeadFormTarget }) {
  const { environmentId, orgId, lead, suggested, draft } = props.target;
  const m = useMessages();
  const navigate = useNavigate();
  const create = useAtomCommand(avalonClient.leadCreate, { reportFailure: false });
  const update = useAtomCommand(avalonClient.leadUpdate, { reportFailure: false });
  const [initial] = useState(() =>
    lead === null
      ? (suggested ?? { name: "", area: "", charter: "", intro: "" })
      : avalonLeadDraftOf(lead),
  );
  // The org's first agent picks the model; the host gives every later one the same.
  const leads = useAtomValue(avalonClient.leads({ environmentId, input: { orgId } }));
  const [noModels, setNoModels] = useState(false);
  const firstAgent =
    lead === null &&
    (noModels ||
      (AsyncResult.isSuccess(leads) &&
        leads.value.leads.every((held) => held.retired !== undefined)));
  const loadingLeads = lead === null && AsyncResult.isInitial(leads);
  const { offered, withMediumEffort, checking } = useAvalonAgentModels(environmentId);
  const companyDefault = Option.getOrNull(
    AsyncResult.value(
      useAtomValue(avalonClient.agentDefaults({ environmentId, input: { orgId } })),
    ),
  )?.model;
  const [pickedModel, setPickedModel] = useState<ModelSelection | null>(null);
  const preferred = pickedModel ?? companyDefault;
  const model = avalonLeadFormModel(offered, preferred, withMediumEffort);
  const waiting = loadingLeads || (lead === null && model === null && checking);
  const noModel = avalonLeadNoModel(useEnvironmentScope(environmentId, AuthProvidersManageScope));
  const [character, setCharacter] = useState(draft?.character ?? "");
  // A new company's first agent asks what it sells; the answer opens What we sell.
  const [sells, setSells] = useState(draft?.sells ?? "");
  const startWhatWeSell = useAtomCommand(avalonClient.docStartWhatWeSell, { reportFailure: false });
  const [writeForMe, setWriteForMe] = useState(draft?.writeForMe ?? false);
  const setCharacterBody = useAtomCommand(avalonClient.characterSet, { reportFailure: false });
  const [name, setName] = useState(draft?.name ?? initial.name);
  const [area, setArea] = useState(draft?.area ?? initial.area);
  const [charter, setCharter] = useState(draft?.charter ?? initial.charter);
  const [intro, setIntro] = useState(draft?.intro ?? initial.intro);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameId = useId();
  const areaId = useId();
  const charterId = useId();
  const introId = useId();
  const characterId = useId();
  const sellsId = useId();

  const checked = avalonLeadDraftCheck({ name, area, charter, intro });
  const discard = useAvalonFormDiscard(
    avalonFormTyped(initial, { name, area, charter, intro }) ||
      character.trim() !== "" ||
      sells.trim() !== "" ||
      writeForMe ||
      pickedModel !== null,
    closeLeadForm,
  );
  const areaInvalid = area.trim() !== "" && avalonDomainSlug(area) === null;
  const canSave = checked.ok && !busy && !loadingLeads && !(lead === null && model === null);
  const createModel = avalonLeadCreateModel({
    firstAgent,
    picked: pickedModel !== null,
    model,
    hostDefault: companyDefault,
  });

  const save = async () => {
    if (!canSave) return;
    const changes = lead === null ? null : avalonLeadChanges(lead, checked);
    if (lead !== null && changes === null) return closeLeadForm();
    setBusy(true);
    setError(null);
    const { name: leadName, domain, charter: leadCharter, intro: leadIntro } = checked;
    // Each command settles into its own result type, so both reduce to the chat to open.
    const saved =
      lead === null
        ? await create({
            environmentId,
            input: {
              orgId,
              name: leadName,
              domain,
              charter: leadCharter,
              ...(leadIntro === "" ? undefined : { intro: leadIntro }),
              ...(createModel === undefined ? undefined : { model: createModel }),
            },
          }).then(async (result) => {
            if (result._tag !== "Success") return { cause: squashAtomCommandFailure(result) };
            // Unsaved, the agent asks it itself in the first chat; the agent is made either way.
            if (firstAgent && sells.trim() !== "")
              await startWhatWeSell({
                environmentId,
                input: { orgId, sells: sells.trim().slice(0, AVALON_SET_UP.max) },
              });
            // The host gives every new agent a starter character; the owner's own replaces it.
            if (character.trim() !== "")
              await setCharacterBody({
                environmentId,
                input: { orgId, agentId: result.value.agentId, body: character.trim() },
              });
            const chief = Option.getOrNull(AsyncResult.value(leads))?.leads.find(
              (held) => held.domain === "chief-of-staff" && held.retired === undefined,
            );
            if (writeForMe && chief !== undefined) {
              prefillAvalonDraft(
                environmentId,
                orgId,
                chief.ownerChatId,
                avalonAgentWriteCharacterStarter(leadName, avalonDomainLabel(domain)),
              );
              return { chatId: chief.ownerChatId };
            }
            return { chatId: result.value.ownerChatId };
          })
        : await update({
            environmentId,
            input: { orgId, agentId: lead.agentId, ...changes },
          }).then((result) =>
            result._tag === "Success"
              ? { chatId: result.value.ownerChatId }
              : { cause: squashAtomCommandFailure(result) },
          );
    setBusy(false);
    if ("cause" in saved) {
      const { cause } = saved;
      // Another device retired the last agent meanwhile: the model is this form's to choose.
      if (typeof cause === "object" && cause !== null && "reason" in cause) {
        if (cause.reason === "no_models") setNoModels(true);
      }
      setError(avalonLeadSaveProblem(cause, lead === null));
      return;
    }
    // The list names chats from the directory and the profile reads the lead list.
    refreshAvalonAgents(environmentId, orgId);
    closeLeadForm();
    void navigate({
      to: "/avalon/$environmentId/$orgId/$chatId",
      params: { environmentId, orgId, chatId: saved.chatId },
    });
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) discard.close();
      }}
    >
      <DialogPopup className="max-w-lg">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <DialogHeader>
            <DialogTitle>{lead === null ? "New agent" : `Edit ${lead.name}`}</DialogTitle>
            <DialogDescription>
              {lead === null
                ? "An agent owns one area of the company. You chat with it like a colleague."
                : "Changes apply from this agent's next reply."}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-3">
              {waiting ? (
                <Spinner size="md" />
              ) : lead === null && model === null ? (
                <Alert variant="info">
                  <AlertDescription>
                    {m(noModel.detail)}
                    {noModel.signIn === null ? null : (
                      <Button
                        type="button"
                        variant="outline"
                        size="multiline"
                        className="max-w-full self-start"
                        onClick={() => {
                          appAtomRegistry.set(avalonLeadFormAtom, {
                            ...props.target,
                            draft: { name, area, charter, intro, sells, character, writeForMe },
                          });
                          void navigate({
                            to: "/settings/providers",
                            search: { environmentId, instanceId: CLAUDE_INSTANCE },
                          });
                        }}
                      >
                        {m(noModel.signIn)}
                      </Button>
                    )}
                  </AlertDescription>
                </Alert>
              ) : null}
              {firstAgent ? (
                <div className="flex flex-col gap-1">
                  <Label htmlFor={sellsId}>{AVALON_SET_UP.question}</Label>
                  <Textarea
                    id={sellsId}
                    rows={2}
                    value={sells}
                    maxLength={AVALON_SET_UP.max}
                    placeholder={AVALON_SET_UP.example}
                    onChange={(event) => setSells(event.target.value)}
                  />
                </div>
              ) : null}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <Label htmlFor={nameId}>Name</Label>
                    <span className="text-xs text-muted-foreground">
                      {m(AVALON_AGENTS_COPY.required)}
                    </span>
                  </div>
                  <Input
                    id={nameId}
                    value={name}
                    required
                    aria-required
                    maxLength={AVALON_LEAD_NAME_MAX}
                    autoFocus
                    onChange={(event) => setName(event.target.value)}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor={areaId}>Area</Label>
                  <Input
                    id={areaId}
                    value={area}
                    placeholder="Finance, Support…"
                    aria-invalid={areaInvalid}
                    onChange={(event) => setArea(event.target.value)}
                  />
                  {areaInvalid ? (
                    <p className="text-xs text-destructive-foreground">
                      Use a word or two in plain letters, such as Finance.
                    </p>
                  ) : null}
                </div>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor={charterId}>{AVALON_AGENTS_COPY.charterLabel}</Label>
                <Textarea
                  id={charterId}
                  rows={3}
                  value={charter}
                  aria-invalid={charter.length > AVALON_LEAD_CHARTER_MAX}
                  onChange={(event) => setCharter(event.target.value)}
                />
                {charter.length > AVALON_LEAD_CHARTER_MAX ? (
                  <p className="text-xs text-destructive-foreground">
                    {`${charter.length - AVALON_LEAD_CHARTER_MAX} characters too long.`}
                  </p>
                ) : null}
              </div>
              {lead === null && !loadingLeads && model !== null ? (
                <fieldset className="flex flex-col gap-1.5">
                  <legend className="mb-1 text-sm font-medium">{AVALON_LEAD_MODELS.title}</legend>
                  <AvalonAgentModelPicker
                    environmentId={environmentId}
                    disabled={busy}
                    label={AVALON_LEAD_MODELS.title}
                    selection={model}
                    onChange={setPickedModel}
                  />
                </fieldset>
              ) : null}
              <div className="flex flex-col gap-1">
                <Label htmlFor={introId}>{AVALON_AGENTS_COPY.introLabel}</Label>
                <Textarea
                  id={introId}
                  rows={2}
                  value={intro}
                  aria-invalid={intro.length > AVALON_LEAD_INTRO_MAX}
                  placeholder={AVALON_AGENTS_COPY.charterExample}
                  onChange={(event) => setIntro(event.target.value)}
                />
                {intro.length > AVALON_LEAD_INTRO_MAX ? (
                  <p className="text-xs text-destructive-foreground">
                    {`${intro.length - AVALON_LEAD_INTRO_MAX} characters too long.`}
                  </p>
                ) : null}
              </div>
              {lead === null ? (
                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor={characterId}>{AVALON_AGENT_PAGE.characterField}</Label>
                    <label className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Checkbox
                        checked={writeForMe}
                        disabled={character.trim() !== ""}
                        onCheckedChange={(checked) => setWriteForMe(checked === true)}
                      />
                      {AVALON_AGENT_PAGE.writeForMe}
                    </label>
                  </div>
                  <Textarea
                    id={characterId}
                    rows={2}
                    value={character}
                    disabled={writeForMe}
                    placeholder={AVALON_AGENT_PAGE.characterPlaceholder}
                    onChange={(event) => setCharacter(event.target.value)}
                  />
                  {writeForMe ? (
                    <p className="text-xs text-muted-foreground">
                      {AVALON_AGENT_PAGE.writeForMeDetail}
                    </p>
                  ) : null}
                </div>
              ) : null}
              {error === null ? null : (
                <Alert variant="error">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={discard.close}>
              Cancel
            </Button>
            <Button type="submit" disabled={!canSave} aria-busy={busy}>
              {lead === null ? "Create agent" : "Save changes"}
            </Button>
          </DialogFooter>
        </form>
        {discard.ask}
      </DialogPopup>
    </Dialog>
  );
}
