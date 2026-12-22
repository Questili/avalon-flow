import { avalonNow } from "@t3tools/client-runtime/avalon/avalonNow";
import { useAtomValue } from "@effect/atom-react";
import { avalonListSend } from "@t3tools/client-runtime/avalon/avalonLists";
import {
  AVALON_TEMPLATES,
  AVALON_TEMPLATES_SETTINGS,
  avalonTemplateGroups,
  type AvalonTemplateView,
} from "@t3tools/client-runtime/avalon/avalonTemplates";
import { AsyncResult } from "effect/reactivity";
import { EyeIcon, MessageSquareIcon, RotateCcwIcon } from "lucide-react";
import { useId, useState } from "react";

import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Label } from "../components/ui/label";
import { Spinner } from "../components/ui/spinner";
import { Switch } from "../components/ui/switch";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAtomCommand } from "../state/use-atom-command";
import { toastManager } from "../components/ui/toast";
import { AvalonConfirm } from "./AvalonConfirm";
import { AvalonSettingsDialog } from "./settings/AvalonSettingsControls";
import { avalonPreviewUrl } from "./AvalonInvoice";
import { avalonClient } from "./avalonClient";
import {
  AvalonSettingsEmpty,
  AvalonSettingsLoadFailed,
  AvalonSettingsLoading,
  AvalonSettingsRow,
  AvalonSettingsSection,
  AvalonSettingsStatus,
} from "./settings/AvalonSettingsLayout";
import { avalonHostConnected } from "./useAvalonHost";
import {
  avalonListsOf,
  useAvalonAskAgent,
  useAvalonLists,
  useAvalonMoneyActions,
  useAvalonRecipes,
  type AvalonPreviewFile,
} from "./useAvalonMoney";
import { useAvalonOwnerLevel } from "./useAvalonOwnerLevel";
import { useAvalonWorkDirectory, type AvalonWorkTarget } from "./useAvalonWork";
import { runAvalonCommand } from "@t3tools/client-runtime/avalon/avalonRunCommand";

type Ask = { readonly kind: "undo" | "clear" | "set"; readonly template: AvalonTemplateView };

/** The templates Avalon makes documents from, one row each, opening what can be done with it. */
export function AvalonTemplatesSection(props: AvalonWorkTarget) {
  const { environmentId, orgId } = props;
  // The host keeps avalon.docs.recipes with owners even when a teammate manages the company.
  const allowed = useAvalonOwnerLevel(environmentId);
  const canUndo = useAtomValue(avalonClient.undoRecipe.permissionAtom(environmentId));
  const canLabel = useAtomValue(avalonClient.labelRecipe.permissionAtom(environmentId));
  const canDefault = useAtomValue(avalonClient.setDefaultRecipe.permissionAtom(environmentId));
  const canPreview = useAtomValue(avalonClient.docRender.permissionAtom(environmentId));
  const recipes = useAvalonRecipes(props, allowed);
  const lists = avalonListsOf(useAvalonLists(props, { enabled: allowed }));
  const { names } = useAvalonWorkDirectory(props, allowed);
  const asker = useAvalonAskAgent(props);
  const actions = useAvalonMoneyActions(props);
  const undo = useAtomCommand(avalonClient.undoRecipe, { reportFailure: false });
  const label = useAtomCommand(avalonClient.labelRecipe, { reportFailure: false });
  const setDefault = useAtomCommand(avalonClient.setDefaultRecipe, { reportFailure: false });
  const [opened, setOpened] = useState<string | null>(null);
  const [askingClear, setAskingClear] = useState<AvalonTemplateView | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [shown, setShown] = useState<{
    readonly title: string;
    readonly url: string;
    readonly file: AvalonPreviewFile;
  } | null>(null);
  const [now] = useState(() => avalonNow());
  const privateId = useId();
  const closePreview = () => {
    if (shown !== null) URL.revokeObjectURL(shown.url);
    setShown(null);
  };
  const preview = async (template: AvalonTemplateView, list: string | null) => {
    setProblem(null);
    let entry;
    if (list !== null) {
      const latest = await runAvalonCommand(appAtomRegistry, avalonClient.workList, {
        environmentId,
        input: { orgId, list, limit: 1 },
      });
      entry = AsyncResult.isSuccess(latest) ? latest.value.records[0]?.key : undefined;
      if (entry === undefined) return setProblem(AVALON_TEMPLATES.noPreviewEntry);
    }
    const files = await actions.preview(template.name, entry);
    const file = files?.[0];
    if (file === undefined) {
      if (files !== null) setProblem(AVALON_TEMPLATES.previewFailed);
      return;
    }
    setShown({ title: template.title, url: avalonPreviewUrl(file), file });
  };
  const confirm = async (ask: Ask) => {
    setBusy(true);
    setProblem(null);
    const input = { orgId, recipe: ask.template.name };
    const outcome = await avalonListSend({
      online: () => avalonHostConnected(environmentId),
      send: () =>
        ask.kind === "undo"
          ? undo({ environmentId, input })
          : label({
              environmentId,
              input: { ...input, commit: ask.template.commit, sensitive: ask.kind === "set" },
            }),
    });
    setBusy(false);
    recipes.refresh();
    if (!outcome.ok) return setProblem(outcome.problem);
    toastManager.add({
      type: "success",
      title:
        ask.kind === "undo"
          ? AVALON_TEMPLATES.undo
          : ask.kind === "set"
            ? AVALON_TEMPLATES.setPrivate
            : AVALON_TEMPLATES.clearPrivate,
    });
  };
  const makeDefault = async (template: AvalonTemplateView) => {
    setBusy(true);
    setProblem(null);
    const outcome = await avalonListSend({
      online: () => avalonHostConnected(environmentId),
      send: () => setDefault({ environmentId, input: { orgId, recipe: template.name } }),
    });
    setBusy(false);
    recipes.refresh();
    if (!outcome.ok) setProblem(outcome.problem);
  };
  if (!allowed) return null;
  const { state } = recipes;
  const groups =
    state._tag === "ready" ? avalonTemplateGroups(state.value.recipes, names, now, lists) : [];
  const open = groups
    .flatMap((group) => group.templates.map((template) => ({ group, template })))
    .find(({ template }) => template.name === opened);
  const failed = actions.problem ?? problem;
  return (
    <AvalonSettingsSection
      title={AVALON_TEMPLATES.title}
      description={AVALON_TEMPLATES_SETTINGS.detail}
      problem={open === undefined ? failed : null}
      action={
        asker === null ? undefined : (
          <Button
            size="xs"
            variant="outline"
            onClick={() => asker.ask(AVALON_TEMPLATES.askChangeDraft)}
          >
            <MessageSquareIcon />
            {AVALON_TEMPLATES.askChange}
          </Button>
        )
      }
    >
      {state._tag === "loading" ? (
        <AvalonSettingsLoading rows={2} />
      ) : state._tag !== "ready" ? (
        <AvalonSettingsLoadFailed onRetry={recipes.refresh}>
          {AVALON_TEMPLATES.loadFailed}
        </AvalonSettingsLoadFailed>
      ) : groups.length === 0 ? (
        <AvalonSettingsEmpty>{AVALON_TEMPLATES.empty}</AvalonSettingsEmpty>
      ) : (
        groups.flatMap((group) =>
          group.templates.map((template) => (
            <AvalonSettingsRow
              key={template.name}
              title={template.title}
              // Avalon's own starter needs no "changed by" on every row; a real change does.
              detail={[
                template.isDefault && group.list !== null
                  ? AVALON_TEMPLATES_SETTINGS.usedFor(group.title)
                  : group.title,
                template.canUndo ? template.changed : null,
              ]
                .filter((part) => part !== null)
                .join(" · ")}
              status={
                template.labelled || template.alwaysPrivate ? (
                  <AvalonSettingsStatus tone="quiet">
                    {AVALON_TEMPLATES.private}
                  </AvalonSettingsStatus>
                ) : null
              }
              openLabel={AVALON_TEMPLATES_SETTINGS.open(template.title)}
              onOpen={() => {
                setProblem(null);
                setOpened(template.name);
              }}
            />
          )),
        )
      )}
      {open === undefined ? null : (
        <AvalonSettingsDialog
          title={open.template.title}
          description={open.template.description ?? open.template.changed}
          busy={busy}
          problem={failed}
          start={
            canUndo && open.template.canUndo ? (
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => void confirm({ kind: "undo", template: open.template })}
              >
                <RotateCcwIcon />
                {AVALON_TEMPLATES.undo}
              </Button>
            ) : undefined
          }
          secondary={
            canPreview ? (
              <Button
                variant="outline"
                disabled={actions.busy || busy}
                aria-busy={actions.busy}
                onClick={() => void preview(open.template, open.group.list)}
              >
                {actions.busy ? <Spinner /> : <EyeIcon />}
                {actions.busy ? AVALON_TEMPLATES.previewing : AVALON_TEMPLATES.preview}
              </Button>
            ) : undefined
          }
          onClose={() => setOpened(null)}
        >
          {open.template.description === null ? null : (
            <p className="text-xs text-muted-foreground">{open.template.changed}</p>
          )}
          {open.group.list === null ? null : (
            <div className="flex items-center justify-between gap-4">
              <p className="text-sm text-foreground">
                {open.template.isDefault
                  ? AVALON_TEMPLATES_SETTINGS.usedFor(open.group.title)
                  : open.group.title}
              </p>
              {canDefault && !open.template.isDefault ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void makeDefault(open.template)}
                >
                  {AVALON_TEMPLATES.pickFor(open.group.title)}
                </Button>
              ) : null}
            </div>
          )}
          <div className="flex items-start justify-between gap-4">
            <div className="flex flex-col gap-0.5">
              <Label htmlFor={privateId}>{AVALON_TEMPLATES_SETTINGS.privateLabel}</Label>
              <p className="text-xs text-muted-foreground">
                {open.template.alwaysPrivate
                  ? AVALON_TEMPLATES.alwaysPrivateDetail
                  : open.template.labelled
                    ? AVALON_TEMPLATES.privateDetail
                    : AVALON_TEMPLATES.setDetail}
              </p>
            </div>
            <Switch
              id={privateId}
              checked={open.template.alwaysPrivate || open.template.labelled}
              disabled={busy || !canLabel || open.template.alwaysPrivate}
              onCheckedChange={() => {
                if (open.template.labelled) setAskingClear(open.template);
                else void confirm({ kind: "set", template: open.template });
              }}
            />
          </div>
        </AvalonSettingsDialog>
      )}
      <AvalonConfirm
        ask={
          askingClear === null
            ? null
            : {
                title: AVALON_TEMPLATES.clearTitle,
                detail: AVALON_TEMPLATES.clearDetail,
                action: AVALON_TEMPLATES.clearPrivate,
              }
        }
        onConfirm={() => {
          if (askingClear !== null) void confirm({ kind: "clear", template: askingClear });
        }}
        onClose={() => setAskingClear(null)}
      />
      <Dialog
        open={shown !== null}
        onOpenChange={(next) => {
          if (!next) closePreview();
        }}
      >
        <DialogPopup className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>{shown?.title}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            {shown === null ? null : (
              // oxlint-disable-next-line react/iframe-missing-sandbox -- Chrome will not render a PDF in a sandboxed frame; the src is a blob made here
              <iframe
                title={`${AVALON_TEMPLATES.preview}: ${shown.file.name}`}
                src={shown.url}
                className="h-[60vh] w-full rounded-md border border-border bg-white"
              />
            )}
          </DialogPanel>
          <DialogFooter>
            {shown === null ? null : (
              <Button variant="outline" render={<a href={shown.url} download={shown.file.name} />}>
                Download preview
              </Button>
            )}
            <Button onClick={closePreview}>{AVALON_TEMPLATES_SETTINGS.done}</Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </AvalonSettingsSection>
  );
}
