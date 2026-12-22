import { useAtomValue } from "@effect/atom-react";
import { useKinOwnerLevel, useKinPlaceReach, useKinViewerScope } from "./useKinOwnerLevel";
import {
  KIN_SEARCH,
  kinSearchHint,
  kinSearchHit,
  kinSearchPlaceholder,
  type KinSearchHitView,
  type KinSearchMessageRow,
} from "@t3tools/client-runtime/kin/kinDocs";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Switch } from "../components/ui/switch";
import type { KinEngineSearchHit } from "@t3tools/contracts";
import { EngineSearchHits } from "./engine/EngineSearchHits";
import { useKinEngineSearch } from "./engine/useEngineSearch";
import { kinGroupFormAtom } from "./kinGroupForm";
import { kinLeadFormAtom } from "./kinLeadForm";
import { KinSearchHits } from "./KinSearchHits";
import { KinWorkNotice } from "./KinWorkParts";
import { useKinSearch } from "./useKinDocs";
import type { KinWorkTarget } from "./useKinWork";
import { useKinShell } from "./useKinShell";

/** One search box over tasks, clients, contacts, projects, docs, money and, for the owner level, memory. */
export function KinSearchDialog(
  props: KinWorkTarget & {
    readonly onOpen: (hit: KinSearchHitView) => void;
    readonly onClose: () => void;
    /** Words the box opens with, such as Tasks' "Search all Spaces"; the host still decides the hits. */
    readonly initialText?: string;
  },
) {
  const groupForm = useAtomValue(kinGroupFormAtom);
  const leadForm = useAtomValue(kinLeadFormAtom);
  const { state, search } = useKinSearch(props, null);
  const engine = useKinEngineSearch(props, state.text, state.closed);
  const [initialText] = useState(() => props.initialText?.trim() ?? "");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the host once for the words the box was opened with
  useEffect(() => {
    if (initialText !== "") search.setText(initialText);
  }, [search, initialText]);
  const scope = useKinViewerScope(props.environmentId);
  const shell = useKinShell(props.environmentId);
  // The host finds no money for a teammate without it, so neither the box nor its hint names it.
  const ownerLevel = useKinOwnerLevel(props.environmentId);
  const reach = useKinPlaceReach(props.environmentId);
  const seesMoney = ownerLevel || reach?.money === true;
  const placeholder = kinSearchPlaceholder(shell, seesMoney);
  const closedId = useId();
  const resultsRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  // A message opens its chat at that message, as a notice's tap does; the dialog goes with it.
  const openMessage = (row: Pick<KinSearchMessageRow, "chatId" | "messageId">) => {
    props.onClose();
    void navigate({
      to: "/kin/$environmentId/$orgId/$chatId",
      params: { environmentId: props.environmentId, orgId: props.orgId, chatId: row.chatId },
      search: { message: row.messageId },
    });
  };
  const openEngine = (hit: KinEngineSearchHit) => {
    props.onClose();
    void navigate({
      to: "/kin/$environmentId/$orgId/engine/$space",
      params: { environmentId: props.environmentId, orgId: props.orgId, space: hit.space },
      search: { record: hit.id },
    });
  };
  // Enter in the box opens the first result; the arrows move focus through the result buttons,
  // where Enter is the button's own click.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return;
    const fromBox = event.target === inputRef.current;
    const first = state.hits?.[0];
    const engineFirst =
      engine.state.answered === state.text.trim() ? engine.state.hits?.[0] : undefined;
    const said = state.messages[0];
    const text = state.text.trim();
    if (event.key === "Enter" && fromBox && text !== "") {
      event.preventDefault();
      // Results still on screen from the words before these are not what Enter was pressed on.
      if (state.answered !== text && engine.state.answered !== text) return;
      if (first !== undefined && state.answered === text) props.onOpen(kinSearchHit(first, shell));
      else if (engineFirst !== undefined) openEngine(engineFirst);
      else if (said !== undefined && state.answered === text) openMessage(said);
      return;
    }
    const rows = Array.from(
      resultsRef.current?.querySelectorAll<HTMLButtonElement>("button[data-kin-search-row]") ?? [],
    );
    const at = rows.findIndex((row) => row === event.target);
    const typing =
      (event.key.length === 1 || event.key === "Backspace") &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey;
    // Typing on a result goes on in the box: focus moves before the browser enters the key.
    if (typing && at !== -1) return inputRef.current?.focus();
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    if (!fromBox && at === -1) return;
    event.preventDefault();
    const next = event.key === "ArrowDown" ? Math.min(at + 1, rows.length - 1) : at - 1;
    (next < 0 ? inputRef.current : rows[next])?.focus();
  };
  if (groupForm !== null || leadForm !== null) return null;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{KIN_SEARCH.title}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="flex min-h-64 flex-col gap-3" onKeyDown={onKeyDown}>
            <Input
              ref={inputRef}
              type="search"
              autoFocus
              autoComplete="off"
              aria-label={placeholder}
              placeholder={placeholder}
              value={state.text}
              onChange={(event) => search.setText(event.currentTarget.value)}
            />
            <div className="flex items-center gap-2">
              <Switch id={closedId} checked={state.closed} onCheckedChange={search.setClosed} />
              <Label htmlFor={closedId}>{KIN_SEARCH.includeClosed}</Label>
            </div>
            {state.text.trim() === "" ? (
              <KinWorkNotice {...kinSearchHint(scope, shell, seesMoney)} />
            ) : (
              <div ref={resultsRef} className="contents">
                <EngineSearchHits state={engine.state} onOpen={openEngine} />
                {(engine.state.hits?.length ?? 0) > 0 &&
                state.hits?.length === 0 &&
                state.messages.length === 0 ? null : (
                  <KinSearchHits
                    state={state}
                    scope={scope}
                    shell={shell}
                    onRetry={() => {
                      search.retry();
                      engine.retry();
                    }}
                    onOpen={props.onOpen}
                    onOpenMessage={openMessage}
                  />
                )}
              </div>
            )}
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
