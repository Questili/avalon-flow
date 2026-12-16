import { HOME_COPY } from "@t3tools/client-runtime/kin/kinSpaceHome";
import { useRouter } from "@tanstack/react-router";
import { KIN_DEAL_STAGES } from "@t3tools/client-runtime/kin/kinDeals";
import { toastKinDone } from "../kinUndoToast";
import { openKinSettings } from "../kinSettingsAddress";
import { randomUUID } from "../../lib/utils";
import { CheckIcon } from "lucide-react";
import { KIN_SPACE_COPY as copy } from "@t3tools/client-runtime/kin/kinSpace";
import { TEAM_FIELDS_COPY as fieldsCopy } from "@t3tools/client-runtime/kin/react/kinTeamFields";
import {
  type ArchiveReceipt,
  kinTeamLayoutCreates,
  useTeamLayout,
} from "@t3tools/client-runtime/kin/react/kinTeamLayout";
import type { KinSpaceView } from "@t3tools/contracts";
import { useMessages } from "gt-react";
import { useRef, useState } from "react";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogPanel,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "../../components/ui/dialog";
import type { Send } from "./kit";
import { kinListsOf, useKinLists } from "../useKinMoney";
import { useKinShell } from "../useKinShell";
import type { KinWorkTarget } from "../useKinWork";
import { kinKeepFocus } from "../kinFocus";

export function TeamLayout({
  target,
  view,
  send,
  close,
}: {
  target: KinWorkTarget;
  view: KinSpaceView;
  send: Send;
  close: () => void;
}) {
  const m = useMessages();
  const router = useRouter();
  const shell = useKinShell(target.environmentId);
  const lists = useKinLists(target, { enabled: kinTeamLayoutCreates(view) });
  const finish = (space?: string, archived?: ArchiveReceipt) => {
    close();
    if (archived) toastKinDone(archived.receipt, null);
    if (space)
      void router.navigate({
        to: "/kin/$environmentId/$orgId/space/$space",
        params: { environmentId: target.environmentId, orgId: target.orgId, space },
      });
  };
  const edit = useTeamLayout(view, send.shape, finish, m, randomUUID, kinListsOf(lists), shell);
  // Layout and a field's form share one popup, so focus moves with the view: into the form, and
  // back to the button that opened it, never to the page or to a reused Cancel.
  const opener = useRef<string | null>(null);
  const [keepFocus] = useState(() =>
    kinKeepFocus((popup) => popup.querySelector<HTMLElement>("input, textarea")),
  );
  const opens = (key: string, open: () => void) => ({
    ref: (button: HTMLElement | null) => {
      if (button === null || opener.current !== key) return;
      opener.current = null;
      button.focus({ preventScroll: true });
    },
    onClick: () => {
      opener.current = key;
      open();
    },
  });
  const dialog = edit.dialog;
  if (dialog)
    return (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open && !edit.busy) dialog.cancel();
        }}
      >
        <DialogPopup showCloseButton={!edit.busy}>
          <DialogHeader>
            <DialogTitle>{dialog.title}</DialogTitle>
            {dialog.hint && <DialogDescription>{dialog.hint}</DialogDescription>}
          </DialogHeader>
          <DialogPanel>
            {dialog.impact && (
              <p className="text-sm whitespace-pre-line break-words">{dialog.impact}</p>
            )}
            {dialog.sources && (
              <LayoutOptions
                title={dialog.sources.label}
                options={dialog.sources.options}
                disabled={edit.busy}
              />
            )}
            {dialog.input && (
              <label className="flex flex-col gap-2 text-sm">
                {dialog.input.label}
                <Input
                  autoFocus
                  maxLength={60}
                  value={dialog.input.value}
                  onChange={(e) => dialog.input?.change(e.target.value)}
                  disabled={edit.busy}
                />
              </label>
            )}
            {edit.problem && (
              <p role="alert" className="text-sm text-destructive-foreground">
                {edit.problem}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button variant="outline" disabled={edit.busy} onClick={dialog.cancel}>
              {m(copy.cancel)}
            </Button>
            <Button disabled={edit.busy || !dialog.valid} onClick={dialog.save}>
              {dialog.submit}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    );
  const form = edit.fields?.form;
  // A field's form takes Team layout's place, as a step above does; its state stays in `edit`.
  if (form)
    return (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open && !edit.busy) form.cancel();
        }}
      >
        <DialogPopup ref={keepFocus} showCloseButton={!edit.busy}>
          <DialogHeader>
            <DialogTitle>{form.title}</DialogTitle>
            <DialogDescription>{form.hint}</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4 text-sm">
              {form.lists ? (
                <LayoutOptions
                  title={m(fieldsCopy.list)}
                  options={form.lists}
                  disabled={edit.busy}
                />
              ) : (
                <p className="wrap-anywhere">
                  {form.list}
                  {form.target && (
                    <>
                      {" "}
                      · <strong>{form.target}</strong>
                    </>
                  )}
                </p>
              )}
              {form.name && (
                <label className="flex flex-col gap-1">
                  {m(fieldsCopy.name)}
                  <Input
                    autoFocus
                    disabled={edit.busy}
                    value={form.name.value}
                    maxLength={60}
                    onValueChange={form.name.change}
                  />
                </label>
              )}
              {form.kinds && (
                <LayoutOptions
                  title={m(fieldsCopy.type)}
                  options={form.kinds}
                  disabled={edit.busy}
                />
              )}
              {form.choices && (
                <label className="flex flex-col gap-1">
                  {m(fieldsCopy.choices)}
                  <Textarea
                    disabled={edit.busy}
                    value={form.choices.value}
                    onChange={(event) => form.choices?.change(event.currentTarget.value)}
                  />
                </label>
              )}
              {form.step && <p className="text-muted-foreground">{m(fieldsCopy.step)}</p>}
              {form.issue && (
                <p aria-live="polite" className="text-muted-foreground">
                  {form.issue}
                </p>
              )}
            </div>
          </DialogPanel>
          {edit.problem && (
            <p role="alert" className="px-6 text-sm text-destructive-foreground">
              {edit.problem}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={edit.busy} onClick={form.cancel}>
              {m(copy.cancel)}
            </Button>
            <Button disabled={edit.busy || !form.valid} onClick={form.submit}>
              {form.title}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !edit.busy) close();
      }}
    >
      <DialogPopup ref={keepFocus}>
        <DialogHeader>
          <DialogTitle>{m(copy.teamLayout)}</DialogTitle>
          <DialogDescription>
            {m(view.from === "mine" ? copy.personalHint : copy.teamHint)}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4">
            {edit.parts.length > 0 && (
              <section className="flex flex-col gap-1">
                <h3 className="text-sm font-medium">{m(HOME_COPY.sections)}</h3>
                {edit.parts.map((part) => (
                  <div key={part.id} className="flex items-center justify-between gap-2">
                    <span className="min-w-0 text-sm wrap-anywhere">{part.label}</span>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={edit.busy}
                      onClick={part.run}
                      aria-label={
                        m(part.shown ? HOME_COPY.remove : HOME_COPY.add) + " " + part.label
                      }
                    >
                      {m(part.shown ? HOME_COPY.remove : HOME_COPY.add)}
                    </Button>
                  </div>
                ))}
              </section>
            )}
            {edit.blocks.map((block) => (
              <LayoutOptions
                key={block.id}
                title={block.title}
                options={block.modes}
                disabled={edit.busy}
              />
            ))}
            {edit.canUndo ? (
              <div>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={edit.busy || edit.changed}
                  onClick={edit.undo}
                >
                  {m(copy.undoTeam)}
                </Button>
              </div>
            ) : null}
            {edit.fields && (
              <section className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-medium">{m(fieldsCopy.heading)}</h3>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={edit.busy}
                    {...opens("add", edit.fields.add)}
                  >
                    {m(fieldsCopy.add)}
                  </Button>
                </div>
                {edit.fields.items.map((item) => (
                  <div
                    key={item.name}
                    role="group"
                    aria-label={item.label}
                    className="flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0 text-sm wrap-anywhere">
                      <p>{item.label}</p>
                      <p className="text-muted-foreground">{item.detail}</p>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {!item.retired && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={edit.busy}
                          {...opens(`rename:${item.name}`, item.rename)}
                        >
                          {m(fieldsCopy.rename)}
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={edit.busy}
                        {...opens(`toggle:${item.name}`, item.toggle)}
                      >
                        {m(item.retired ? fieldsCopy.restore : fieldsCopy.retire)}
                      </Button>
                    </div>
                  </div>
                ))}
              </section>
            )}
            {edit.editors.length > 0 && !edit.changed ? (
              <section className="flex flex-col gap-2">
                <h3 className="text-sm font-medium">{m(copy.editors)}</h3>
                <p className="text-sm text-muted-foreground">{m(copy.editorHint)}</p>
                {edit.editors.map((one) => (
                  <div
                    key={one.personId}
                    className="flex flex-wrap items-center justify-between gap-2"
                  >
                    <span className="text-sm wrap-anywhere">{one.name}</span>
                    <Button
                      size="sm"
                      disabled={edit.busy}
                      variant={one.confirm ? "default" : "outline"}
                      aria-label={
                        m(one.grant ? copy.addEditor : copy.removeEditor) +
                        ": " +
                        one.name +
                        (one.confirm ? " · " + m(copy.confirmEditor) : "")
                      }
                      onClick={one.choose}
                    >
                      {one.confirm
                        ? m(copy.confirmEditor)
                        : m(one.grant ? copy.addEditor : copy.removeEditor)}
                    </Button>
                  </div>
                ))}
              </section>
            ) : null}
            <div className="flex flex-wrap gap-2">
              {view.space === "prospects" && !edit.changed && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={edit.busy}
                  onClick={() => {
                    close();
                    openKinSettings(router.history, "deals");
                  }}
                >
                  {KIN_DEAL_STAGES.stages}
                </Button>
              )}
              {edit.manage.map((item) => (
                <Button
                  key={item.label}
                  size="sm"
                  variant="outline"
                  disabled={edit.busy}
                  onClick={item.run}
                >
                  {item.label}
                </Button>
              ))}
            </div>
          </div>
        </DialogPanel>
        {edit.problem && (
          <p role="alert" className="px-6 text-sm text-destructive-foreground">
            {edit.problem}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={edit.busy} onClick={close}>
            {m(copy.cancel)}
          </Button>
          {edit.blocks.length > 0 && (
            <Button disabled={edit.busy || !edit.changed} onClick={edit.save}>
              {m(copy.teamSave)}
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function LayoutOptions({
  title,
  options,
  disabled,
}: {
  title: string;
  options: ReadonlyArray<{ label: string; selected: boolean; choose: () => void }>;
  disabled: boolean;
}) {
  return (
    <fieldset disabled={disabled} className="min-w-0">
      <legend className="mb-1 text-sm font-medium wrap-anywhere">{title}</legend>
      <div className="flex flex-wrap gap-1">
        {options.map((option) => (
          <Button
            key={option.label}
            size="sm"
            variant={option.selected ? "secondary" : "outline"}
            aria-pressed={option.selected}
            onClick={option.choose}
          >
            {option.selected && <CheckIcon aria-hidden="true" />}
            {option.label}
          </Button>
        ))}
      </div>
    </fieldset>
  );
}
