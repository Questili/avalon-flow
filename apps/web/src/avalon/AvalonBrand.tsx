import { AVALON_SCREEN_COPY } from "@t3tools/client-runtime/avalon/avalonScreenCopy";
import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_BRAND,
  AVALON_BRAND_FONTS,
  AVALON_BRAND_LABELS,
  AVALON_BRAND_SETTINGS,
  avalonBrandDraftOf,
  avalonBrandInput,
  avalonBrandSample,
  avalonContrastHint,
  avalonHexColor,
  AVALON_LOGO_ACCEPT,
  avalonLogoFile,
  avalonLogoRemoveInput,
  avalonLogoResource,
  avalonLogoSetInput,
  type AvalonBrandDraft,
  type AvalonBrandField,
} from "@t3tools/client-runtime/avalon/avalonBrand";
import { AVALON_COMPANY } from "@t3tools/client-runtime/avalon/avalonCompanyProfile";
import { avalonListSend } from "@t3tools/client-runtime/avalon/avalonLists";
import { AVALON_SETTINGS_COPY } from "@t3tools/client-runtime/avalon/avalonSettingsSpread";
import {
  AVALON_FORM_MERGED,
  avalonFormTyped,
} from "@t3tools/client-runtime/avalon/avalonWorkForms";

import type { AvalonAttachment } from "@t3tools/contracts/avalonChat";
import type { AvalonCompanyProfile } from "@t3tools/contracts/avalonFinance";
import { regionWords } from "@t3tools/contracts/avalonRegion";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react";
import { ImageUpIcon } from "lucide-react";
import { useId, useRef, useState } from "react";

import { useAssetUrls } from "../assets/assetUrls";
import type { ComposerFileAttachment, ComposerImageAttachment } from "../composerDraftStore";
import {
  awaitAttachmentUploads,
  getUploadedAttachments,
  readAttachmentUpload,
  releaseAttachmentUpload,
  startAttachmentUpload,
} from "../lib/attachmentUploadQueue";
import { randomUUID } from "../lib/utils";
import { Button } from "../components/ui/button";

import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Skeleton } from "../components/ui/skeleton";

import { Textarea } from "../components/ui/textarea";

import { toastManager } from "../components/ui/toast";
import { useAtomCommand } from "../state/use-atom-command";
import { AvalonConfirm } from "./AvalonConfirm";

import { avalonClient } from "./avalonClient";
import { AvalonSettingsField, AvalonSettingsFormDialog } from "./settings/AvalonSettingsControls";
import {
  AvalonSettingsFacts,
  AvalonSettingsRow,
  AvalonSettingsSection,
} from "./settings/AvalonSettingsLayout";
import { useAvalonCompanySave } from "./useAvalonCompany";
import { avalonHostConnected } from "./useAvalonHost";
import { type AvalonWorkTarget } from "./useAvalonWork";

const SERIF = new Set(["Libertinus Serif", "New Computer Modern"]);
const fontStack = (font: string | null) =>
  font === null
    ? undefined
    : `"${font}", ${SERIF.has(font) ? "Georgia, serif" : font.includes("Mono") ? "monospace" : "system-ui, sans-serif"}`;

/** A letterhead drawn with the draft's colours and font, so a change is seen before it is saved. */
function SampleHeader(props: {
  readonly profile: AvalonCompanyProfile;
  readonly draft: AvalonBrandDraft;
  readonly logoUrl: string | null;
}) {
  const sample = avalonBrandSample(props.draft);
  const name = props.profile.tradeName ?? props.profile.legalName ?? "Your company";
  return (
    <figure className="flex flex-col gap-1.5">
      <figcaption className="text-xs text-muted-foreground">{AVALON_BRAND.sample}</figcaption>
      <div
        className="flex flex-col gap-3 rounded-md border border-border bg-white p-4"
        style={{ fontFamily: fontStack(sample.font), color: "#111827" }}
      >
        <div className="flex items-start gap-3">
          {props.logoUrl === null ? null : (
            <img src={props.logoUrl} alt="" className="size-10 shrink-0 object-contain" />
          )}
          <div className="min-w-0 flex-1">
            <p className="text-base font-semibold break-words" style={{ color: sample.primary }}>
              {name}
            </p>
            <p className="text-xs" style={{ color: sample.secondary }}>
              {props.profile.taxRegistered === false
                ? "Invoice"
                : regionWords(props.profile.country).invoice}
            </p>
          </div>
          <p className="text-right text-xs tabular-nums" style={{ color: sample.secondary }}>
            INV/001
          </p>
        </div>
        <div className="h-0.5 rounded-full" style={{ backgroundColor: sample.primary }} />
        {sample.footer === null ? null : (
          <p className="text-2xs" style={{ color: sample.secondary }}>
            {sample.footer}
          </p>
        )}
      </div>
    </figure>
  );
}

function ColorField(props: {
  readonly label: string;
  readonly value: string;
  readonly problem: string | undefined;
  readonly disabled: boolean;
  readonly onChange: (value: string) => void;
}) {
  const id = useId();
  const hex = avalonHexColor(props.value);
  const hint = props.problem === undefined ? avalonContrastHint(props.value) : null;
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{props.label}</Label>
      <div className="flex items-center gap-2">
        <input
          type="color"
          aria-label={`${props.label} picker`}
          value={typeof hex === "string" ? hex.toLowerCase() : "#000000"}
          disabled={props.disabled}
          onChange={(event) => props.onChange(event.target.value.toUpperCase())}
          className="h-9 w-11 shrink-0 cursor-pointer rounded-md border border-input bg-transparent p-1 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-not-allowed"
        />
        <Input
          id={id}
          value={props.value}
          placeholder={AVALON_BRAND.colorPlaceholder}
          disabled={props.disabled}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={props.problem !== undefined}
          aria-describedby={`${id}-hint`}
          onChange={(event) => props.onChange(event.target.value)}
        />
      </div>
      <p
        id={`${id}-hint`}
        className={
          props.problem !== undefined || hint?.ok === false
            ? "text-xs text-warning-foreground"
            : "text-xs text-muted-foreground"
        }
      >
        {props.problem ?? hint?.text ?? " "}
      </p>
    </div>
  );
}

/** Uploads the picked file as it is, through the composer's upload path; the save claims it. */
async function uploadLogo(
  environmentId: EnvironmentId,
  file: File,
  kind: { readonly type: AvalonAttachment["type"]; readonly mimeType: string },
): Promise<
  | { readonly ok: true; readonly attachment: AvalonAttachment; readonly release: () => void }
  | { readonly ok: false; readonly reason: string | null }
> {
  const id = randomUUID();
  const base = { id, name: file.name, mimeType: kind.mimeType, sizeBytes: file.size, file };
  const draft: ComposerImageAttachment | ComposerFileAttachment =
    kind.type === "image" ? { ...base, type: "image", previewUrl: "" } : { ...base, type: "file" };
  startAttachmentUpload({ environmentId, image: draft });
  await awaitAttachmentUploads([id]);
  const [uploaded] = getUploadedAttachments({ environmentId, images: [draft] }) ?? [];
  if (uploaded === undefined) {
    const upload = readAttachmentUpload(id);
    releaseAttachmentUpload(id);
    return { ok: false, reason: upload?.status === "failed" ? upload.reason : null };
  }
  const { name, mimeType, sizeBytes } = uploaded;
  return {
    ok: true,
    attachment: { type: draft.type, id: uploaded.id, name, mimeType, sizeBytes },
    release: () => releaseAttachmentUpload(id),
  };
}

/** The logo as a row: pick a file to add or replace it, or remove it, each saved at once. */
function LogoRow(
  props: AvalonWorkTarget & {
    readonly profile: AvalonCompanyProfile;
    readonly logoUrl: string | null;
    readonly canEdit: boolean;
    readonly onRefresh: () => void;
  },
) {
  const { environmentId, orgId, profile } = props;
  const gt = useGT();
  const m = useMessages();
  const set = useAtomCommand(avalonClient.companyProfileSet, { reportFailure: false });
  const picker = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"uploading" | "removing" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const send = async (input: Parameters<typeof set>[0]["input"]) => {
    const outcome = await avalonListSend({
      online: () => avalonHostConnected(environmentId),
      send: () => set({ environmentId, input }),
    });
    props.onRefresh();
    if (!outcome.ok) setProblem(outcome.changed ? AVALON_COMPANY.changed : outcome.problem);
  };
  const choose = async (file: File | undefined) => {
    if (file === undefined) return;
    setProblem(null);
    const kind = avalonLogoFile(file, m);
    if (!kind.ok) return setProblem(kind.problem);
    setBusy("uploading");
    const uploaded = await uploadLogo(environmentId, file, kind);
    if (!uploaded.ok) {
      setBusy(null);
      return setProblem(uploaded.reason ?? m(AVALON_SCREEN_COPY.logoFailed));
    }
    await send(avalonLogoSetInput(orgId, profile, uploaded.attachment));
    uploaded.release();
    setBusy(null);
  };
  const remove = async () => {
    setRemoving(false);
    setProblem(null);
    setBusy("removing");
    await send(avalonLogoRemoveInput(orgId, profile));
    setBusy(null);
  };
  const hasLogo = profile.logo !== null;
  return (
    <>
      <AvalonSettingsRow
        title={AVALON_BRAND.logo}
        wrap
        stack
        detail={
          problem === null ? (
            (profile.logo?.name ?? AVALON_BRAND.noLogo)
          ) : (
            <span role="alert" className="text-destructive-foreground">
              {problem}
            </span>
          )
        }
        leading={
          profile.logo === null ? undefined : props.logoUrl === null ? (
            <Skeleton className="size-5" />
          ) : (
            <img src={props.logoUrl} alt="" className="max-h-full max-w-full object-contain" />
          )
        }
        control={
          props.canEdit ? (
            <div className="flex flex-wrap gap-2">
              <Button
                size="xs"
                variant="outline"
                disabled={busy !== null}
                aria-busy={busy === "uploading"}
                onClick={() => picker.current?.click()}
              >
                <ImageUpIcon />
                {busy === "uploading" ? gt`Uploading…` : hasLogo ? gt`Replace logo` : gt`Add logo`}
              </Button>
              {hasLogo ? (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busy !== null}
                  aria-busy={busy === "removing"}
                  onClick={() => setRemoving(true)}
                >
                  {gt({ context: "verb, takes the company logo away" })`Remove`}
                </Button>
              ) : null}
              <input
                ref={picker}
                type="file"
                accept={AVALON_LOGO_ACCEPT}
                aria-label={gt`Logo file`}
                className="hidden"
                onChange={(event) => {
                  void choose(event.target.files?.[0]);
                  event.target.value = "";
                }}
              />
            </div>
          ) : null
        }
      />
      <AvalonConfirm
        ask={
          removing
            ? {
                title: AVALON_BRAND.removeTitle,
                detail: AVALON_BRAND.removeDetail,
                action: AVALON_BRAND.removeLogo,
                destructive: true,
              }
            : null
        }
        onConfirm={() => void remove()}
        onClose={() => setRemoving(false)}
      />
    </>
  );
}

/** The company's logo, colours, font and footer as rows; the logo saves on its own. */
export function AvalonBrandSection(
  props: AvalonWorkTarget & {
    readonly profile: AvalonCompanyProfile;
    readonly onRefresh: () => void;
  },
) {
  const { environmentId, profile } = props;
  const canEdit = useAtomValue(avalonClient.companyProfileSet.permissionAtom(environmentId));
  const [logoUrl = null] = useAssetUrls(
    environmentId,
    profile.logo === null ? [] : [avalonLogoResource(profile.logo)],
  );
  const [editing, setEditing] = useState(false);
  const brand = profile.brand;
  return (
    <AvalonSettingsSection
      title={AVALON_BRAND.title}
      searchId="avalon-brand"
      action={
        canEdit ? (
          <Button size="xs" variant="outline" onClick={() => setEditing(true)}>
            {AVALON_SETTINGS_COPY.edit}
          </Button>
        ) : undefined
      }
    >
      <LogoRow {...props} logoUrl={logoUrl} canEdit={canEdit} />
      <div>
        <AvalonSettingsFacts
          facts={[
            {
              label: AVALON_BRAND_SETTINGS.colours,
              value: AVALON_BRAND_SETTINGS.coloursLine(brand.primaryColor, brand.secondaryColor),
            },
            { label: AVALON_BRAND.font, value: brand.font ?? AVALON_BRAND.defaultFont },
            { label: AVALON_BRAND.footer, value: brand.footer ?? AVALON_BRAND_SETTINGS.none },
          ]}
        />
        <div className="px-4 pb-4">
          <SampleHeader profile={profile} draft={avalonBrandDraftOf(brand)} logoUrl={logoUrl} />
        </div>
      </div>
      {editing ? (
        <BrandDialog {...props} logoUrl={logoUrl} onClose={() => setEditing(false)} />
      ) : null}
    </AvalonSettingsSection>
  );
}

/** Colours, font and footer, seen on the sample as they are typed, saved together. */
function BrandDialog(
  props: AvalonWorkTarget & {
    readonly profile: AvalonCompanyProfile;
    readonly logoUrl: string | null;
    readonly onRefresh: () => void;
    readonly onClose: () => void;
  },
) {
  const { environmentId, orgId, profile } = props;
  const set = useAtomCommand(avalonClient.companyProfileSet, { reportFailure: false });
  const m = useMessages();
  const saveOver = useAvalonCompanySave(props);
  const [base, setBase] = useState(profile);
  const opened = avalonBrandDraftOf(base.brand);
  const [draft, setDraft] = useState(opened);
  const [problems, setProblems] = useState<Partial<Record<AvalonBrandField, string>>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const send = async (input: Parameters<typeof set>[0]["input"]) => {
    setSaving(true);
    setProblem(null);
    const outcome = await avalonListSend({
      online: () => avalonHostConnected(environmentId),
      send: () => set({ environmentId, input }),
    });
    setSaving(false);
    props.onRefresh();
    if (!outcome.ok) return setProblem(outcome.changed ? AVALON_COMPANY.changed : outcome.problem);
    props.onClose();
  };
  const save = async () => {
    if (!avalonFormTyped(opened, draft)) return props.onClose();
    setProblem(null);
    setProblems({});
    setSaving(true);
    const done = await saveOver({
      base,
      draft,
      live: profile,
      draftOf: (one) => avalonBrandDraftOf(one.brand),
      check: (latest, typed) => avalonBrandInput(orgId, latest, typed),
      saved: (one) => ({ live: avalonBrandDraftOf(one.brand), labels: AVALON_BRAND_LABELS }),
      m,
    });
    setSaving(false);
    if (done._tag === "invalid") return setProblems(done.checked.problems);
    props.onRefresh();
    if (done._tag === "clash") {
      setBase(done.base);
      setDraft(done.draft);
    }
    if (done._tag !== "saved") return setProblem(done.problem);
    if (done.merged) toastManager.add({ type: "success", title: m(AVALON_FORM_MERGED) });
    props.onClose();
  };
  return (
    <>
      <AvalonSettingsFormDialog
        title={AVALON_BRAND.edit}
        submitLabel={AVALON_BRAND_SETTINGS.save}
        busy={saving}
        problem={problem}
        remove={
          profile.logo === null ? undefined : (
            <Button
              type="button"
              variant="ghost-destructive"
              disabled={saving}
              onClick={() => setRemoving(true)}
            >
              {AVALON_BRAND.removeLogo}
            </Button>
          )
        }
        typed={avalonFormTyped(opened, draft)}
        onSubmit={() => void save()}
        onClose={props.onClose}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <ColorField
            label={AVALON_BRAND.primary}
            value={draft.primaryColor}
            problem={problems.primaryColor}
            disabled={saving}
            onChange={(primaryColor) => setDraft({ ...draft, primaryColor })}
          />
          <ColorField
            label={AVALON_BRAND.secondary}
            value={draft.secondaryColor}
            problem={problems.secondaryColor}
            disabled={saving}
            onChange={(secondaryColor) => setDraft({ ...draft, secondaryColor })}
          />
        </div>
        <AvalonSettingsField label={AVALON_BRAND.font}>
          {(ids) => (
            <Select
              value={draft.font ?? ""}
              disabled={saving}
              onValueChange={(value) =>
                setDraft({
                  ...draft,
                  font: AVALON_BRAND_FONTS.find((one) => one === value) ?? null,
                })
              }
            >
              <SelectTrigger id={ids.control} className="w-full">
                <SelectValue>{draft.font ?? AVALON_BRAND.defaultFont}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value="">{AVALON_BRAND.defaultFont}</SelectItem>
                {AVALON_BRAND_FONTS.map((font) => (
                  <SelectItem key={font} value={font}>
                    <span style={{ fontFamily: fontStack(font) }}>{font}</span>
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          )}
        </AvalonSettingsField>
        <AvalonSettingsField label={AVALON_BRAND.footer} help={problems.footer}>
          {(ids) => (
            <Textarea
              id={ids.control}
              rows={2}
              value={draft.footer}
              disabled={saving}
              aria-invalid={problems.footer !== undefined}
              onChange={(event) => setDraft({ ...draft, footer: event.target.value })}
            />
          )}
        </AvalonSettingsField>
        <SampleHeader profile={profile} draft={draft} logoUrl={props.logoUrl} />
      </AvalonSettingsFormDialog>
      <AvalonConfirm
        ask={
          removing
            ? {
                title: AVALON_BRAND.removeTitle,
                detail: AVALON_BRAND.removeDetail,
                action: AVALON_BRAND.removeLogo,
                destructive: true,
              }
            : null
        }
        onConfirm={() => void send(avalonLogoRemoveInput(orgId, profile))}
        onClose={() => setRemoving(false)}
      />
    </>
  );
}
