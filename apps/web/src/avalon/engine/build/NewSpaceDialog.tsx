import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import type { AvalonEngineStarter } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArrowLeftIcon, MessageSquareIcon, SlidersHorizontalIcon } from "lucide-react";
import { useState } from "react";

import { Alert, AlertDescription } from "../../../components/ui/alert";
import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../../components/ui/dialog";
import { Separator } from "../../../components/ui/separator";
import { Skeleton } from "../../../components/ui/skeleton";
import { Textarea } from "../../../components/ui/textarea";
import { toastManager } from "../../../components/ui/toast";
import { cn } from "../../../lib/utils";
import { retryAvalonAccess } from "../../avalonClient";
import { useAvalonAskChief } from "../../avalonNavSpaces";
import { engineIcon } from "../engineIcon";
import { AvalonLoadFailed } from "../../AvalonWorkParts";
import { SPACE_RAISED, SPACE_ROW_STATES, SpaceHeading, SpaceNote } from "../../space/surfaces";
import { useAvalonHostAt } from "../../useAvalonHost";
import { useAvalonOwnerLevel } from "../../useAvalonOwnerLevel";
import type { AvalonWorkTarget } from "../../useAvalonWork";
import { useAvalonEngineStarters, useAvalonEngineStarterUse } from "./avalonEngineBuildHooks";
import { StarterPreview } from "./StarterPreview";

/** The "+" flow beside Spaces: describe what to track or preview and start a ready-made Space. */
export function NewSpaceDialog(props: {
  readonly target: AvalonWorkTarget;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onDone: () => void;
}) {
  const { target, open, onOpenChange } = props;
  const gt = useGT();
  const navigate = useNavigate();
  const owner = useAvalonOwnerLevel(target.environmentId);
  const askChief = useAvalonAskChief(target);
  const online = avalonHostLink(useAvalonHostAt(target.environmentId)) === "connected";

  const [words, setWords] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [picked, setPicked] = useState<AvalonEngineStarter | null>(null);

  const starters = useAvalonEngineStarters(target, open && owner);
  const starterUse = useAvalonEngineStarterUse(target);

  const closeAll = () => {
    setPicked(null);
    setSendError(null);
    starterUse.clear();
    onOpenChange(false);
  };

  const startChat = async (prompt: string) => {
    if (askChief === null) return;
    setSending(true);
    setSendError(null);
    const problem = await askChief(prompt);
    setSending(false);
    if (problem !== null) {
      setSendError(problem);
      return;
    }
    setWords("");
    closeAll();
    props.onDone();
  };

  const submitWords = () => {
    const clean = words.trim();
    const prompt = clean
      ? gt({
          context: "chat box carrying the user's words for a new Space",
        })`I'd like a new Space to keep track of: ${{ clean }}`
      : gt({ context: "chat box, the person finishes the sentence" })`I'd like a new Space for `;
    void startChat(prompt);
  };

  const openSpace = (space: string, asDraft: boolean) => {
    closeAll();
    props.onDone();
    void navigate({
      to: asDraft
        ? "/avalon/$environmentId/$orgId/engine/$space/draft"
        : "/avalon/$environmentId/$orgId/engine/$space",
      params: { environmentId: target.environmentId, orgId: target.orgId, space },
    });
  };

  const applyPickedStarter = async (starter: AvalonEngineStarter) => {
    if (starter.status === "live" || starter.status === "archived") {
      openSpace(starter.space, false);
      return;
    }
    if (starter.status === "draft") {
      openSpace(starter.space, true);
      return;
    }
    const created = await starterUse.createDraft(starter.space);
    if (created === null) return;
    toastManager.add({
      type: "success",
      title: gt`${{ name: starter.name }} is ready to try as a draft.`,
    });
    openSpace(created.draftId, true);
  };

  const statusBadge = (status: AvalonEngineStarter["status"]) => {
    switch (status) {
      case "live":
        return <Badge size="sm" variant="success">{gt`Live`}</Badge>;
      case "draft":
        return <Badge size="sm" variant="info">{gt`Draft`}</Badge>;
      case "archived":
        return <Badge size="sm" variant="outline">{gt`Archived`}</Badge>;
      default:
        return null;
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setPicked(null);
          setSendError(null);
          starterUse.clear();
        }
        onOpenChange(next);
      }}
    >
      <DialogPopup
        className={picked === null ? "max-w-2xl" : "max-w-4xl"}
        data-avalon-new-space-dialog=""
      >
        {picked === null ? (
          <>
            <DialogHeader>
              <DialogTitle>{gt`What do you need to keep track of?`}</DialogTitle>
              <DialogDescription>
                {owner
                  ? gt`Describe it in your own words to build one with your Chief of staff, or start from a ready-made Space.`
                  : gt`Describe what your team needs to track and send it to your Chief of staff.`}
              </DialogDescription>
            </DialogHeader>
            <DialogPanel>
              <div className="flex flex-col gap-5">
                <div className="flex flex-col gap-2.5">
                  {askChief === null ? (
                    <Alert variant="info">
                      <AlertDescription>
                        {gt`Set up a Chief of staff to describe a custom Space in chat. You can still start from a ready-made Space below.`}
                      </AlertDescription>
                    </Alert>
                  ) : (
                    <>
                      <Textarea
                        rows={3}
                        value={words}
                        disabled={sending}
                        aria-label={gt`What do you need to keep track of?`}
                        placeholder={gt`For example: client bookings with session packages, or site visits and approvals`}
                        onChange={(event) => setWords(event.target.value)}
                        onKeyDown={(event) => {
                          if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                            event.preventDefault();
                            submitWords();
                          }
                        }}
                      />
                      {sendError === null ? null : (
                        <Alert variant="error">
                          <AlertDescription>{sendError}</AlertDescription>
                        </Alert>
                      )}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs text-muted-foreground">
                          {owner
                            ? gt`Your Chief of staff builds a draft you can try before anyone sees it.`
                            : gt`Only an owner can publish Spaces, so this opens a chat to propose one.`}
                        </span>
                        <Button
                          size="sm"
                          disabled={sending || !online}
                          aria-busy={sending}
                          onClick={submitWords}
                        >
                          <MessageSquareIcon />
                          {words.trim().length > 0
                            ? gt`Build with Chief of staff`
                            : gt`Ask Chief of staff`}
                        </Button>
                      </div>
                    </>
                  )}
                </div>

                {owner ? (
                  <>
                    <Separator />
                    <div className="flex flex-col gap-3">
                      <SpaceHeading
                        title={gt`Ready-made Spaces`}
                        count={starters._tag === "ready" ? starters.value.starters.length : null}
                        aside={gt`Preview before adding`}
                      />
                      {!online && starters._tag !== "ready" ? (
                        <Alert variant="info">
                          <AlertDescription>
                            {gt`You're offline. Connect to browse ready-made Spaces.`}
                          </AlertDescription>
                        </Alert>
                      ) : starters._tag === "loading" ? (
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2" aria-hidden>
                          {["a", "b", "c", "d"].map((key) => (
                            <div
                              key={key}
                              className={cn("flex flex-col gap-2 rounded-xl p-3.5", SPACE_RAISED)}
                            >
                              <Skeleton className="h-4 w-1/2" />
                              <Skeleton className="h-3.5 w-4/5" />
                            </div>
                          ))}
                        </div>
                      ) : starters._tag === "failed" ? (
                        <AvalonLoadFailed
                          what={gt`Couldn't load ready-made Spaces`}
                          cause={starters.cause}
                          onRetry={() => {
                            retryAvalonAccess(target.environmentId);
                            starters.refresh();
                          }}
                        />
                      ) : starters._tag === "refused" || starters._tag === "gone" ? (
                        <Alert variant="info">
                          <AlertDescription>
                            {gt`Only an owner can browse and add ready-made Spaces.`}
                          </AlertDescription>
                        </Alert>
                      ) : starters.value.starters.length === 0 ? (
                        <SpaceNote>{gt`No ready-made Spaces are available yet.`}</SpaceNote>
                      ) : (
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                          {starters.value.starters.map((one) => {
                            const Icon = engineIcon(one.icon);
                            return (
                              <button
                                key={one.space}
                                type="button"
                                data-engine-starter={one.space}
                                className={cn(
                                  "flex min-h-22 flex-col items-start gap-1.5 rounded-xl p-3.5 text-start",
                                  SPACE_RAISED,
                                  SPACE_ROW_STATES,
                                )}
                                onClick={() => {
                                  starterUse.clear();
                                  setPicked(one);
                                }}
                              >
                                <div className="flex w-full items-center gap-2">
                                  <Icon
                                    className="size-4 shrink-0 text-muted-foreground"
                                    aria-hidden
                                  />
                                  <span className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">
                                    {one.name}
                                  </span>
                                  {statusBadge(one.status)}
                                </div>
                                <p className="line-clamp-2 text-xs text-muted-foreground wrap-anywhere">
                                  {one.summary}
                                </p>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </>
                ) : null}
              </div>
            </DialogPanel>
          </>
        ) : (
          <>
            <DialogHeader>
              <div className="flex items-center gap-2 pe-8">
                <Button
                  size="xs"
                  variant="ghost-muted"
                  onClick={() => {
                    starterUse.clear();
                    setPicked(null);
                  }}
                >
                  <ArrowLeftIcon />
                  {gt`Ready-made Spaces`}
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <DialogTitle>{picked.name}</DialogTitle>
                {statusBadge(picked.status)}
              </div>
              <DialogDescription>{picked.summary}</DialogDescription>
            </DialogHeader>
            <DialogPanel>
              <div className="flex flex-col gap-3">
                {starterUse.problem === null ? null : (
                  <Alert variant="error">
                    <AlertDescription>{starterUse.problem}</AlertDescription>
                  </Alert>
                )}
                {sendError === null ? null : (
                  <Alert variant="error">
                    <AlertDescription>{sendError}</AlertDescription>
                  </Alert>
                )}
                <StarterPreview
                  key={picked.space}
                  target={target}
                  starter={picked}
                  online={online}
                />
              </div>
            </DialogPanel>
            <DialogFooter>
              {askChief === null ? null : (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={sending || starterUse.busy || !online}
                  onClick={() =>
                    void startChat(gt`I'd like a Space like ${picked.name}, adjusted so that `)
                  }
                >
                  <SlidersHorizontalIcon />
                  {gt`Customize with Chief of staff`}
                </Button>
              )}
              <Button
                size="sm"
                disabled={
                  starterUse.busy || (picked.status === "available" && (!online || !starterUse.may))
                }
                aria-busy={starterUse.busy}
                onClick={() => void applyPickedStarter(picked)}
              >
                {picked.status === "live"
                  ? gt`Open ${{ name: picked.name }}`
                  : picked.status === "draft"
                    ? gt`Open draft`
                    : picked.status === "archived"
                      ? gt`View archived Space`
                      : gt`Use this Space`}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogPopup>
    </Dialog>
  );
}
