import { KIN_SCREEN_COPY } from "@t3tools/client-runtime/kin/kinScreenCopy";
import { useAtomValue } from "@effect/atom-react";
import {
  KIN_BRAND,
  KIN_BRAND_FONTS,
  KIN_BRAND_SETTINGS,
  kinBrandDraftOf,
  kinBrandInput,
  kinBrandSample,
  kinContrastHint,
  kinHexColor,
  KIN_LOGO_ACCEPT,
  kinLogoFile,
  kinLogoRemoveInput,
  kinLogoResource,
  kinLogoSetInput,
  type KinBrandDraft,
  type KinBrandField,
} from "@t3tools/client-runtime/kin/kinBrand";
import { KIN_COMPANY } from "@t3tools/client-runtime/kin/kinCompanyProfile";
import { kinListSend } from "@t3tools/client-runtime/kin/kinLists";
import { KIN_SETTINGS_COPY } from "@t3tools/client-runtime/kin/kinSettingsSpread";
import { kinFormTyped } from "@t3tools/client-runtime/kin/kinWorkForms";

import {
  type EnvironmentId,
  type KinAttachment,
  type KinCompanyProfile,
  regionWords,
} from "@t3tools/contracts";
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

import { useAtomCommand } from "../state/use-atom-command";
import { KinConfirm } from "./KinConfirm";

import { kinClient } from "./kinClient";
import { KinSettingsField, KinSettingsFormDialog } from "./settings/KinSettingsControls";
import { KinSettingsFacts, KinSettingsRow, KinSettingsSection } from "./settings/KinSettingsLayout";
import { kinHostConnected } from "./useKinHost";
import { type KinWorkTarget } from "./useKinWork";

const SERIF = new Set(["Libertinus Serif", "New Computer Modern"]);
const fontStack = (font: string | null) =>
  font === null
    ? undefined
    : `"${font}", ${SERIF.has(font) ? "Georgia, serif" : font.includes("Mono") ? "monospace" : "system-ui, sans-serif"}`;

/** A letterhead drawn with the draft's colours and font, so a change is seen before it is saved. */
function SampleHeader(props: {
  readonly profile: KinCompanyProfile;
  readonly draft: KinBrandDraft;
  readonly logoUrl: string | null;
}) {
  const sample = kinBrandSample(props.draft);
  const name = props.profile.tradeName ?? props.profile.legalName ?? "Your company";
  return (
    <figure className="flex flex-col gap-1.5">
      <figcaption className="text-xs text-muted-foreground">{KIN_BRAND.sample}</figcaption>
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
  const hex = kinHexColor(props.value);
  const hint = props.problem === undefined ? kinContrastHint(props.value) : null;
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
          placeholder={KIN_BRAND.colorPlaceholder}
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
  kind: { readonly type: KinAttachment["type"]; readonly mimeType: string },
): Promise<
  | { readonly ok: true; readonly attachment: KinAttachment; readonly release: () => void }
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
  props: KinWorkTarget & {
    readonly profile: KinCompanyProfile;
    readonly logoUrl: string | null;
    readonly canEdit: boolean;
    readonly onRefresh: () => void;
  },
) {
  const { environmentId, orgId, profile } = props;
  const gt = useGT();
  const m = useMessages();
  const set = useAtomCommand(kinClient.companyProfileSet, { reportFailure: false });
  const picker = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"uploading" | "removing" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const send = async (input: Parameters<typeof set>[0]["input"]) => {
    const outcome = await kinListSend({
      online: () => kinHostConnected(environmentId),
      send: () => set({ environmentId, input }),
    });
    props.onRefresh();
    if (!outcome.ok) setProblem(outcome.changed ? KIN_COMPANY.changed : outcome.problem);
  };
  const choose = async (file: File | undefined) => {
    if (file === undefined) return;
    setProblem(null);
    const kind = kinLogoFile(file, m);
    if (!kind.ok) return setProblem(kind.problem);
    setBusy("uploading");
    const uploaded = await uploadLogo(environmentId, file, kind);
    if (!uploaded.ok) {
      setBusy(null);
      return setProblem(uploaded.reason ?? m(KIN_SCREEN_COPY.logoFailed));
    }
    await send(kinLogoSetInput(orgId, profile, uploaded.attachment));
    uploaded.release();
    setBusy(null);
  };
  const remove = async () => {
    setRemoving(false);
    setProblem(null);
    setBusy("removing");
    await send(kinLogoRemoveInput(orgId, profile));
    setBusy(null);
  };
  const hasLogo = profile.logo !== null;
  return (
    <>
      <KinSettingsRow
        title={KIN_BRAND.logo}
        wrap
        stack
        detail={
          problem === null ? (
            (profile.logo?.name ?? KIN_BRAND.noLogo)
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
                accept={KIN_LOGO_ACCEPT}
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
      <KinConfirm
        ask={
          removing
            ? {
                title: KIN_BRAND.removeTitle,
                detail: KIN_BRAND.removeDetail,
                action: KIN_BRAND.removeLogo,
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
export function KinBrandSection(
  props: KinWorkTarget & { readonly profile: KinCompanyProfile; readonly onRefresh: () => void },
) {
  const { environmentId, profile } = props;
  const canEdit = useAtomValue(kinClient.companyProfileSet.permissionAtom(environmentId));
  const [logoUrl = null] = useAssetUrls(
    environmentId,
    profile.logo === null ? [] : [kinLogoResource(profile.logo)],
  );
  const [editing, setEditing] = useState(false);
  const brand = profile.brand;
  return (
    <KinSettingsSection
      title={KIN_BRAND.title}
      action={
        canEdit ? (
          <Button size="xs" variant="outline" onClick={() => setEditing(true)}>
            {KIN_SETTINGS_COPY.edit}
          </Button>
        ) : undefined
      }
    >
      <LogoRow {...props} logoUrl={logoUrl} canEdit={canEdit} />
      <div>
        <KinSettingsFacts
          facts={[
            {
              label: KIN_BRAND_SETTINGS.colours,
              value: KIN_BRAND_SETTINGS.coloursLine(brand.primaryColor, brand.secondaryColor),
            },
            { label: KIN_BRAND.font, value: brand.font ?? KIN_BRAND.defaultFont },
            { label: KIN_BRAND.footer, value: brand.footer ?? KIN_BRAND_SETTINGS.none },
          ]}
        />
        <div className="px-4 pb-4">
          <SampleHeader profile={profile} draft={kinBrandDraftOf(brand)} logoUrl={logoUrl} />
        </div>
      </div>
      {editing ? (
        <BrandDialog {...props} logoUrl={logoUrl} onClose={() => setEditing(false)} />
      ) : null}
    </KinSettingsSection>
  );
}

/** Colours, font and footer, seen on the sample as they are typed, saved together. */
function BrandDialog(
  props: KinWorkTarget & {
    readonly profile: KinCompanyProfile;
    readonly logoUrl: string | null;
    readonly onRefresh: () => void;
    readonly onClose: () => void;
  },
) {
  const { environmentId, orgId, profile } = props;
  const set = useAtomCommand(kinClient.companyProfileSet, { reportFailure: false });
  const [opened] = useState<KinBrandDraft>(() => kinBrandDraftOf(profile.brand));
  const [draft, setDraft] = useState(opened);
  const [problems, setProblems] = useState<Partial<Record<KinBrandField, string>>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const send = async (input: Parameters<typeof set>[0]["input"]) => {
    setSaving(true);
    setProblem(null);
    const outcome = await kinListSend({
      online: () => kinHostConnected(environmentId),
      send: () => set({ environmentId, input }),
    });
    setSaving(false);
    props.onRefresh();
    if (!outcome.ok) return setProblem(outcome.changed ? KIN_COMPANY.changed : outcome.problem);
    props.onClose();
  };
  const save = () => {
    const checked = kinBrandInput(orgId, profile, draft);
    if (!checked.ok) return setProblems(checked.problems);
    setProblems({});
    if (checked.input === null) return props.onClose();
    void send(checked.input);
  };
  return (
    <>
      <KinSettingsFormDialog
        title={KIN_BRAND.edit}
        submitLabel={KIN_BRAND_SETTINGS.save}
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
              {KIN_BRAND.removeLogo}
            </Button>
          )
        }
        typed={kinFormTyped(opened, draft)}
        onSubmit={save}
        onClose={props.onClose}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <ColorField
            label={KIN_BRAND.primary}
            value={draft.primaryColor}
            problem={problems.primaryColor}
            disabled={saving}
            onChange={(primaryColor) => setDraft({ ...draft, primaryColor })}
          />
          <ColorField
            label={KIN_BRAND.secondary}
            value={draft.secondaryColor}
            problem={problems.secondaryColor}
            disabled={saving}
            onChange={(secondaryColor) => setDraft({ ...draft, secondaryColor })}
          />
        </div>
        <KinSettingsField label={KIN_BRAND.font}>
          {(ids) => (
            <Select
              value={draft.font ?? ""}
              disabled={saving}
              onValueChange={(value) =>
                setDraft({ ...draft, font: KIN_BRAND_FONTS.find((one) => one === value) ?? null })
              }
            >
              <SelectTrigger id={ids.control} className="w-full">
                <SelectValue>{draft.font ?? KIN_BRAND.defaultFont}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value="">{KIN_BRAND.defaultFont}</SelectItem>
                {KIN_BRAND_FONTS.map((font) => (
                  <SelectItem key={font} value={font}>
                    <span style={{ fontFamily: fontStack(font) }}>{font}</span>
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          )}
        </KinSettingsField>
        <KinSettingsField label={KIN_BRAND.footer} help={problems.footer}>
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
        </KinSettingsField>
        <SampleHeader profile={profile} draft={draft} logoUrl={props.logoUrl} />
      </KinSettingsFormDialog>
      <KinConfirm
        ask={
          removing
            ? {
                title: KIN_BRAND.removeTitle,
                detail: KIN_BRAND.removeDetail,
                action: KIN_BRAND.removeLogo,
                destructive: true,
              }
            : null
        }
        onConfirm={() => void send(kinLogoRemoveInput(orgId, profile))}
        onClose={() => setRemoving(false)}
      />
    </>
  );
}
