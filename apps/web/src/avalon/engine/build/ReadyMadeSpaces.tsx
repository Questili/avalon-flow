import { useAtomValue } from "@effect/atom-react";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import { avalonDraftFixAll } from "@t3tools/client-runtime/avalon/engine/drafts";
import {
  AVALON_READY_MADE_COPY as COPY,
  avalonReadyMade,
} from "@t3tools/client-runtime/avalon/engine/readyMade";
import { avalonLeadNoModel } from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import { AuthProvidersManageScope, type AvalonEngineStarter } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { useId, type ReactNode } from "react";

import { Alert, AlertAction, AlertDescription } from "../../../components/ui/alert";
import { Button } from "../../../components/ui/button";
import { Spinner } from "../../../components/ui/spinner";
import { Textarea } from "../../../components/ui/textarea";
import { cn } from "../../../lib/utils";
import { appAtomRegistry } from "../../../rpc/atomRegistry";
import { useEnvironmentScope } from "../../../state/session";
import { retryAvalonAccess } from "../../avalonClient";
import { avalonAiAccountsAtom, useAvalonSpaceAsk, useAvalonTellChief } from "../../avalonNavSpaces";
import { AvalonLoadFailed } from "../../AvalonWorkParts";
import {
  SPACE_HAIRLINE,
  SPACE_RAISED,
  SPACE_ROW_STATES,
  SpaceRowSkeletons,
} from "../../space/surfaces";
import { useAvalonAgentModels } from "../../useAvalonAgentModels";
import { useAvalonHostAt } from "../../useAvalonHost";
import { useAvalonOwnerLevel } from "../../useAvalonOwnerLevel";
import type { AvalonWorkTarget } from "../../useAvalonWork";
import { avalonEngineShownAtom } from "../avalonEngineHooks";
import { engineIcon } from "../engineIcon";
import { useAvalonEngineStarterAdd, useAvalonEngineStarters } from "./avalonEngineBuildHooks";

/** Goes to a Space, or to the draft of one. */
function useOpenEngineSpace({ environmentId, orgId }: AvalonWorkTarget) {
  const navigate = useNavigate();
  return (space: string, draft = false) =>
    void navigate({
      to: draft
        ? "/avalon/$environmentId/$orgId/engine/$space/draft"
        : "/avalon/$environmentId/$orgId/engine/$space",
      params: { environmentId, orgId, space },
    });
}

/** Adding one, with what to say when it wasn't. */
export function useAddReadyMade(target: AvalonWorkTarget, onAdded: () => void) {
  const m = useMessages();
  const { add, adding, failed, may } = useAvalonEngineStarterAdd(target);
  const tellChief = useAvalonTellChief(target);
  const open = useOpenEngineSpace(target);
  const online = avalonHostLink(useAvalonHostAt(target.environmentId)) === "connected";
  return {
    adding,
    disabled: adding !== null || !online || !may,
    add: async (one: Pick<AvalonEngineStarter, "space" | "name">) => {
      if (!(await add(one))) return;
      onAdded();
      open(one.space);
    },
    problem:
      failed === null ? null : (
        <Alert variant="error">
          <AlertDescription>{m(failed.say ?? COPY.notAdded(failed.name))}</AlertDescription>
          {failed.problems.length === 0 || tellChief === null ? null : (
            <AlertAction>
              <Button
                size="xs"
                variant="outline"
                onClick={() => void tellChief(avalonDraftFixAll(m, failed.name, failed.problems))}
              >
                {m(COPY.send)}
              </Button>
            </AlertAction>
          )}
        </Alert>
      ),
  };
}

export function AddReadyMadeButton(props: {
  /** The one thing to do where it stands. */
  readonly main?: boolean;
  readonly adding: boolean;
  readonly disabled: boolean;
  readonly name: string;
  readonly onAdd: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  if (props.adding)
    return (
      <span role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
        <Spinner className="size-3.5" />
        {m(COPY.adding)}
      </span>
    );
  return (
    <Button
      size="sm"
      variant={props.main === true ? "default" : "outline"}
      disabled={props.disabled}
      aria-label={gt`Add ${{ name: props.name }}`}
      onClick={props.onAdd}
    >
      {m(COPY.add)}
    </Button>
  );
}

/**
 * Where a Space starts: the ready-made ones not in use, each a tap from being live, and a box for
 * anything else. A new company's Home, and the New Space dialog.
 */
export function ReadyMadeSpaces(props: {
  readonly target: AvalonWorkTarget;
  /** Lists what is being built as well, where nothing beside this does. */
  readonly withDrafts?: boolean;
  readonly onLook: (starter: AvalonEngineStarter) => void;
  /** Something was opened from here. */
  readonly onDone: () => void;
}) {
  const { target, onDone } = props;
  const m = useMessages();
  const gt = useGT();
  const owner = useAvalonOwnerLevel(target.environmentId);
  const online = avalonHostLink(useAvalonHostAt(target.environmentId)) === "connected";
  const starters = useAvalonEngineStarters(target, owner);
  const shown = useAtomValue(avalonEngineShownAtom(target));
  const open = useOpenEngineSpace(target);
  const adds = useAddReadyMade(target, onDone);
  const row = cn("flex items-center gap-3 px-4 py-3", SPACE_ROW_STATES);
  const line = (
    icon: AvalonEngineStarter["icon"],
    name: string,
    says: string | null,
  ): ReactNode => {
    const Icon = engineIcon(icon);
    return (
      <>
        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="flex min-w-0 flex-col">
          <span className="text-sm font-medium text-foreground">{name}</span>
          {says === null ? null : (
            <span className="text-pretty text-xs text-muted-foreground">{says}</span>
          )}
        </span>
      </>
    );
  };
  const opens =
    "flex min-w-0 flex-1 items-center gap-3 rounded-sm text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";
  const { drafts, offered, hasChoices } = avalonReadyMade(
    starters._tag === "ready" ? starters.value.starters : [],
    props.withDrafts === true ? shown.drafts : [],
  );

  return (
    <div className="flex flex-col gap-3">
      {adds.problem}
      {owner && starters._tag === "failed" ? (
        <AvalonLoadFailed
          what={gt`Couldn't load ready-made Spaces`}
          cause={starters.cause}
          onRetry={() => {
            retryAvalonAccess(target.environmentId);
            starters.refresh();
          }}
        />
      ) : null}
      {owner && starters._tag === "loading" && online ? <SpaceRowSkeletons rows={5} /> : null}
      <ul
        className={cn("divide-y overflow-hidden rounded-xl", SPACE_HAIRLINE, SPACE_RAISED)}
        data-avalon-ready-made=""
      >
        {drafts.map((draft) => (
          <li key={`draft:${draft.draftId}`} className={row}>
            <button
              type="button"
              className={opens}
              onClick={() => (onDone(), open(draft.draftId, true))}
            >
              {line(draft.icon, draft.name, m(COPY.draft))}
            </button>
          </li>
        ))}
        {offered.map((one) => (
          <li key={one.space} className={row} data-engine-starter={one.space}>
            <button
              type="button"
              className={opens}
              onClick={() => {
                if (one.status === "available") return props.onLook(one);
                onDone();
                open(one.space, one.status === "draft");
              }}
            >
              {line(one.icon, one.name, one.summary)}
            </button>
            {one.status === "available" ? (
              <AddReadyMadeButton
                name={one.name}
                adding={adds.adding === one.space}
                disabled={adds.disabled}
                onAdd={() => void adds.add(one)}
              />
            ) : (
              <span className="shrink-0 text-xs text-muted-foreground">
                {m(one.status === "draft" ? COPY.draft : COPY.archived)}
              </span>
            )}
          </li>
        ))}
        <li className="flex flex-col gap-2 px-4 py-3">
          <SomethingElse target={target} hasChoices={hasChoices} onDone={onDone} />
        </li>
      </ul>
    </div>
  );
}

/** Says what to keep track of to the Chief of staff. Without an AI account it signs one in first. */
function SomethingElse(props: {
  readonly target: AvalonWorkTarget;
  readonly hasChoices: boolean;
  readonly onDone: () => void;
}) {
  const { target, hasChoices, onDone } = props;
  const { environmentId, orgId } = target;
  // Home and the New Space dialog can both be showing one.
  const wordsId = useId();
  const m = useMessages();
  const navigate = useNavigate();
  const tellChief = useAvalonTellChief(target);
  const ask = useAvalonSpaceAsk(target, tellChief, m);
  const { checking, offered } = useAvalonAgentModels(environmentId);
  const canSignIn = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const stuck = tellChief === null && offered.length === 0 && !checking && !canSignIn;
  const askLabel = m(AVALON_ENGINE_PAGE_COPY.newSpaceAsk);
  const submit = async () => {
    if (ask.words.trim() === "") return;
    if (tellChief !== null) return void ((await ask.send()) && onDone());
    ask.wait();
    onDone();
    // Home is where a new company's Chief of staff is made, and then these are sent.
    void navigate({ to: "/avalon/$environmentId/$orgId", params: { environmentId, orgId } });
    if (offered.length === 0) appAtomRegistry.set(avalonAiAccountsAtom, target);
  };
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {hasChoices ? (
        <label htmlFor={wordsId} className="text-sm font-medium text-foreground">
          {m(COPY.other)}
        </label>
      ) : null}
      <Textarea
        id={wordsId}
        rows={2}
        value={ask.words}
        disabled={ask.busy || stuck}
        aria-label={hasChoices ? undefined : askLabel}
        placeholder={askLabel}
        onChange={(event) => ask.setWords(event.target.value)}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
            event.preventDefault();
            void submit();
          }
        }}
      />
      {stuck ? (
        <p className="text-xs text-muted-foreground">{m(avalonLeadNoModel(false).detail)}</p>
      ) : ask.problem === null ? null : (
        <Alert variant="error">
          <AlertDescription>{ask.problem}</AlertDescription>
        </Alert>
      )}
      <Button
        type="submit"
        size="sm"
        variant="outline"
        className="self-end"
        disabled={ask.busy || stuck || ask.words.trim() === ""}
        aria-busy={ask.busy}
      >
        {m(COPY.send)}
      </Button>
    </form>
  );
}
