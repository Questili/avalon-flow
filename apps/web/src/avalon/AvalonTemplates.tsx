import { avalonNow } from "@t3tools/client-runtime/avalon/avalonNow";
import { useAtomValue } from "@effect/atom-react";
import { avalonListSend } from "@t3tools/client-runtime/avalon/avalonLists";
import {
  AVALON_TEMPLATES,
  AVALON_TEMPLATES_SETTINGS,
  avalonTemplateGroups,
  type AvalonTemplateView,
} from "@t3tools/client-runtime/avalon/avalonTemplates";
import { avalonBase64Bytes } from "@t3tools/client-runtime/avalon/avalonInvoices";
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
import { useAtomCommand } from "../state/use-atom-command";
import { toastManager } from "../components/ui/toast";
import { AvalonConfirm } from "./AvalonConfirm";
import { AvalonSettingsDialog } from "./settings/AvalonSettingsControls";
import { avalonClient } from "./avalonClient";
import { AvalonPdfFrame } from "./AvalonPdfFrame";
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
  useAvalonAskAgent,
  useAvalonRecipes,
  useAvalonTemplatePreview,
  type AvalonPreviewFile,
} from "./useAvalonCompany";
import { useAvalonOwnerLevel } from "./useAvalonOwnerLevel";
import { useAvalonWorkDirectory, type AvalonWorkTarget } from "./useAvalonWork";

const previewUrl = (file: AvalonPreviewFile) =>
  URL.createObjectURL(
    new Blob([avalonBase64Bytes(file.base64).buffer as ArrayBuffer], { type: file.mimeType }),
  );

type Ask = { readonly kind: "undo" | "clear" | "set"; readonly template: AvalonTemplateView };

/** The templates Avalon makes documents from, one row each, opening what can be done with it. */
export function AvalonTemplatesSection(props: AvalonWorkTarget) {
  const { environmentId, orgId } = props;
  // The host keeps avalon.docs.recipes with owners even when a teammate manages the company.
  const allowed = useAvalonOwnerLevel(environmentId);
  const canUndo = useAtomValue(avalonClient.undoRecipe.permissionAtom(environmentId));
  const canLabel = useAtomValue(avalonClient.labelRecipe.permissionAtom(environmentId));
  const canPreview = useAtomValue(avalonClient.docRender.permissionAtom(environmentId));
  const recipes = useAvalonRecipes(props, allowed);
  const { names } = useAvalonWorkDirectory(props, allowed);
  const asker = useAvalonAskAgent(props);
  const previews = useAvalonTemplatePreview(props);
  const undo = useAtomCommand(avalonClient.undoRecipe, { reportFailure: false });
  const label = useAtomCommand(avalonClient.labelRecipe, { reportFailure: false });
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
  const preview = async (template: AvalonTemplateView) => {
    setProblem(null);
    const files = await previews.preview(template.name);
    const file = files?.[0];
    if (file === undefined) {
      if (files !== null) setProblem(AVALON_TEMPLATES.previewFailed);
      return;
    }
    setShown({ title: template.title, url: previewUrl(file), file });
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
  if (!allowed) return null;
  const { state } = recipes;
  const groups =
    state._tag === "ready" ? avalonTemplateGroups(state.value.recipes, names, now) : [];
  const open = groups
    .flatMap((group) => group.templates)
    .find((template) => template.name === opened);
  const failed = previews.problem ?? problem;
  return (
    <AvalonSettingsSection
      title={AVALON_TEMPLATES.title}
      searchId="avalon-templates"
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
              detail={template.canUndo ? `${group.title} · ${template.changed}` : group.title}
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
          title={open.title}
          description={open.description ?? open.changed}
          busy={busy}
          problem={failed}
          start={
            canUndo && open.canUndo ? (
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => void confirm({ kind: "undo", template: open })}
              >
                <RotateCcwIcon />
                {AVALON_TEMPLATES.undo}
              </Button>
            ) : undefined
          }
          secondary={
            canPreview && !open.forEntry ? (
              <Button
                variant="outline"
                disabled={previews.busy || busy}
                aria-busy={previews.busy}
                onClick={() => void preview(open)}
              >
                {previews.busy ? <Spinner /> : <EyeIcon />}
                {previews.busy ? AVALON_TEMPLATES.previewing : AVALON_TEMPLATES.preview}
              </Button>
            ) : undefined
          }
          onClose={() => setOpened(null)}
        >
          {open.description === null ? null : (
            <p className="text-xs text-muted-foreground">{open.changed}</p>
          )}
          <div className="flex items-start justify-between gap-4">
            <div className="flex flex-col gap-0.5">
              <Label htmlFor={privateId}>{AVALON_TEMPLATES_SETTINGS.privateLabel}</Label>
              <p className="text-xs text-muted-foreground">
                {open.alwaysPrivate
                  ? AVALON_TEMPLATES.alwaysPrivateDetail
                  : open.labelled
                    ? AVALON_TEMPLATES.privateDetail
                    : AVALON_TEMPLATES.setDetail}
              </p>
            </div>
            <Switch
              id={privateId}
              checked={open.alwaysPrivate || open.labelled}
              disabled={busy || !canLabel || open.alwaysPrivate}
              onCheckedChange={() => {
                if (open.labelled) setAskingClear(open);
                else void confirm({ kind: "set", template: open });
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
            {shown === null ? null : shown.file.mimeType === "application/pdf" ? (
              <div className="flex h-[60vh] w-full flex-col overflow-hidden rounded-md border border-border">
                <AvalonPdfFrame
                  title={`${AVALON_TEMPLATES.preview}: ${shown.file.name}`}
                  src={shown.url}
                />
              </div>
            ) : (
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
