import { kinNow } from "@t3tools/client-runtime/kin/kinNow";
import { useAtomValue } from "@effect/atom-react";
import { kinListSend } from "@t3tools/client-runtime/kin/kinLists";
import {
  KIN_TEMPLATES,
  KIN_TEMPLATES_SETTINGS,
  kinTemplateGroups,
  type KinTemplateView,
} from "@t3tools/client-runtime/kin/kinTemplates";
import { kinBase64Bytes } from "@t3tools/client-runtime/kin/kinInvoices";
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
import { KinConfirm } from "./KinConfirm";
import { KinSettingsDialog } from "./settings/KinSettingsControls";
import { kinClient } from "./kinClient";
import {
  KinSettingsEmpty,
  KinSettingsLoadFailed,
  KinSettingsLoading,
  KinSettingsRow,
  KinSettingsSection,
  KinSettingsStatus,
} from "./settings/KinSettingsLayout";
import { kinHostConnected } from "./useKinHost";
import {
  useKinAskAgent,
  useKinRecipes,
  useKinTemplatePreview,
  type KinPreviewFile,
} from "./useKinCompany";
import { useKinOwnerLevel } from "./useKinOwnerLevel";
import { useKinWorkDirectory, type KinWorkTarget } from "./useKinWork";

const previewUrl = (file: KinPreviewFile) =>
  URL.createObjectURL(
    new Blob([kinBase64Bytes(file.base64).buffer as ArrayBuffer], { type: file.mimeType }),
  );

type Ask = { readonly kind: "undo" | "clear" | "set"; readonly template: KinTemplateView };

/** The templates Kin makes documents from, one row each, opening what can be done with it. */
export function KinTemplatesSection(props: KinWorkTarget) {
  const { environmentId, orgId } = props;
  // The host keeps kin.docs.recipes with owners even when a teammate manages the company.
  const allowed = useKinOwnerLevel(environmentId);
  const canUndo = useAtomValue(kinClient.undoRecipe.permissionAtom(environmentId));
  const canLabel = useAtomValue(kinClient.labelRecipe.permissionAtom(environmentId));
  const canPreview = useAtomValue(kinClient.docRender.permissionAtom(environmentId));
  const recipes = useKinRecipes(props, allowed);
  const { names } = useKinWorkDirectory(props, allowed);
  const asker = useKinAskAgent(props);
  const previews = useKinTemplatePreview(props);
  const undo = useAtomCommand(kinClient.undoRecipe, { reportFailure: false });
  const label = useAtomCommand(kinClient.labelRecipe, { reportFailure: false });
  const [opened, setOpened] = useState<string | null>(null);
  const [askingClear, setAskingClear] = useState<KinTemplateView | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [shown, setShown] = useState<{
    readonly title: string;
    readonly url: string;
    readonly file: KinPreviewFile;
  } | null>(null);
  const [now] = useState(() => kinNow());
  const privateId = useId();
  const closePreview = () => {
    if (shown !== null) URL.revokeObjectURL(shown.url);
    setShown(null);
  };
  const preview = async (template: KinTemplateView) => {
    setProblem(null);
    const files = await previews.preview(template.name);
    const file = files?.[0];
    if (file === undefined) {
      if (files !== null) setProblem(KIN_TEMPLATES.previewFailed);
      return;
    }
    setShown({ title: template.title, url: previewUrl(file), file });
  };
  const confirm = async (ask: Ask) => {
    setBusy(true);
    setProblem(null);
    const input = { orgId, recipe: ask.template.name };
    const outcome = await kinListSend({
      online: () => kinHostConnected(environmentId),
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
          ? KIN_TEMPLATES.undo
          : ask.kind === "set"
            ? KIN_TEMPLATES.setPrivate
            : KIN_TEMPLATES.clearPrivate,
    });
  };
  if (!allowed) return null;
  const { state } = recipes;
  const groups = state._tag === "ready" ? kinTemplateGroups(state.value.recipes, names, now) : [];
  const open = groups
    .flatMap((group) => group.templates)
    .find((template) => template.name === opened);
  const failed = previews.problem ?? problem;
  return (
    <KinSettingsSection
      title={KIN_TEMPLATES.title}
      description={KIN_TEMPLATES_SETTINGS.detail}
      problem={open === undefined ? failed : null}
      action={
        asker === null ? undefined : (
          <Button
            size="xs"
            variant="outline"
            onClick={() => asker.ask(KIN_TEMPLATES.askChangeDraft)}
          >
            <MessageSquareIcon />
            {KIN_TEMPLATES.askChange}
          </Button>
        )
      }
    >
      {state._tag === "loading" ? (
        <KinSettingsLoading rows={2} />
      ) : state._tag !== "ready" ? (
        <KinSettingsLoadFailed onRetry={recipes.refresh}>
          {KIN_TEMPLATES.loadFailed}
        </KinSettingsLoadFailed>
      ) : groups.length === 0 ? (
        <KinSettingsEmpty>{KIN_TEMPLATES.empty}</KinSettingsEmpty>
      ) : (
        groups.flatMap((group) =>
          group.templates.map((template) => (
            <KinSettingsRow
              key={template.name}
              title={template.title}
              // Kin's own starter needs no "changed by" on every row; a real change does.
              detail={template.canUndo ? `${group.title} · ${template.changed}` : group.title}
              status={
                template.labelled || template.alwaysPrivate ? (
                  <KinSettingsStatus tone="quiet">{KIN_TEMPLATES.private}</KinSettingsStatus>
                ) : null
              }
              openLabel={KIN_TEMPLATES_SETTINGS.open(template.title)}
              onOpen={() => {
                setProblem(null);
                setOpened(template.name);
              }}
            />
          )),
        )
      )}
      {open === undefined ? null : (
        <KinSettingsDialog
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
                {KIN_TEMPLATES.undo}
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
                {previews.busy ? KIN_TEMPLATES.previewing : KIN_TEMPLATES.preview}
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
              <Label htmlFor={privateId}>{KIN_TEMPLATES_SETTINGS.privateLabel}</Label>
              <p className="text-xs text-muted-foreground">
                {open.alwaysPrivate
                  ? KIN_TEMPLATES.alwaysPrivateDetail
                  : open.labelled
                    ? KIN_TEMPLATES.privateDetail
                    : KIN_TEMPLATES.setDetail}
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
        </KinSettingsDialog>
      )}
      <KinConfirm
        ask={
          askingClear === null
            ? null
            : {
                title: KIN_TEMPLATES.clearTitle,
                detail: KIN_TEMPLATES.clearDetail,
                action: KIN_TEMPLATES.clearPrivate,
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
                title={`${KIN_TEMPLATES.preview}: ${shown.file.name}`}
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
            <Button onClick={closePreview}>{KIN_TEMPLATES_SETTINGS.done}</Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </KinSettingsSection>
  );
}
