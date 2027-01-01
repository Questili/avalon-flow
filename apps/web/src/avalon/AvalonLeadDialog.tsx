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
  avalonLeadInheritedModel,
  AVALON_AGENTS_COPY,
} from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import { avalonFormTyped } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useNavigate, useRouter } from "@tanstack/react-router";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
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
import { environmentSession, useEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import { avalonClient, refreshAvalonAgents } from "./avalonClient";
import { useAvalonFormDiscard } from "./AvalonFormDiscard";
import { AvalonAgentModelPicker } from "./AvalonAgentModelPicker";
import { useAvalonAgentModels } from "./useAvalonAgentModels";
import { prefillAvalonDraft } from "./avalonDraft";
import { avalonSettingsSectionIn, openAvalonAiAccounts } from "./avalonSettingsAddress";
import { avalonLeadFormAtom, type AvalonLeadFormTarget } from "./avalonLeadForm";

const closeLeadForm = () => appAtomRegistry.set(avalonLeadFormAtom, null);

/** The create-or-edit lead form, wherever it was opened from. Mounted once, on Avalon's page. */
export function AvalonLeadDialogHost() {
  const target = useAtomValue(avalonLeadFormAtom);
  if (target === null || target.signingIn === true) return null;
  return (
    <AvalonLeadDialog
      key={`${target.environmentId}:${target.lead?.agentId ?? "new"}`}
      target={target}
    />
  );
}

/** Agents run on Claude unless the host allows others, so sign-in starts there. */
const CLAUDE_INSTANCE = ProviderInstanceId.make("claudeAgent");

function AvalonLeadDialog(props: { readonly target: AvalonLeadFormTarget }) {
  const { environmentId, orgId, lead, draft } = props.target;
  const m = useMessages();
  const navigate = useNavigate();
  const router = useRouter();
  const create = useAtomCommand(avalonClient.leadCreate, { reportFailure: false });
  const update = useAtomCommand(avalonClient.leadUpdate, { reportFailure: false });
  const [initial] = useState(() =>
    lead === null ? { name: "", area: "", charter: "", intro: "" } : avalonLeadDraftOf(lead),
  );
  const leads = useAtomValue(avalonClient.leads({ environmentId, input: { orgId } }));
  const defaults = useAtomValue(avalonClient.agentDefaults({ environmentId, input: { orgId } }));
  const companyDefault = Option.getOrNull(AsyncResult.value(defaults))?.model;
  const loadingDefaults = lead === null && AsyncResult.isInitial(defaults);
  const { offered, withMediumEffort, checking } = useAvalonAgentModels(environmentId);
  const [pickedModel, setPickedModel] = useState<ModelSelection | null>(null);
  const preferred = pickedModel ?? companyDefault;
  const model = avalonLeadFormModel(offered, preferred, withMediumEffort);
  const inherited = avalonLeadInheritedModel(
    Option.getOrNull(
      AsyncResult.value(useAtomValue(environmentSession.sessionStateAtom(environmentId))),
    ),
    companyDefault,
  );
  const missingModel = lead === null && model === null && inherited === null;
  const waiting = loadingDefaults || (missingModel && checking);
  const noModel = avalonLeadNoModel(useEnvironmentScope(environmentId, AuthProvidersManageScope));
  const [character, setCharacter] = useState(draft?.character ?? "");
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

  const checked = avalonLeadDraftCheck({ name, area, charter, intro });
  const discard = useAvalonFormDiscard(
    avalonFormTyped(initial, { name, area, charter, intro }) ||
      character.trim() !== "" ||
      writeForMe ||
      pickedModel !== null,
    closeLeadForm,
  );
  const areaInvalid = area.trim() !== "" && avalonDomainSlug(area) === null;
  const canSave = checked.ok && !busy && !loadingDefaults && !missingModel;
  const createModel = avalonLeadCreateModel({
    firstAgent: companyDefault == null,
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
      setError(avalonLeadSaveProblem(cause, lead === null));
      return;
    }
    // The list names chats from the directory and the profile reads the lead list.
    refreshAvalonAgents(environmentId, orgId);
    closeLeadForm();
    if (lead !== null && avalonSettingsSectionIn(router.history.location.search) !== null) {
      // Edited from its page in Settings, which stays.
      const { agentId } = lead;
      appAtomRegistry.refresh(avalonClient.agentPage({ environmentId, input: { orgId, agentId } }));
      return;
    }
    // Someone who manages it with no chat with it stays where they are.
    const unopened = Option.getOrNull(AsyncResult.value(leads))?.unopened ?? [];
    if (lead !== null && unopened.some((one) => one.agentId === lead.agentId)) return;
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
              ) : missingModel ? (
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
                            draft: { name, area, charter, intro, character, writeForMe },
                          });
                          openAvalonAiAccounts(router.history, CLAUDE_INSTANCE);
                        }}
                      >
                        {m(noModel.signIn)}
                      </Button>
                    )}
                  </AlertDescription>
                </Alert>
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
              {lead === null && model === null && inherited !== null ? (
                <div className="flex flex-col gap-1">
                  <span className="text-sm font-medium">{AVALON_LEAD_MODELS.title}</span>
                  <span className="text-sm text-muted-foreground wrap-anywhere">{inherited}</span>
                </div>
              ) : lead === null && !loadingDefaults && model !== null ? (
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
