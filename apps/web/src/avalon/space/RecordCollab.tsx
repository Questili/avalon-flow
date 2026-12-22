import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import {
  avalonSpaceRecordCollab,
  type AvalonSpaceRecordCollabTarget,
} from "@t3tools/client-runtime/avalon/avalonSpaceRecordActions";
import { AVALON_WORK_STEPS } from "@t3tools/client-runtime/avalon/avalonWork";
import { useAvalonSpaceRecordCollab } from "@t3tools/client-runtime/avalon/react/avalonSpaceRecordCollab";
import { MessagesSquareIcon, PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Input } from "../../components/ui/input";
import { cn } from "../../lib/utils";
import { avalonHookApp } from "../avalonHookApp";
import { useAvalonOpenChat } from "../useAvalonOpenChat";
import { avalonListsOf, useAvalonLists } from "../useAvalonMoney";
import type { Kit } from "./kit";
import { SpaceHeading } from "./surfaces";

/** A custom record's Discuss button and checklist, as its list turns them on. */
export function RecordCollab({ kit, record }: { kit: Kit; record: AvalonSpaceRecordCollabTarget }) {
  const lists = useAvalonLists(kit.target, { enabled: true });
  const def = avalonListsOf(lists).find((one) => one.list === record.registerId);
  const openChat = useAvalonOpenChat();
  const collab = useAvalonSpaceRecordCollab(avalonHookApp, record, kit.m, (chatId) =>
    openChat(record.environmentId, record.orgId, chatId),
  );
  const shown = avalonSpaceRecordCollab(record, def);
  const [draft, setDraft] = useState("");
  const [refused, setRefused] = useState<string | null>(null);
  const discuss = shown.discuss && collab.canDiscuss;
  const steps = shown.steps;
  if (!discuss && !steps) return null;
  const editable = steps?.editable === true && collab.canChangeSteps;
  const busy = collab.busy !== null;
  const add = () => {
    void collab.addStep(draft).then((problem) => {
      if (problem === undefined) return;
      setRefused(problem);
      if (problem === null) setDraft((text) => (text === draft ? "" : text));
    });
  };
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {discuss ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" disabled={busy} onClick={() => void collab.discuss()}>
            <MessagesSquareIcon />
            {collab.busy === "discuss"
              ? kit.m(AVALON_SPACE_COPY.loading)
              : kit.m(AVALON_SPACE_COPY.discuss)}
          </Button>
          <p className="text-xs text-muted-foreground">{kit.m(AVALON_SPACE_COPY.discussHint)}</p>
        </div>
      ) : null}
      {steps ? (
        <section aria-label={AVALON_WORK_STEPS.title} className="flex min-w-0 flex-col gap-2">
          <SpaceHeading title={AVALON_WORK_STEPS.title} aside={steps.count} />
          {steps.items.length ? (
            <ul className="flex flex-col">
              {steps.items.map((item) => (
                <li key={item.index + ":" + item.title} className="flex min-h-9 items-center gap-2">
                  <Checkbox
                    checked={item.done}
                    disabled={!editable || busy}
                    aria-label={editable ? item.label : item.title}
                    onCheckedChange={() => void collab.tick(item.index)}
                  />
                  <span
                    className={cn(
                      "min-w-0 flex-1 text-sm wrap-break-word",
                      item.done ? "text-muted-foreground line-through" : "text-foreground",
                    )}
                  >
                    {item.title}
                  </span>
                  {editable ? (
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      disabled={busy}
                      aria-label={AVALON_WORK_STEPS.remove + ": " + item.title}
                      onClick={() => void collab.removeStep(item.index)}
                    >
                      <XIcon className="text-destructive-foreground" />
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
          {editable ? (
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-32 flex-1">
                <Input
                  value={draft}
                  disabled={busy}
                  placeholder={AVALON_WORK_STEPS.placeholder}
                  aria-label={AVALON_WORK_STEPS.add}
                  aria-invalid={refused !== null}
                  onChange={(event) => {
                    setDraft(event.target.value);
                    setRefused(null);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      add();
                    }
                  }}
                />
              </div>
              <Button
                size="icon-sm"
                variant="outline"
                aria-label={AVALON_WORK_STEPS.add}
                disabled={busy || !draft.trim()}
                onClick={add}
              >
                <PlusIcon />
              </Button>
            </div>
          ) : null}
          {refused ? (
            <p role="alert" className="text-xs text-destructive-foreground">
              {refused}
            </p>
          ) : null}
        </section>
      ) : null}
      {collab.problem ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {collab.problem}
        </p>
      ) : null}
    </div>
  );
}
