import type { AvalonBillFixDraft } from "@t3tools/client-runtime/avalon/avalonBills";
import type { AvalonFileRef } from "@t3tools/contracts/avalonMoney";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const CODE = /^[A-Z]{3}$/;

/** "Fix and keep" on the phone: its editor is a screen too, started from the bill's read. */
export type AvalonBillFixParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly bill: string;
  readonly receiptName: string;
  /** The bill's file and the smaller copy drawn of it, so the form shows the bill itself. */
  readonly fileId?: string;
  readonly fileName?: string;
  readonly fileType?: string;
  readonly pictureId?: string;
  readonly pictureName?: string;
  readonly pictureType?: string;
} & Partial<AvalonBillFixDraft>;

type AvalonBillFilePart = Pick<AvalonFileRef, "attachmentId" | "name" | "mimeType">;

export const avalonBillFixParamsOf = (
  target: { readonly environmentId: string; readonly orgId: string },
  bill: {
    readonly sha256: string;
    readonly name: string;
    readonly file: AvalonBillFilePart;
    readonly picture: AvalonBillFilePart;
  },
  start: AvalonBillFixDraft,
): AvalonBillFixParams => ({
  ...target,
  bill: bill.sha256,
  receiptName: bill.name,
  fileId: bill.file.attachmentId,
  fileName: bill.file.name,
  fileType: bill.file.mimeType,
  pictureId: bill.picture.attachmentId,
  pictureName: bill.picture.name,
  pictureType: bill.picture.mimeType,
  ...start,
});

/** The bill's file and its drawn copy from the form's address; null when any part is missing. */
export function avalonBillFixPictureOf(
  params: AvalonBillFixParams,
): { readonly file: AvalonBillFilePart; readonly picture: AvalonBillFilePart } | null {
  const part = (id?: string, name?: string, mimeType?: string) =>
    typeof id === "string" && id !== "" && typeof name === "string" && typeof mimeType === "string"
      ? { attachmentId: id, name, mimeType }
      : null;
  const file = part(params.fileId, params.fileName, params.fileType);
  const picture = part(params.pictureId, params.pictureName, params.pictureType);
  return file === null || picture === null ? null : { file, picture };
}

/** The editor's start from its address; anything malformed is left empty for the person. */
export function avalonBillFixStartOf(
  params: AvalonBillFixParams,
  home: string,
): AvalonBillFixDraft {
  const text = (value: string | undefined) => (typeof value === "string" ? value.trim() : "");
  const date = text(params.date);
  const currency = text(params.currency);
  return {
    ...(String(params.paidPersonally) === "true" && params.paymentStatus === "paid"
      ? { paidPersonally: true as const }
      : {}),
    ...(params.paymentStatus === "paid" || params.paymentStatus === "unpaid"
      ? { paymentStatus: params.paymentStatus }
      : {}),
    vendor: text(params.vendor),
    date: DAY.test(date) ? date : "",
    amount: text(params.amount),
    currency: CODE.test(currency) ? currency : home,
    tax: text(params.tax),
    category: text(params.category),
    number: text(params.number),
  };
}
