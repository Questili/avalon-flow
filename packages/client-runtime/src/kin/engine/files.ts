import type { KinAttachment, KinEngineFile, KinFileItem } from "@t3tools/contracts";
import { mSource, msg, part, plural, type M } from "gt-i18n";

import { KIN_FILES, kinFileLook, type KinFileIcon } from "../kinFiles.ts";
import type { KinDraftValue, KinEngineDraft } from "./forms.ts";
import type { KinCellPart } from "./lookTypes.ts";

/** What a record's file field says about itself, on web and phone. */
export const KIN_ENGINE_FILES = {
  add: msg("Add a file"),
  replace: msg("Replace"),
  upload: msg("Upload"),
  fromFiles: msg("Pick from Files"),
  drop: msg("Drop to add it here"),
  dropReplaces: msg("Drop to replace it"),
  uploading: (count: number) =>
    msg`${plural(
      { count },
      { one: part`Uploading ${{ count }} file…`, other: part`Uploading ${{ count }} files…` },
    )}`,
  waits: msg("Wait for the upload to finish."),
  takeOff: (name: string) => msg`Take ${{ name }} off`,
  open: (name: string) => msg`Open ${{ name }}`,
  recent: msg("Recent files"),
  noneRecent: msg("No recent files. Search by name."),
  sample: msg("Add a sample file"),
  sampleName: msg("Sample file"),
  atOnce: (max: number) => msg`Add up to ${{ max }} files at a time.`,
  onlyOne: msg("This keeps one file. Add them one at a time."),
  elsewhere: msg("Paste or drop it on the field it belongs to."),
  notAdded: msg("It wasn't added."),
  saved: msg("Saved on the record."),
  notSaved: msg("Not saved on the record. Its place there may hold another file."),
  gone: msg("Not in Files any more"),
} as const;

export const kinFilePart = (file: KinEngineFile): KinCellPart => ({
  id: file.id,
  text: file.name,
  file,
});

/** A file just uploaded. Its id is the upload's until the record is saved. */
export const kinUploadPart = (upload: KinAttachment): KinCellPart => ({
  id: upload.id,
  text: upload.name,
  file: {
    id: upload.id,
    name: upload.name,
    mimeType: upload.mimeType,
    bytes: upload.sizeBytes,
  },
  upload,
});

export const kinPickedPart = (item: KinFileItem): KinCellPart =>
  kinFilePart({
    id: item.id,
    name: item.name,
    ...(item.mimeType === undefined ? {} : { mimeType: item.mimeType }),
    ...(item.bytes === undefined ? {} : { bytes: item.bytes }),
    ...(item.untrusted === true ? { untrusted: true as const } : {}),
  });

/** New files after the ones a field holds; a field for one file keeps the newest. */
export const kinFilesAdded = (
  held: ReadonlyArray<KinCellPart>,
  added: ReadonlyArray<KinCellPart>,
  many: boolean,
): ReadonlyArray<KinCellPart> =>
  many
    ? [...held, ...added.filter((one) => !held.some((other) => other.id === one.id))]
    : added.slice(-1);

const uploadsOf = (value: KinDraftValue | undefined) =>
  typeof value === "object" ? value.flatMap((one) => one.upload ?? []) : [];
/** The uploads a draft names, which travel with the write that puts them on the record. */
export const kinDraftUploads = (
  draft: KinEngineDraft,
  names: ReadonlyArray<string>,
): ReadonlyArray<KinAttachment> => names.flatMap((name) => uploadsOf(draft[name]));

export interface KinRecordFileLook {
  readonly icon: KinFileIcon;
  /** "PDF · 128 KB", and where it came from when that was outside. */
  readonly line: string;
  /** Files still has it, so it opens. */
  readonly opens: boolean;
}

export function kinRecordFileLook(one: KinCellPart, m: M = mSource): KinRecordFileLook {
  const { file } = one;
  const known = file?.mimeType !== undefined || file?.bytes !== undefined;
  const { icon, kind, size } = kinFileLook(
    {
      kind: "file",
      name: one.text,
      ...(file?.mimeType === undefined ? {} : { mimeType: file.mimeType }),
      ...(file?.bytes === undefined ? {} : { bytes: file.bytes }),
    },
    m,
  );
  return {
    icon,
    line: known
      ? [kind, size, ...(file?.untrusted === true ? [m(KIN_FILES.fromOutside)] : [])]
          .filter((text) => text !== "")
          .join(" · ")
      : m(KIN_ENGINE_FILES.gone),
    opens: known && one.id !== null && one.upload === undefined,
  };
}
